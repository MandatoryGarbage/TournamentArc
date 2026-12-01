import { describe, expect, it, vi } from "vitest";
import { startFirstStageAction } from "@/app/t/[tournament]/manage/setup/projected-actions";
import { manageLanding } from "@/lib/manage/sections";
import { db } from "./testing/db";
import { setUpSeeded } from "./testing/fixtures";
import { setupPage } from "./setup-page";

// Start Stage 1 from the setup dashboard, against the test database, as the signed-in Admin.
const session = vi.hoisted(() => ({ userId: null as string | null }));
const revalidated = vi.hoisted(() => [] as string[]);
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => revalidated.push(path) }));
vi.mock("@/server/auth", () => ({
  getCurrentUser: async () => (session.userId ? { id: session.userId } : null),
  requireUser: async () => {
    if (!session.userId) throw new Error("signed out");
    return { id: session.userId };
  },
}));
vi.mock("./db", async () => {
  const { db } = await import("./testing/db");
  return { getDb: () => db };
});

describe("startFirstStageAction", () => {
  it("starts and Publishes the Tournament, so /manage opens on Queue", async () => {
    const { tournament, admin, stageIds } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 8,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    });
    session.userId = admin.id;
    const setup = await setupPage(db, admin.id, { tournamentId: tournament.id });
    expect(setup.checklist.ready).toBe(true);
    expect(manageLanding(setup.status, "ADMIN", false)).toBe("setup");

    const input = {
      tournamentId: tournament.id,
      slug: tournament.slug,
      stageId: stageIds[0]!,
      acceptWarnings: false,
    };
    expect(await startFirstStageAction(input)).toMatchObject({ ok: true });

    const after = await setupPage(db, admin.id, { tournamentId: tournament.id });
    expect(after.published).toBe(true);
    expect(after.status).toBe("STARTED");
    expect(manageLanding(after.status, "ADMIN", false)).toBe("queue");
    expect(revalidated).toContain(`/t/${tournament.slug}/manage`);
    expect(revalidated).toContain(`/t/${tournament.slug}`);
  });

  it("needs the warnings accepted, and a refusal doesn't start", async () => {
    // 9 Participants, 2 Pools, Cut 6 + 4: each Pool has under twice as many Participants as Qualifiers.
    const { tournament, admin, stageIds } = await setUpSeeded({
      format: "DOUBLE_ELIMINATION",
      count: 9,
      stages: [
        { name: "Pools", cut: 6, poolCount: 2, defaultFirstTo: 2 },
        { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
    });
    session.userId = admin.id;
    const setup = await setupPage(db, admin.id, { tournamentId: tournament.id });
    expect(setup.checklist.ready).toBe(true);
    expect(setup.checklist.warnings.length).toBeGreaterThan(0);

    const input = {
      tournamentId: tournament.id,
      slug: tournament.slug,
      stageId: stageIds[0]!,
      acceptWarnings: false,
    };
    expect(await startFirstStageAction(input)).toMatchObject({ ok: false });
    expect((await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).status).toBe("DRAFT");

    expect(await startFirstStageAction({ ...input, acceptWarnings: true })).toMatchObject({ ok: true });
    const started = await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } });
    expect(started.status).toBe("STARTED");
    expect(started.published).toBe(true);
  });
});
