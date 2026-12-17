import { MAX_IMAGE_BYTES, type ImageKind, type UploadedImage } from "@tournamentarc/shared";
import type { ActionResult } from "@/lib/operations/result";

/** The Server Action an upload goes through (`uploadImageAction`). Passed in so tests can fake it. */
export type UploadImageAction = (form: FormData) => Promise<ActionResult<UploadedImage>>;

/**
 * Uploads a picture through `upload` (ADR-0006): builds the FormData, and refuses a picture over
 * `MAX_IMAGE_BYTES` before anything is sent. Without that check a picture over the request limit of
 * the Server Action (6 MB) is cut off by Next.js before our code runs, and the browser sees a failed
 * request, which reads as "Couldn't reach the server". The result for a refused picture is an
 * `ImageTooLargeError` failure, which has no Retry: sending the same picture again can't work.
 * Every caller that uploads an image goes through this, so later ones get the check too.
 */
export async function uploadImageFile(
  upload: UploadImageAction,
  kind: ImageKind,
  file: Blob,
  filename?: string,
): Promise<ActionResult<UploadedImage>> {
  if (file.size > MAX_IMAGE_BYTES) {
    return { ok: false, error: { kind: "ImageTooLargeError", bytes: file.size, limit: MAX_IMAGE_BYTES } };
  }
  const form = new FormData();
  form.set("kind", kind);
  if (filename === undefined) form.set("file", file);
  else form.set("file", file, filename);
  return upload(form);
}
