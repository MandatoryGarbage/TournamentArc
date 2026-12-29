import { SEEDED_TITLES, seedTitles } from "@tournamentarc/db";
import { normalizeTitleName } from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";
import { db } from "./testing/db";
import { InvalidInputError, TitleExistsError } from "./errors";
import { createTitle, isSiteAdmin, listTitles, siteAdminDiscordIds } from "./titles";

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

  // docs/research/title-first-to.md
  it("starts the Titles usually played to three Games at First To 3, and the rest at 2", async () => {
    await seedTitles(db);

    const three = await db.title.findMany({
      where: { name: { in: [...SEEDED_TITLES] }, defaultFirstTo: { not: 2 } },
      select: { name: true, defaultFirstTo: true },
    });

    expect(three.every((t) => t.defaultFirstTo === 3)).toBe(true);
    expect(three.map((t) => t.name).sort()).toEqual([
      "Avatar Legends: The Fighting Game",
      "BlazBlue: Cross Tag Battle",
      "Bushido Blade",
      "DNF Duel",
      "Divekick",
      "Garou: Mark of the Wolves",
      "Guilty Gear -Strive-",
      "Injustice 2",
      "Killer Instinct",
      "Marvel vs. Capcom 2",
      "Marvel vs. Capcom 3: Fate of Two Worlds",
      "Mortal Kombat 1",
      "Mortal Kombat 11",
      "Mortal Kombat X",
      "Power Rangers: Battle for the Grid",
      "Skullgirls 2nd Encore",
      "Super Street Fighter II Turbo",
      "Ultimate Marvel vs. Capcom 3",
      "Vampire Savior",
    ]);
  });
});

describe("SEEDED_TITLES", () => {
  it("has no two names that only differ in case, accents, spacing or punctuation", () => {
    const names = SEEDED_TITLES.map(normalizeTitleName);

    expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
  });
});

describe("listTitles", () => {
  it("returns the seeded Titles in name order", async () => {
    await seedTitles(db);

    const titles = await listTitles(db);

    const seeded = new Set(SEEDED_TITLES);
    const names = titles.map((t) => t.name).filter((name) => seeded.has(name));
    expect(names).toHaveLength(SEEDED_TITLES.length);
    // Spot-check the order with Titles far apart, rather than pinning the whole list.
    const anchors = ["2XKO", "Guilty Gear -Strive-", "Street Fighter 6", "Tekken 8"];
    expect(names.filter((name) => anchors.includes(name))).toEqual(anchors);
  });

  it("returns every Title's id and name", async () => {
    const title = await db.title.create({ data: { name: `Title ${crypto.randomUUID()}` } });

    const titles = await listTitles(db);

    expect(titles).toContainEqual({ id: title.id, name: title.name });
  });
});

describe("createTitle", () => {
  async function discordUser(discordId: string) {
    const user = await db.user.create({
      data: { name: "Admin", email: `${crypto.randomUUID()}@example.test` },
    });
    await db.account.create({ data: { userId: user.id, providerId: "discord", accountId: discordId } });
    return user;
  }
  const unique = () => `Game ${crypto.randomUUID()}`;

  it("adds the Title for a site admin and returns it", async () => {
    const discordId = crypto.randomUUID();
    const user = await discordUser(discordId);
    const name = unique();

    const title = await createTitle(db, user.id, { name: `  ${name}  ` }, [discordId]);

    expect(title.name).toBe(name);
    expect(await db.title.findUnique({ where: { id: title.id } })).toMatchObject({ name });
  });

  it("refuses anyone who isn't a site admin", async () => {
    const user = await discordUser(crypto.randomUUID());
    const before = await db.title.count();

    await expect(createTitle(db, user.id, { name: unique() }, [crypto.randomUUID()])).rejects.toMatchObject({
      rule: "NOT_SITE_ADMIN",
    });
    await expect(createTitle(db, user.id, { name: unique() }, [])).rejects.toMatchObject({
      rule: "NOT_SITE_ADMIN",
    });
    expect(await db.title.count()).toBe(before);
  });

  it("refuses a name that matches an existing Title ignoring case, accents, spacing and punctuation", async () => {
    const discordId = crypto.randomUUID();
    const user = await discordUser(discordId);
    const base = `Pokémon ${crypto.randomUUID().slice(0, 8)}`;
    const existing = await db.title.create({ data: { name: base } });

    for (const typed of [base.toUpperCase(), base.replace("é", "e").replace(" ", ""), `${base}!`]) {
      const error = await createTitle(db, user.id, { name: typed }, [discordId]).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(TitleExistsError);
      expect((error as TitleExistsError).title).toEqual({ id: existing.id, name: base });
    }
  });

  it("refuses a non-admin before looking at their input", async () => {
    const user = await discordUser(crypto.randomUUID());
    await expect(createTitle(db, user.id, { name: "   " }, [])).rejects.toMatchObject({
      rule: "NOT_SITE_ADMIN",
    });
  });

  it("treats a site admin with any of several ids, and only a Discord account, as an admin", async () => {
    const discordId = crypto.randomUUID();
    const user = await discordUser(discordId);
    expect(await isSiteAdmin(db, user.id, ["nobody", discordId])).toBe(true);
    expect(await isSiteAdmin(db, user.id, ["nobody"])).toBe(false);

    const other = await db.user.create({
      data: { name: "Other", email: `${crypto.randomUUID()}@example.test` },
    });
    await db.account.create({ data: { userId: other.id, providerId: "github", accountId: discordId } });
    expect(await isSiteAdmin(db, other.id, [discordId])).toBe(false);
  });

  it("adds only one of two near-duplicates added at the same moment", async () => {
    const discordId = crypto.randomUUID();
    const user = await discordUser(discordId);
    const base = `Racer ${crypto.randomUUID().slice(0, 8)}`;

    const results = await Promise.allSettled([
      createTitle(db, user.id, { name: base }, [discordId]),
      createTitle(db, user.id, { name: base.replace(" ", "").toLowerCase() }, [discordId]),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected");
    expect(rejected?.reason).toBeInstanceOf(TitleExistsError);
  });

  it("keeps C++ and C# apart from C", async () => {
    const discordId = crypto.randomUUID();
    const user = await discordUser(discordId);
    const letter = `Zq${crypto.randomUUID().slice(0, 6)}`;
    await createTitle(db, user.id, { name: letter }, [discordId]);
    await expect(createTitle(db, user.id, { name: `${letter}++` }, [discordId])).resolves.toBeTruthy();
    await expect(createTitle(db, user.id, { name: `${letter}#` }, [discordId])).resolves.toBeTruthy();
  });

  it("refuses a name with no letters or digits, and an empty one", async () => {
    const discordId = crypto.randomUUID();
    const user = await discordUser(discordId);
    await expect(createTitle(db, user.id, { name: "!!!" }, [discordId])).rejects.toBeInstanceOf(
      InvalidInputError,
    );
    await expect(createTitle(db, user.id, { name: "   " }, [discordId])).rejects.toBeInstanceOf(
      InvalidInputError,
    );
  });
});

describe("siteAdminDiscordIds", () => {
  it("reads the comma-separated list, ignoring blanks", () => {
    expect(siteAdminDiscordIds({ SITE_ADMIN_DISCORD_IDS: " 1, 2 ,,3 " })).toEqual(["1", "2", "3"]);
    expect(siteAdminDiscordIds({})).toEqual([]);
  });
});
