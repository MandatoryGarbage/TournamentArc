import type { PrismaClient } from "./generated/prisma/client";

/**
 * The fixed list of Titles a Tournament can be for. v1 has no way to create a Title by typing
 * (docs/specs/ui-core.md §1), so a new one is added here and seeded.
 */
export const SEEDED_TITLES: readonly string[] = [
  "2XKO",
  "BlazBlue: Central Fiction",
  "Dragon Ball FighterZ",
  "Fatal Fury: City of the Wolves",
  "Granblue Fantasy Versus: Rising",
  "Guilty Gear -Strive-",
  "Marvel vs. Capcom 2",
  "Melty Blood: Type Lumina",
  "Mortal Kombat 1",
  "Street Fighter 6",
  "Super Smash Bros. Ultimate",
  "Tekken 8",
  "The King of Fighters XV",
  "Under Night In-Birth II Sys:Celes",
  "Virtua Fighter 5 R.E.V.O.",
];

/**
 * Adds every Title in SEEDED_TITLES that isn't there yet. Safe to run any number of times: Title
 * names are unique, and existing Titles are left alone.
 */
export async function seedTitles(db: PrismaClient): Promise<void> {
  await db.title.createMany({
    data: SEEDED_TITLES.map((name) => ({ name })),
    skipDuplicates: true,
  });
}
