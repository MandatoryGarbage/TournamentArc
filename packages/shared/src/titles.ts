import { z } from "zod";

// Titles: the video games a Tournament is played in. A site admin can add one by typing its name
// while creating a Tournament (ui-core spec §5.1).

/** The longest a Title's name can be. */
export const TITLE_NAME_MAX_LENGTH = 100;

export const titleName = z.string().trim().min(1).max(TITLE_NAME_MAX_LENGTH);

export const createTitleInput = z.object({ name: titleName });
export type CreateTitleInput = z.input<typeof createTitleInput>;

/**
 * What two Title names are compared by, so near-duplicates match: Latin accents dropped, lowercased,
 * and spacing and punctuation removed. "Tekken 8", "tekken8" and "TEKKEN-8" are all `tekken8`.
 * Only combining marks that follow a Latin letter are dropped (é, ñ), so marks that change a letter
 * in other scripts (the dakuten in バ, Indic vowel signs) are kept. A symbol that is a name on its
 * own, like the # in "C#" and the ++ in "C++", is kept too, so those don't collapse into "C".
 * Empty when a name has nothing to compare, which never matches anything.
 */
export function normalizeTitleName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .toLowerCase()
    .replace(/[\s\p{P}\p{Cc}]+/gu, (run) => run.replace(/[^+#]/g, ""));
}
