# 0006: Image storage

- **Status:** Accepted
- **Date:** 2026-12-12

## Context

Upcoming features need images that Users upload:

- **Custom avatars.** Today a User's avatar is the Discord image URL Better Auth saves at sign-in (`User.image`),
  shown with a plain `<img>`. Nothing is stored by us.
- **Event banners and logos.** Banners are deferred in the [events spec](../specs/events.md) (§1). Once a banner exists, it is also the
  Event's image in link previews (#73).
- **Images in Markdown descriptions.** The renderer drops `img` on purpose today
  (`apps/web/src/components/markdown/markdown-content.tsx`).

Everything runs on Railway (ADR-0004). The web and realtime services are containers with nothing kept on disk
between deploys, so files can't live there. Railway now offers **Storage Buckets**: S3-compatible object
storage with one bucket per environment, each with its own credentials. Buckets are **private only** (no public
buckets), reachable only over the public network (not the private one), and have **no backups or versioning**.
Storage costs $0.015 per GB-month. Bucket egress and S3 operations are free, but traffic from our own services
counts as service egress.

## Decision

**Images live in a Railway Storage Bucket**, one per environment, reached with the AWS SDK for JavaScript v3
through the bucket's `ENDPOINT`, `BUCKET`, `ACCESS_KEY_ID`, `SECRET_ACCESS_KEY` and `REGION` variables. The same
code works against AWS S3 later (ADR-0001), or against any S3-compatible server locally (Docker Compose gets one,
as the backup job's local test did).

**Uploads go through the web service, which processes every image before storing it.** The browser sends the
file to a server action. The server:

1. Rejects anything over the size limit before reading it all.
2. Decodes it with `sharp`, which decides what it really is (not the file name or the browser's content type).
   Only JPEG, PNG and WebP are accepted. A decoded-pixel limit stops decompression bombs.
3. Strips all metadata (EXIF, including location) and re-encodes to WebP at fixed sizes for that kind of image.
4. Writes the results to the bucket under a new random key, and records them in the database.

The original file isn't kept. Presigned uploads straight to the bucket were rejected: the image would still have to
be downloaded, checked and re-encoded, and an unchecked file would sit in the bucket meanwhile.

**Every image is served from our own domain**, at `/img/<id>/<size>`, by a route that streams it from the bucket.
An image is never changed after upload (a new one gets a new id), so the response is cached as immutable. Public
links, link previews and Markdown all use these URLs, so bucket addresses and presigned URLs never appear in
pages. The route returns 404 for an image that was removed or taken down.

**One `Image` table** records every upload: its id, kind (avatar, Event banner, Event logo, description image), the User who
uploaded it, its bucket keys, sizes and dimensions, when it was created, and when it was removed.

- **Avatars:** a new `User.avatarImageId`, separate from `User.image`. Better Auth keeps writing the Discord URL to
  `image` at sign-in, so it can never overwrite a custom avatar. Pages show the custom avatar if there is one,
  otherwise the Discord one. A User can remove theirs to go back to Discord's.
- **Event banners and logos:** `Event.bannerImageId` and `Event.logoImageId`. Banner uploads include a 1200×630
  size for Open Graph. A logo is square.
- **Description images:** the Markdown editor uploads the image and inserts `![alt](/img/<id>/<size>)`. The
  renderer allows `img` **only** for `/img/<id>/<size>` paths on our own domain (one size, `md`, inside 1600×1600). The page looks up each image's width and height in the database so the browser can reserve its space. Any other image URL is dropped. Linking images
  hosted elsewhere would let any outside site see the IP address of everyone who opens a Tournament page.

**Limits.**

- Upload size: 5 MB per file.
- Each User can upload **50 images in any rolling 24 hours**, counted like the creation limit in ADR-0005. Site
  admins are exempt. Hitting the limit says when they can upload again.
- At most 20 images in one description.
- Avatars, Event banners and Event logos have fixed sizes and aspect ratios, cropped by the User before upload.

**Cleanup and moderation.**

- Replacing or removing an avatar, banner or logo marks the old Image removed. A description image that no saved
  description references for 7 days is marked removed too. So is an avatar, banner or logo that nothing uses
  (including one of a deleted or taken-down Event) 7 days after it was uploaded: one picked and never saved.
- A scheduled job deletes the bucket objects of Images marked removed more than 7 days ago. Bucket lifecycle
  rules aren't used, because their deletions can't be undone and they don't know what the database references.
- A site admin can **Take down** an Image from the Take down page (`/admin/take-down`), by pasting its `/img` link, which marks it removed at once. Taking down or deleting a
  Tournament or Event doesn't remove its images at once, and its banner and logo are kept. Its description
  images stop counting as referenced, so the cleanup job removes them like any other unreferenced one.
- Deleting a User's account (`delete-user`) marks their avatar removed. Images they put in Event and Tournament
  descriptions stay, like their Player stays in Brackets.

## Alternatives considered

- **Postgres (`bytea`).** No new infrastructure, but every image grows the database and its dumps, and it only
  works for small avatars.
- **A Railway volume on the web service.** Lost or split once web runs more than one replica. Volume backups
  need the Pro plan.
- **Object storage with another provider (Cloudflare R2, AWS S3).** Public buckets and a CDN come free with R2,
  but it means another account, bill and set of secrets. Railway Buckets keep everything in one project with
  one bucket per environment set up for us. The S3 API keeps the move cheap if that changes.
- **A managed image service (Cloudinary, UploadThing, Cloudflare Images).** Quickest to build, with resizing
  included, but it hands off the kind of hard part ADR-0001 says we build ourselves.
- **Serving with a redirect to a presigned URL.** Bucket egress is free that way, but presigned URLs expire, so
  browsers and link-preview crawlers can't cache them for long. Proxying costs service egress. Revisit if that
  egress becomes noticeable, or put a CDN in front of `/img/`.

## Consequences

- `sharp` becomes a dependency of the web app. It's a native module, so the Docker image (`apps/web/Dockerfile`)
  and the standalone build must include the right binary for its base image.
- Images are **not backed up**. Railway Buckets have no backups or versioning, and there are no database backups
  yet either (see `docs/deployment.md`). Losing the bucket loses every uploaded image, though the app still works:
  avatars fall back to Discord's, and banners and description images are missing.
- Each environment's bucket is created in Railway and its variables referenced from the web service in
  `.railway/railway.ts`.
- Serving every image through the web service costs some CPU and service egress, so it's worth watching once
  banners are on busy Event pages.
- The privacy page has to mention uploaded images, and that metadata is stripped.
