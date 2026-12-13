import { findImageKey } from "@/server/images";
import { getDb } from "@/server/db";
import { getObjectStore } from "@/server/storage";

// `/img/<id>/<size>` (ADR-0006): an uploaded image, streamed from the bucket, so bucket addresses and
// presigned URLs never appear in pages. No session is needed: images on public pages are public.
// An Image never changes after upload (a new one gets a new id), so the response is immutable. A removed
// or taken-down Image is a 404, but copies already cached by browsers and link-preview crawlers
// outlive that.
export const dynamic = "force-dynamic";

const NOT_FOUND = new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

export async function GET(_request: Request, { params }: { params: Promise<{ id: string; size: string }> }) {
  const { id, size } = await params;
  const key = await findImageKey(getDb(), id, size);
  if (!key) return NOT_FOUND.clone();

  const object = await getObjectStore().get(key);
  if (!object) return NOT_FOUND.clone();

  const headers = new Headers({
    "Content-Type": "image/webp",
    "Cache-Control": "public, max-age=31536000, immutable",
    // The file is whatever we encoded, but an image is never something a browser should sniff or run.
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });
  if (object.contentLength !== undefined) headers.set("Content-Length", String(object.contentLength));
  return new Response(object.body, { headers });
}
