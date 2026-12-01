import { describe, expect, it, vi } from "vitest";
import { startStageAction } from "@/app/t/[tournament]/manage/bracket/actions";
import { staffRoleAction } from "@/components/staff/actions";
import { db } from "./testing/db";
import { createUser, playStage, setUpStartedStage } from "./testing/fixtures";

// The staff Bracket view's Server Actions against the test database, as whoever is signed in.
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

const stages = [
  { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
  { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
];

describe("startStageAction", () => {
  it("starts Stage 2 for an Admin once Stage 1 is Completed, and refuses an Organizer", async () => {
    const { tournament, admin, organizer, stageIds } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 8,
      stages,
    });
    const input = { tournamentId: tournament.id, slug: tournament.slug, stageId: stageIds[1]! };

    session.userId = admin.id;
    expect(await startStageAction(input)).toMatchObject({ ok: false });

    await playStage(tournament.id, 1, organizer.id);
    session.userId = organizer.id;
    expect(await startStageAction(input)).toMatchObject({ ok: false });
    expect((await db.stage.findUniqueOrThrow({ where: { id: stageIds[1]! } })).status).toBe("DRAFT");

    session.userId = admin.id;
    expect(await startStageAction(input)).toMatchObject({ ok: true });
    expect((await db.stage.findUniqueOrThrow({ where: { id: stageIds[1]! } })).status).toBe("STARTED");
    expect(revalidated).toContain(`/t/${tournament.slug}/manage`);
    expect(revalidated).toContain(`/t/${tournament.slug}`);
  });
});

describe("staffRoleAction", () => {
  it("gives staff their role and everyone else null", async () => {
    const { tournament, admin, organizer } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    });
    const outsider = await createUser("Outsider");
    const roleFor = async (userId: string | null) => {
      session.userId = userId;
      return staffRoleAction(tournament.slug);
    };
    expect(await roleFor(admin.id)).toBe("ADMIN");
    expect(await roleFor(organizer.id)).toBe("ORGANIZER");
    expect(await roleFor(outsider.id)).toBeNull();
    expect(await roleFor(null)).toBeNull();
  });
});
