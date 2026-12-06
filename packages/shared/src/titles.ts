import { z } from "zod";

// Titles: the video games a Tournament is played in. A site admin can add one by typing its name
// while creating a Tournament (ui-core spec §5.1).

/** The longest a Title's name can be. */
export const TITLE_NAME_MAX_LENGTH = 100;

export const titleName = z.string().trim().min(1).max(TITLE_NAME_MAX_LENGTH);

export const createTitleInput = z.object({ name: titleName });
export type CreateTitleInput = z.input<typeof createTitleInput>;

/**
 * What two Title names are compared by, so near-duplicates match: accents dropped, lowercased, and
 * everything that isn't a letter or digit removed. "Tekken 8", "tekken8" and "TEKKEN-8" are all
 * `tekken8`. Empty when a name has no letters or digits (emoji only), which never matches anything.
 */
export function normalizeTitleName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}
