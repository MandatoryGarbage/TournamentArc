import { describe, expect, it, vi } from "vitest";
import { saveSettingsAction, setPublishedAction } from "@/app/t/[tournament]/manage/setup/actions";
import { ForbiddenError } from "./errors";
import { setupPage } from "./setup-page";
import { db } from "./testing/db";
import {
  createStages,
  enterParticipants,
  setTournamentStatus,
  setUpSeeded,
  setUpTournament,
} from "./testing/fixtures";

// The setup read and the dashboard's own Server Actions against the test database, as the signed-in Admin.
const session = vi.hoisted(() => ({ userId: "" }));
const revalidated = vi.hoisted(() => [] as string[]);
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => revalidated.push(path) }));
vi.mock("@/server/auth", () => ({ requireUser: async () => ({ id: session.userId }) }));
vi.mock("./db", async () => {
  const { db } = await import("./testing/db");
  return { getDb: () => db };
});

describe("setupPage", () => {
  it("a new Tournament has no Stages or Participants, so it isn't ready", async () => {
    const { tournament, admin, organizer, title } = await setUpTournament();

    const page = await setupPage(db, admin.id, { tournamentId: tournament.id });

    expect(page).toMatchObject({
      tournamentId: tournament.id,
      slug: tournament.slug,
      title: { titleId: title.id },
      status: "DRAFT",
      published: false,
      participants: [],
      stages: [],
    });
    expect(page.staff.map((s) => [s.userId, s.role])).toEqual([
      [admin.id, "ADMIN"],
      [organizer.id, "ORGANIZER"],
    ]);
    expect(page.checklist).toMatchObject({
      participantCount: 0,
      stageCount: 0,
      stagesValid: false,
      seedsComplete: false,
      hasEnoughParticipants: false,
      ready: false,
    });
    expect(page.checklist.blocked.map((p) => p.code)).toEqual(["noStages"]);
  });

  it("is Admin only", async () => {
    const { tournament, organizer, outsider } = await setUpTournament();
    await expect(setupPage(db, organizer.id, { tournamentId: tournament.id })).rejects.toThrow(
      ForbiddenError,
    );
    await expect(setupPage(db, outsider.id, { tournamentId: tournament.id })).rejects.toThrow(ForbiddenError);
  });

  it("counts Participants and Seeds, and reports Stage checks from what is stored", async () => {
    const { tournament, admin } = await setUpTournament({ format: "SINGLE_ELIMINATION" });
    await enterParticipants(tournament.id, 8);
    await createStages(tournament.id, [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }]);

    const unseeded = (await setupPage(db, admin.id, { tournamentId: tournament.id })).checklist;
    expect(unseeded).toMatchObject({
      participantCount: 8,
      seededCount: 0,
      stagesValid: true,
      seedsComplete: false,
      ready: false,
    });

    const seeded = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 8,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    });
    const page = await setupPage(db, seeded.admin.id, { tournamentId: seeded.tournament.id });
    expect(page.checklist).toMatchObject({
      seededCount: 8,
      seedsComplete: true,
      stagesValid: true,
      ready: true,
    });
    expect(page.participants.map((p) => p.seed)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(page.stages).toMatchObject([
      { number: 1, name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 },
    ]);
  });
});

describe("saveSettingsAction", () => {
  it("changing Format shows in the checklist once saved, and revalidates the dashboard", async () => {
    // A Cut of 12 (4 Winners-side + 8 Losers-side) only works in Double Elimination. Stages written
    // while the Tournament was Double Elimination block under Single Elimination, and clear once it is
    // switched back.
    const { tournament, admin } = await setUpTournament({ format: "SINGLE_ELIMINATION" });
    await enterParticipants(tournament.id, 32);
    await createStages(tournament.id, [
      { name: "Pools", cut: 12, poolCount: 1, defaultFirstTo: 2 },
      { name: "Finals", cut: null, poolCount: 1, defaultFirstTo: 3 },
    ]);
    session.userId = admin.id;
    const checklist = async () => (await setupPage(db, admin.id, { tournamentId: tournament.id })).checklist;
    const before = await checklist();
    expect(before).toMatchObject({ stagesValid: false });
    expect(before.blocked.length).toBeGreaterThan(0);

    const result = await saveSettingsAction({
      tournamentId: tournament.id,
      currentSlug: tournament.slug,
      format: "DOUBLE_ELIMINATION",
    });

    expect(result).toMatchObject({ ok: true, value: { slug: tournament.slug } });
    const page = await setupPage(db, admin.id, { tournamentId: tournament.id });
    expect(page.format).toBe("DOUBLE_ELIMINATION");
    expect(page.checklist).toMatchObject({ stagesValid: true, blocked: [] });
    expect(revalidated).toContain(`/t/${tournament.slug}/manage`);
  });

  it("a Format that blocks the Stages is refused and the checklist is unchanged", async () => {
    const { tournament, admin } = await setUpSeeded({
      format: "DOUBLE_ELIMINATION",
      count: 64,
      stages: [
        { name: "Pools", cut: 48, poolCount: 16, defaultFirstTo: 2 },
        { name: "Finals", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
    });
    session.userId = admin.id;

    const result = await saveSettingsAction({
      tournamentId: tournament.id,
      currentSlug: tournament.slug,
      format: "SINGLE_ELIMINATION",
    });

    expect(result).toMatchObject({ ok: false, error: { kind: "StagesBlockedError" } });
    expect((await setupPage(db, admin.id, { tournamentId: tournament.id })).format).toBe(
      "DOUBLE_ELIMINATION",
    );
  });

  it("changes the slug while Unpublished, and refuses it once Published", async () => {
    const { tournament, admin } = await setUpTournament();
    session.userId = admin.id;

    const renamed = await saveSettingsAction({
      tournamentId: tournament.id,
      currentSlug: tournament.slug,
      slug: `${tournament.slug}-new`,
    });
    expect(renamed).toMatchObject({ ok: true, value: { slug: `${tournament.slug}-new` } });

    const published = await setPublishedAction({
      tournamentId: tournament.id,
      slug: `${tournament.slug}-new`,
      published: true,
    });
    expect(published).toMatchObject({ ok: true, value: { published: true } });

    const refused = await saveSettingsAction({
      tournamentId: tournament.id,
      currentSlug: `${tournament.slug}-new`,
      slug: `${tournament.slug}-again`,
    });
    expect(refused).toMatchObject({
      ok: false,
      error: { kind: "RuleViolationError", rule: "TOURNAMENT_PUBLISHED" },
    });
  });
});

describe("setPublishedAction", () => {
  it("publishes and unpublishes in Draft, and Unpublish is refused once Started", async () => {
    const { tournament, admin } = await setUpTournament();
    session.userId = admin.id;
    const set = (published: boolean) =>
      setPublishedAction({ tournamentId: tournament.id, slug: tournament.slug, published });
    const state = async () => (await setupPage(db, admin.id, { tournamentId: tournament.id })).published;

    expect(await set(true)).toMatchObject({ ok: true });
    expect(await state()).toBe(true);
    expect(await set(false)).toMatchObject({ ok: true });
    expect(await state()).toBe(false);

    await set(true);
    await setTournamentStatus(tournament.id, "STARTED");
    expect(await set(false)).toMatchObject({
      ok: false,
      error: { kind: "RuleViolationError", rule: "TOURNAMENT_NOT_DRAFT" },
    });
    expect(await state()).toBe(true);
  });
});
