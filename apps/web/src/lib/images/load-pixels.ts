/** The longest side the pixels are read at. Plenty for finding the main colors, and cheap. */
const MAX_SIDE = 96;

/**
 * The RGBA pixels of the image at `url`, scaled down, read through a canvas. For our own `/img/...`
 * route, which is the same origin, so the canvas isn't tainted. Rejects if the image can't be loaded
 * or read.
 */
export async function loadImagePixels(url: string): Promise<Uint8ClampedArray> {
  const image = new Image();
  image.src = url;
  await image.decode();

  const scale = Math.min(1, MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("No canvas");
  // Nearest-neighbor, so the pixels are the image's own colors and not blends of them along edges.
  context.imageSmoothingEnabled = false;
  context.drawImage(image, 0, 0, width, height);
  return context.getImageData(0, 0, width, height).data;
}
