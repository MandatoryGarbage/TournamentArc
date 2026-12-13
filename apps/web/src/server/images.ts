import { randomUUID } from "node:crypto";
import type { Image } from "@tournamentarc/db";
import {
  imageUrl,
  imageVariants,
  uploadImageInput,
  type ImageVariants,
  type UploadedImage,
  type UploadImageInput,
} from "@tournamentarc/shared";
import { InvalidInputError } from "./errors";
import { imageUploadLimit, requireUnderImageLimit } from "./image-limit";
import { processImage, requireSmallEnough } from "./image-processing";
import { parseInput, type Db } from "./operation";
import type { ObjectStore } from "./storage";

// Uploading an image (ADR-0006). The one function the features that take images call: avatars, Event
// banners and logos, description images. They pass the kind and the file and get the Image's id and
// URLs back, then store the id wherever they keep it (`User.avatarImageId`, `Event.bannerImageId`, ...).

export interface UploadImageOptions {
  /** Where the files go. The app's bucket by default (see storage.ts). */
  store: ObjectStore;
  /** Uploads per User per 24 hours. `IMAGE_UPLOAD_LIMIT_PER_DAY`, or 50, by default. */
  limit?: number;
  now?: Date;
}

/**
 * Validates, processes and stores one uploaded image for the acting User.
 *
 * 1. Refuses a file over 5 MB from its declared size, before reading it (IMAGE_TOO_LARGE).
 * 2. Refuses the User who has uploaded their share in the last 24 hours (IMAGE_LIMIT_REACHED, which says
 *    when they can upload again). Site admins are exempt.
 * 3. Decodes it with sharp: only JPEG, PNG and WebP (IMAGE_NOT_SUPPORTED), and not too many pixels
 *    (IMAGE_TOO_MANY_PIXELS).
 * 4. Strips all metadata and re-encodes to WebP at the sizes of `kind` (IMAGE_SIZES in
 *    packages/shared). The original isn't kept.
 * 5. Writes each size to the bucket under a new random key and records the Image.
 *
 * It doesn't check who may upload a kind or what the image is for (an Event Admin for a banner, say):
 * that's up to the operation that calls it, and `kind` only decides the sizes. An image that nothing
 * ends up using is removed by the purge job (image-cleanup.ts) once it's marked removed.
 */
export async function uploadImage(
  db: Db,
  actingUserId: string,
  input: UploadImageInput & { file: Blob },
  options: UploadImageOptions,
): Promise<UploadedImage> {
  const { kind } = parseInput(uploadImageInput, input);
  const { file } = input;
  if (!(file instanceof Blob) || file.size === 0) {
    throw new InvalidInputError([{ path: ["file"], message: "Choose an image to upload" }]);
  }
  const { store, now = new Date() } = options;
  const limit = options.limit ?? imageUploadLimit();

  requireSmallEnough(file.size);
  // A first look, so a User who's over the limit costs nothing to refuse. The real check is below, in
  // the transaction that records the Image.
  await requireUnderImageLimit(db, actingUserId, limit, now);

  const processed = await processImage(new Uint8Array(await file.arrayBuffer()), kind);

  const folder = `images/${randomUUID()}`;
  const variants: ImageVariants = {};
  for (const p of processed) {
    variants[p.size] = {
      key: `${folder}/${p.size}.webp`,
      width: p.width,
      height: p.height,
      bytes: p.data.length,
    };
  }
  const keys = Object.values(variants).map((v) => v.key);

  let image: Image;
  try {
    for (const p of processed) await store.put(variants[p.size]!.key, p.data, "image/webp");
    image = await db.$transaction(async (tx) => {
      await requireUnderImageLimit(tx, actingUserId, limit, now);
      return tx.image.create({ data: { kind, uploadedById: actingUserId, variants } });
    });
  } catch (error) {
    // Nothing points at the files, so don't leave them behind.
    await store
      .delete(keys)
      .catch((e: unknown) => console.error("Could not clean up after a failed upload:", e));
    throw error;
  }

  return toUploadedImage(image);
}

export function toUploadedImage(image: Pick<Image, "id" | "kind" | "variants">): UploadedImage {
  const variants = imageVariants.parse(image.variants);
  return {
    id: image.id,
    kind: image.kind,
    urls: Object.fromEntries(Object.keys(variants).map((size) => [size, imageUrl(image.id, size)])),
  };
}

/**
 * The bucket key of `/img/<id>/<size>`, or null if there's nothing to serve: no such Image, no such
 * size for it, or the Image is removed or was taken down.
 */
export async function findImageKey(db: Db, imageId: string, size: string): Promise<string | null> {
  const image = await db.image.findFirst({
    where: { id: imageId, removedAt: null },
    select: { variants: true },
  });
  if (!image) return null;
  const variants = imageVariants.safeParse(image.variants);
  if (!variants.success) return null;
  return Object.hasOwn(variants.data, size) ? variants.data[size]!.key : null;
}
