import { z } from "zod";

// Uploaded images (ADR-0006). Every upload is re-encoded as WebP at the fixed sizes of its kind, and
// the original isn't kept. This file is the one place those sizes are listed: a feature that uploads
// a new kind of image adds an entry to IMAGE_SIZES (and the kind to the `ImageKind` enum in the
// database schema) and nothing else here.

/** The image kinds, as the `ImageKind` enum in the database. */
export const IMAGE_KINDS = ["AVATAR", "EVENT_BANNER", "EVENT_LOGO", "DESCRIPTION"] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];

/**
 * One size of an image: `width` × `height` in pixels.
 * - `cover`: exactly that size, cropping the edges to fit (for kinds with a fixed aspect ratio, which
 *   the User has already cropped to before uploading, so little is lost).
 * - `inside`: scaled down to fit within it, keeping the aspect ratio, and never enlarged.
 */
export interface ImageSizeSpec {
  width: number;
  height: number;
  fit: "cover" | "inside";
}

/**
 * The sizes made for each kind, by name. `/img/<id>/<size>` serves the one named `<size>`. Sizes are
 * listed smallest first, and the last is the biggest, which is what a link to "the image" means.
 */
export const IMAGE_SIZES = {
  // Square. `sm` is for lists and avatars in a row, `md` for a profile or a big avatar.
  AVATAR: {
    sm: { width: 64, height: 64, fit: "cover" },
    md: { width: 256, height: 256, fit: "cover" },
  },
  // 1200×630 is the size Open Graph link previews want (#73), so `lg` is the preview image.
  EVENT_BANNER: {
    sm: { width: 600, height: 315, fit: "cover" },
    lg: { width: 1200, height: 630, fit: "cover" },
  },
  // Square.
  EVENT_LOGO: {
    sm: { width: 96, height: 96, fit: "cover" },
    md: { width: 384, height: 384, fit: "cover" },
  },
  // Any shape, so only a maximum.
  DESCRIPTION: {
    md: { width: 1600, height: 1600, fit: "inside" },
  },
} as const satisfies Record<ImageKind, Record<string, ImageSizeSpec>>;

export type ImageSizeName<K extends ImageKind = ImageKind> = keyof (typeof IMAGE_SIZES)[K] & string;

/** The size names of a kind, smallest first. */
export function imageSizeNames(kind: ImageKind): string[] {
  return Object.keys(IMAGE_SIZES[kind]);
}

/** The biggest size of a kind. */
export function largestImageSize(kind: ImageKind): string {
  return imageSizeNames(kind).at(-1)!;
}

/** The URL of an Image at a size: relative, on our own domain, as Markdown descriptions need it. */
export function imageUrl(imageId: string, size: string): string {
  return `/img/${encodeURIComponent(imageId)}/${encodeURIComponent(size)}`;
}

/** What the `Image.variants` column holds: one entry per size name of the Image's kind. */
export const imageVariants = z.record(
  z.string(),
  z.object({
    /** The object's key in the bucket. */
    key: z.string().min(1),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    /** The size of the WebP file. */
    bytes: z.number().int().nonnegative(),
  }),
);
export type ImageVariants = z.infer<typeof imageVariants>;

/** The most a single upload can weigh: 5 MB (ADR-0006). */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/**
 * The most pixels an upload may decode to (about 50 megapixels, a 7000×7000 photo). Larger is refused
 * before it is decoded, so a small file that expands to gigabytes can't take the server down.
 */
export const MAX_IMAGE_PIXELS = 50_000_000;

/** The formats accepted, as sharp names them. The decoded format decides, not the file name. */
export const ACCEPTED_IMAGE_FORMATS = ["jpeg", "png", "webp"] as const;

export const uploadImageInput = z.object({ kind: z.enum(IMAGE_KINDS) });
export type UploadImageInput = z.input<typeof uploadImageInput>;

/** What an upload returns: the new Image's id and its URLs by size name. */
export interface UploadedImage {
  id: string;
  kind: ImageKind;
  urls: Record<string, string>;
}

export const takeDownImageInput = z.object({ imageId: z.string().min(1) });
export type TakeDownImageInput = z.input<typeof takeDownImageInput>;

/**
 * The picture to show for a User (ADR-0006): their custom avatar at `size` if they have one, otherwise
 * the Discord avatar URL, otherwise null (the caller shows the first letter of the name). Every place
 * that shows a User's avatar goes through this.
 */
export function avatarSrc(
  user: { avatarImageId?: string | null; image?: string | null },
  size: ImageSizeName<"AVATAR">,
): string | null {
  if (user.avatarImageId) return imageUrl(user.avatarImageId, size);
  return user.image || null;
}

export const setAvatarInput = z.object({ imageId: z.string().min(1) });
export type SetAvatarInput = z.input<typeof setAvatarInput>;
