// Suggested Branding colors (docs/specs/events.md §2.2): main and accent pairs taken from a logo or
// banner. Pure over RGBA pixels, so the browser reads the pixels and the tests feed in their own.
//
// Steps: bucket the opaque pixels, drop the colors that make poor branding (near-white, near-black,
// greys), merge shades that look alike into one color ranked by how much of the image it covers, then
// pair colors that look clearly different. Nothing here saves or applies anything.

/** A suggested pair. The main color is the one the image shows more of. Lowercase `#rrggbb`. */
export interface SuggestedPair {
  main: string;
  accent: string;
}

/** How many pairs are offered at most. */
export const MAX_PAIRS = 4;

// Pixels at least this opaque count. Anti-aliased edges and soft shadows fall below it or are too faint to matter.
const MIN_ALPHA = 128;
// A color this light, dark or washed out is not a brand color.
const MIN_LIGHTNESS = 0.15;
const MAX_LIGHTNESS = 0.88;
const MIN_SATURATION = 0.3;
// Shades closer than this (CIE76 delta E) are one color.
const MERGE_DISTANCE = 18;
// The two colors of a pair have to be at least this far apart, or the pair is one color twice.
const MIN_PAIR_DISTANCE = 32;
// A color has to cover this share of the opaque pixels, so a few stray pixels don't count.
const MIN_SHARE = 0.015;
// Four bits per channel when bucketing.
const SHIFT = 4;

interface Rgb {
  r: number;
  g: number;
  b: number;
}

interface Cluster extends Rgb {
  weight: number;
  lab: [number, number, number];
}

export function toHex({ r, g, b }: Rgb): string {
  const part = (value: number) => Math.round(value).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

function hslOf({ r, g, b }: Rgb): { s: number; l: number } {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  return { l, s: d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1)) };
}

/** Whether `color` could stand as a brand color: not near-white, near-black or grey. */
export function isUsableColor(color: Rgb): boolean {
  const { s, l } = hslOf(color);
  return l >= MIN_LIGHTNESS && l <= MAX_LIGHTNESS && s >= MIN_SATURATION;
}

function toLab({ r, g, b }: Rgb): [number, number, number] {
  const linear = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [rl, gl, bl] = [linear(r), linear(g), linear(b)];
  const x = (0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl) / 0.95047;
  const y = 0.2126729 * rl + 0.7151522 * gl + 0.072175 * bl;
  const z = (0.0193339 * rl + 0.119192 * gl + 0.9503041 * bl) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const [fx, fy, fz] = [f(x), f(y), f(z)];
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** How different two colors look, as the distance between them in CIELAB (0 is identical). */
export function colorDistance(a: Rgb, b: Rgb): number {
  const [la, lb] = [toLab(a), toLab(b)];
  return Math.hypot(la[0] - lb[0], la[1] - lb[1], la[2] - lb[2]);
}

/** The usable colors of the image, most prominent first, each with the share of opaque pixels it covers. */
function dominantColors(pixels: ArrayLike<number>): Cluster[] {
  const buckets = new Map<number, { r: number; g: number; b: number; n: number }>();
  let opaque = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3]! < MIN_ALPHA) continue;
    opaque++;
    const [r, g, b] = [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!];
    const key = ((r >> SHIFT) << 8) | ((g >> SHIFT) << 4) | (b >> SHIFT);
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
      bucket.n++;
    } else {
      buckets.set(key, { r, g, b, n: 1 });
    }
  }
  if (opaque === 0) return [];

  const candidates = [...buckets.values()]
    .map((bucket) => ({
      r: bucket.r / bucket.n,
      g: bucket.g / bucket.n,
      b: bucket.b / bucket.n,
      weight: bucket.n,
    }))
    .filter(isUsableColor)
    .sort((a, b) => b.weight - a.weight);

  // Merge shades of one color into the most prominent of them, which keeps its own value.
  const clusters: Cluster[] = [];
  for (const candidate of candidates) {
    const lab = toLab(candidate);
    const near = clusters.find(
      (cluster) => Math.hypot(...lab.map((v, i) => v - cluster.lab[i]!)) < MERGE_DISTANCE,
    );
    if (near) near.weight += candidate.weight;
    else clusters.push({ ...candidate, lab });
  }

  return clusters
    .map((cluster) => ({ ...cluster, weight: cluster.weight / opaque }))
    .filter((cluster) => cluster.weight >= MIN_SHARE)
    .sort((a, b) => b.weight - a.weight);
}

/**
 * Suggested main and accent pairs for an image, best first, or none when it has no usable colors (a
 * greyscale, fully transparent or single-color image). `pixels` is RGBA, four values per pixel, like
 * canvas `ImageData.data`. Pixels that are mostly transparent are ignored.
 */
export function suggestColorPairs(pixels: ArrayLike<number>): SuggestedPair[] {
  const colors = dominantColors(pixels);

  const pairs: { main: Cluster; accent: Cluster; score: number }[] = [];
  for (let i = 0; i < colors.length; i++) {
    for (let j = i + 1; j < colors.length; j++) {
      const [main, accent] = [colors[i]!, colors[j]!];
      if (colorDistance(main, accent) < MIN_PAIR_DISTANCE) continue;
      pairs.push({ main, accent, score: main.weight * accent.weight });
    }
  }
  pairs.sort((a, b) => b.score - a.score);

  return pairs.slice(0, MAX_PAIRS).map(({ main, accent }) => ({ main: toHex(main), accent: toHex(accent) }));
}
