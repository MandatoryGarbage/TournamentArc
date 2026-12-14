import {
  ACCEPTED_IMAGE_FORMATS,
  IMAGE_SIZES,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_PIXELS,
  type ImageKind,
} from "@tournamentarc/shared";
import sharp, { type Metadata } from "sharp";
import { RuleViolationError } from "./errors";

// Step 2 and 3 of an upload (ADR-0006): decode the file, which decides what it really is, then
// re-encode it as WebP at the fixed sizes of its kind. Nothing of the original survives.

export interface ProcessedImage {
  size: string;
  width: number;
  height: number;
  data: Buffer;
}

const NOT_SUPPORTED = "That file isn't a JPEG, PNG or WebP image";

/** Refuses a file over the size limit, from its declared size, before any of it is read. */
export function requireSmallEnough(bytes: number): void {
  if (bytes > MAX_IMAGE_BYTES) {
    throw new RuleViolationError(
      "IMAGE_TOO_LARGE",
      `That image is ${(bytes / 1024 / 1024).toFixed(1)} MB. The limit is ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`,
    );
  }
}

/**
 * Decodes `input` and returns one WebP per size of `kind`. EXIF, including location, and every other
 * kind of metadata is dropped: sharp writes none unless asked to. The camera's rotation is applied
 * first, so a photo taken sideways still comes out upright.
 *
 * - The decoded format decides, not the file name or content type: only JPEG, PNG and WebP pass
 *   (IMAGE_NOT_SUPPORTED otherwise, including a file that doesn't decode).
 * - The pixel count is read from the header and refused over MAX_IMAGE_PIXELS (IMAGE_TOO_MANY_PIXELS)
 *   before decoding, and `limitInputPixels` stops a file whose header lies.
 * - An animated WebP keeps its first frame.
 */
export async function processImage(input: Uint8Array, kind: ImageKind): Promise<ProcessedImage[]> {
  requireSmallEnough(input.byteLength);

  let meta: Metadata;
  try {
    meta = await sharp(input, { limitInputPixels: false }).metadata();
  } catch {
    throw new RuleViolationError("IMAGE_NOT_SUPPORTED", NOT_SUPPORTED);
  }
  if (!meta.format || !(ACCEPTED_IMAGE_FORMATS as readonly string[]).includes(meta.format)) {
    throw new RuleViolationError("IMAGE_NOT_SUPPORTED", NOT_SUPPORTED);
  }
  // Rotated images swap width and height, but the pixel count is the same.
  if (!meta.width || !meta.height) throw new RuleViolationError("IMAGE_NOT_SUPPORTED", NOT_SUPPORTED);
  if (meta.width * meta.height > MAX_IMAGE_PIXELS) {
    throw new RuleViolationError(
      "IMAGE_TOO_MANY_PIXELS",
      `That image is ${meta.width}×${meta.height} pixels, which is too big to process. ` +
        `Resize it to under ${MAX_IMAGE_PIXELS / 1_000_000} megapixels and try again.`,
    );
  }

  try {
    const processed: ProcessedImage[] = [];
    for (const [size, spec] of Object.entries<{ width: number; height: number; fit: "cover" | "inside" }>(
      IMAGE_SIZES[kind],
    )) {
      // One at a time: each decodes the whole image again, and the sizes are few.
      const { data, info } = await sharp(input, { limitInputPixels: MAX_IMAGE_PIXELS })
        .rotate()
        .resize({
          width: spec.width,
          height: spec.height,
          fit: spec.fit,
          withoutEnlargement: spec.fit === "inside",
        })
        .webp({ quality: 82 })
        .toBuffer({ resolveWithObject: true });
      processed.push({ size, width: info.width, height: info.height, data });
    }
    return processed;
  } catch {
    throw new RuleViolationError("IMAGE_NOT_SUPPORTED", NOT_SUPPORTED);
  }
}
