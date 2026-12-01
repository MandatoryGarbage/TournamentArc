import { randomUUID } from "node:crypto";
import { numberedSlug, RESERVED_STAGE_SLUGS, slugify, uniqueSlugs } from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";
import { InvalidInputError, SlugTakenError } from "./errors";
import { findStageBySlugs, findTournamentBySlug, suggestTournamentSlug } from "./slugs";
import { defineStages } from "./stages";
import { startStage } from "./start-stage";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { createTitle, createUser, playStage, setUpStartedStage, setUpTournament } from "./testing/fixtures";
import { createTournament, editTournamentSettings, publishTournament } from "./tournaments";

/** A name no other test uses, so its slugs are this test's alone. */
const uniqueName = (prefix = "Weekly") => `${prefix} ${randomUUID().slice(0, 8)}`;

const poolsThenTop4 = [
  { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
  { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
];

async function create(name: string, slug?: string) {
  const [user, title] = await Promise.all([createUser(), createTitle()]);
  return createTournament(db, user.id, { name, slug, titleId: title.id, format: "SINGLE_ELIMINATION" });
}

describe("slugify", () => {
  it("lowercases, drops accents and joins words with single hyphens", () => {
    expect(slugify("Weekly #12: Café  Edition!", "tournament")).toBe("weekly-12-cafe-edition");
    expect(slugify("  --Top 32--  ", "stage")).toBe("top-32");
  });

  it("falls back when the name leaves nothing", () => {
    expect(slugify("🔥🔥", "tournament")).toBe("tournament");
    expect(slugify("日本", "stage")).toBe("stage");
  });

  it("keeps slugs within 60 characters, numbered ones too, without a trailing hyphen", () => {
    const long = slugify(`${"a".repeat(59)} bcd`, "tournament");
    expect(long).toBe("a".repeat(59));
    const numbered = numberedSlug(`${"a".repeat(57)}-bc`, 12);
    expect(numbered).toBe(`${"a".repeat(57)}-12`);
    expect(numbered.length).toBeLessThanOrEqual(60);
  });

  it("makes a list of names unique among themselves", () => {
    expect(uniqueSlugs(["Pools", "pools", "Pools!", "Top 8"], "stage")).toEqual([
      "pools",
      "pools-2",
      "pools-3",
      "top-8",
    ]);
  });

  it("keeps Stage slugs off the reserved ones", () => {
    expect(uniqueSlugs(["Manage", "manage!"], "stage", RESERVED_STAGE_SLUGS)).toEqual([
      "manage-2",
      "manage-3",
    ]);
  });
});

describe("suggestTournamentSlug", () => {
  it("suggests the slug the name makes when it's free", async () => {
    const name = uniqueName();
    expect(await suggestTournamentSlug(db, name)).toBe(slugify(name, "tournament"));
  });

  it("skips taken slugs", async () => {
    const name = uniqueName();
    const base = slugify(name, "tournament");
    await create(name, base);
    await create(name, `${base}-2`);
    await create(name, `${base}-4`);

    expect(await suggestTournamentSlug(db, name)).toBe(`${base}-3`);
  });

  it("can leave out the Tournament being edited", async () => {
    const name = uniqueName();
    const tournament = await create(name);
    expect(await suggestTournamentSlug(db, name)).toBe(`${tournament.slug}-2`);
    expect(await suggestTournamentSlug(db, name, tournament.id)).toBe(tournament.slug);
  });
});

describe("createTournament slugs", () => {
  it("defaults to the suggested slug, skipping taken ones", async () => {
    const name = uniqueName("Friday Night");
    const first = await create(name);
    const second = await create(name);

    expect(first.slug).toBe(slugify(name, "tournament"));
    expect(second.slug).toBe(`${first.slug}-2`);
  });

  it("takes the slug given", async () => {
    const slug = `my-weekly-${randomUUID().slice(0, 8)}`;
    expect((await create(uniqueName(), slug)).slug).toBe(slug);
  });

  it("refuses a taken slug, suggesting a free one", async () => {
    const slug = `taken-${randomUUID().slice(0, 8)}`;
    await create(uniqueName(), slug);

    const error = await rejectionOf(create(uniqueName(), slug));
    expect(error).toBeInstanceOf(SlugTakenError);
    expect(error).toMatchObject({ rule: "SLUG_TAKEN", slug, suggestion: `${slug}-2` });
    expect(await db.tournament.count({ where: { slug } })).toBe(1);
  });

  it("rejects a slug that isn't lowercase letters, digits and single hyphens", async () => {
    for (const slug of ["Has Caps", "two--hyphens", "-leading", "trailing-", "", "a".repeat(61)]) {
      await expect(create(uniqueName(), slug)).rejects.toThrow(InvalidInputError);
    }
  });
});

describe("editTournamentSettings slug", () => {
  it("lets an Admin change the slug while the Tournament is Unpublished", async () => {
    const { tournament, admin } = await setUpTournament();
    const slug = `renamed-${randomUUID().slice(0, 8)}`;

    const { tournament: edited } = await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      slug,
    });

    expect(edited.slug).toBe(slug);
    expect(await findTournamentBySlug(db, tournament.slug)).toBeNull();
  });

  it("refuses a slug another Tournament has", async () => {
    const { tournament, admin } = await setUpTournament();
    const other = await create(uniqueName());

    const error = await rejectionOf(
      editTournamentSettings(db, admin.id, { tournamentId: tournament.id, slug: other.slug }),
    );
    expect(error).toBeInstanceOf(SlugTakenError);
    expect(error).toMatchObject({ slug: other.slug, suggestion: `${other.slug}-2` });
  });

  it("rejects editing the slug of a Published Tournament", async () => {
    const { tournament, admin } = await setUpTournament();
    await publishTournament(db, admin.id, { tournamentId: tournament.id });

    await expectRuleViolation(
      editTournamentSettings(db, admin.id, { tournamentId: tournament.id, slug: `new-${randomUUID()}` }),
      "TOURNAMENT_PUBLISHED",
    );
    expect((await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).slug).toBe(
      tournament.slug,
    );
  });

  it("still allows other settings, and the unchanged slug, on a Published Tournament", async () => {
    const { tournament, admin } = await setUpTournament();
    await publishTournament(db, admin.id, { tournamentId: tournament.id });

    const { tournament: edited } = await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      name: "Renamed",
      slug: tournament.slug,
    });
    expect(edited).toMatchObject({ name: "Renamed", slug: tournament.slug });
  });

  it("doesn't change the slug when the name changes", async () => {
    const { tournament, admin } = await setUpTournament();
    const { tournament: edited } = await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      name: uniqueName(),
    });
    expect(edited.slug).toBe(tournament.slug);
  });
});

