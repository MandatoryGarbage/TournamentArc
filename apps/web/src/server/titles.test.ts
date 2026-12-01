import { SEEDED_TITLES, seedTitles } from "@tournamentarc/db";
import { describe, expect, it } from "vitest";
import { db } from "./testing/db";
import { listTitles } from "./titles";

// Other test files create Titles of their own at the same time, so these tests only look at the
// seeded ones.

describe("seedTitles", () => {
  it("adds each Title once, however many times it runs", async () => {
    await seedTitles(db);
    await seedTitles(db);

    const counts = await db.title.groupBy({
      by: ["name"],
      where: { name: { in: [...SEEDED_TITLES] } },
      _count: true,
    });
    expect(counts).toHaveLength(SEEDED_TITLES.length);
    expect(counts.every((c) => c._count === 1)).toBe(true);
  });
});

describe("listTitles", () => {
  it("returns the seeded Titles in name order", async () => {
    await seedTitles(db);

    const titles = await listTitles(db);

    const seeded = new Set(SEEDED_TITLES);
    expect(titles.map((t) => t.name).filter((name) => seeded.has(name))).toEqual([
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
    ]);
  });

  it("returns every Title's id and name", async () => {
    const title = await db.title.create({ data: { name: `Title ${crypto.randomUUID()}` } });

    const titles = await listTitles(db);

    expect(titles).toContainEqual({ id: title.id, name: title.name });
  });
});
