import { descriptionImageReferences, imageUrl, imageVariants } from "@tournamentarc/shared";
import type { DescriptionImages } from "@/components/markdown/markdown-content";
import type { Db } from "./operation";

/**
 * The pixel sizes of the images a description shows, by `/img/<id>/<size>` address, for the page to
 * hand to `MarkdownContent` so it can reserve each image's space before it loads (no layout shift).
 * Images that are removed or taken down, or aren't description images, are left out, and the renderer
 * then shows nothing for them. One query, and none when the description has no images.
 */
export async function loadDescriptionImages(db: Db, description: string | null): Promise<DescriptionImages> {
  const refs = descriptionImageReferences(description ?? "");
  if (refs.length === 0) return {};
  const images = await db.image.findMany({
    where: { id: { in: [...new Set(refs.map((r) => r.id))] }, kind: "DESCRIPTION", removedAt: null },
    select: { id: true, variants: true },
  });
  const result: DescriptionImages = {};
  for (const image of images) {
    for (const [size, v] of Object.entries(imageVariants.parse(image.variants))) {
      result[imageUrl(image.id, size)] = { width: v.width, height: v.height };
    }
  }
  return result;
}