describe("Stage slugs", () => {
  it("are made from the Stage names, unique within the Tournament", async () => {
    const { tournament, admin } = await setUpTournament();
    const { stages } = await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [
        { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
        { name: "pools!", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
    });

    expect(stages.map((s) => s.slug)).toEqual(["pools", "pools-2"]);
  });

  it("never take a slug a route uses, so a Stage named Manage doesn't hide the staff area", async () => {
    const { tournament, admin } = await setUpTournament();
    const { stages } = await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [
        { name: "Manage", cut: 4, poolCount: 2, defaultFirstTo: 2 },
        { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
    });

    expect(stages.map((s) => s.slug)).toEqual(["manage-2", "top-4"]);
    expect(await findStageBySlugs(db, tournament.slug, "manage")).toBeNull();
  });

  it("can repeat across Tournaments", async () => {
    const [a, b] = await Promise.all([setUpTournament(), setUpTournament()]);
    for (const { tournament, admin } of [a, b]) {
      await defineStages(db, admin.id, { tournamentId: tournament.id, stages: poolsThenTop4 });
    }
    expect(await findStageBySlugs(db, a.tournament.slug, "pools")).toMatchObject({
      tournamentId: a.tournament.id,
    });
    expect(await findStageBySlugs(db, b.tournament.slug, "pools")).toMatchObject({
      tournamentId: b.tournament.id,
    });
  });

  it("don't change after Stage 1 starts", async () => {
    const { tournament, admin, stageIds } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 8,
      stages: poolsThenTop4,
    });
    const slugsNow = async () =>
      (await db.stage.findMany({ where: { tournamentId: tournament.id }, orderBy: { position: "asc" } })).map(
        (s) => s.slug,
      );
    expect(await slugsNow()).toEqual(["pools", "top-4"]);

    await expectRuleViolation(
      defineStages(db, admin.id, {
        tournamentId: tournament.id,
        stages: poolsThenTop4.map((s) => ({ ...s, name: `Renamed ${s.name}` })),
      }),
      "TOURNAMENT_NOT_DRAFT",
    );
    await playStage(tournament.id, 1, admin.id);
    await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[1]! });

    expect(await slugsNow()).toEqual(["pools", "top-4"]);
  });
});

describe("lookups by slug", () => {
  it("finds a Tournament by its slug", async () => {
    const { tournament } = await setUpTournament();
    expect(await findTournamentBySlug(db, tournament.slug)).toMatchObject({ id: tournament.id });
    expect(await findTournamentBySlug(db, `missing-${randomUUID()}`)).toBeNull();
  });

  it("finds a Stage by its Tournament's slug and its own", async () => {
    const { tournament, admin } = await setUpTournament();
    const { stages } = await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: poolsThenTop4,
    });

    expect(await findStageBySlugs(db, tournament.slug, "top-4")).toMatchObject({ id: stages[1]!.id });
    expect(await findStageBySlugs(db, tournament.slug, "missing")).toBeNull();
    expect(await findStageBySlugs(db, `missing-${randomUUID()}`, "top-4")).toBeNull();
  });
});
