import { describe, expect, it, vi } from "vitest";
import {
  callMatchPanelAction,
  dqInMatchPanelAction,
  loadMatchPanelAction,
  reportResultPanelAction,
} from "@/components/match-panel/actions";
import { db } from "./testing/db";
import { createUser, setUpStartedStage } from "./testing/fixtures";

// The Match panel's read and Server Actions against the test database, as the signed-in Organizer.
const session = vi.hoisted(() => ({ userId: "" }));
const revalidated = vi.hoisted(() => [] as string[]);
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => revalidated.push(path) }));
vi.mock("@/server/auth", () => ({ requireUser: async () => ({ id: session.userId }) }));
vi.mock("./db", async () => {
  const { db } = await import("./testing/db");
  return { getDb: () => db };
});

async function setUp() {
  const started = await setUpStartedStage({
    format: "SINGLE_ELIMINATION",
    count: 8,
    stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 3 }],
  });
  session.userId = started.organizer.id;
  const target = await started.match("WINNERS", 1, 1);
  const input = { tournamentId: started.tournament.id, slug: started.tournament.slug, matchId: target.id };
  return { ...started, target, input };
}

describe("the Match panel read and actions", () => {
  it("reads a Match in any status, with Seeds and the result", async () => {
    const { tournament, target, input } = await setUp();
    const read = await loadMatchPanelAction({ tournamentId: input.tournamentId, matchId: target.id });
    expect(read).toMatchObject({
      ok: true,
      value: {
        matchId: target.id,
        version: target.version,
        status: "READY",
        firstTo: 3,
        stageName: "Bracket",
        participantA: { seed: 1 },
        participantB: { seed: 8 },
        result: null,
      },
    });

    await reportResultPanelAction({ ...input, version: target.version, scoreA: 3, scoreB: 0 });
    const after = await loadMatchPanelAction({ tournamentId: tournament.id, matchId: target.id });
    expect(after).toMatchObject({
      ok: true,
      value: { status: "COMPLETED", result: { outcome: "PLAYED", scoreA: 3, scoreB: 0 } },
    });
  });

  it("refuses a Match of another Tournament and a User who isn't staff", async () => {
    const { target, input } = await setUp();
    const other = await setUp();
    expect(
      await loadMatchPanelAction({ tournamentId: other.tournament.id, matchId: target.id }),
    ).toMatchObject({ ok: false });

    session.userId = (await createUser("Outsider")).id;
    expect(
      await loadMatchPanelAction({ tournamentId: input.tournamentId, matchId: target.id }),
    ).toMatchObject({ ok: false });
  });

  it("calls, refuses an invalid Score, and revalidates the staff area", async () => {
    const { target, input } = await setUp();
    expect(await callMatchPanelAction({ ...input, version: target.version })).toMatchObject({ ok: true });
    const called = await db.match.findUniqueOrThrow({ where: { id: target.id } });
    expect(called.status).toBe("IN_PROGRESS");

    // 2–1 in a First To 3 is refused by the server too, and the Match is unchanged.
    expect(
      await reportResultPanelAction({ ...input, version: called.version, scoreA: 2, scoreB: 1 }),
    ).toMatchObject({ ok: false });
    expect((await db.match.findUniqueOrThrow({ where: { id: target.id } })).status).toBe("IN_PROGRESS");
    expect(revalidated).toContain(`/t/${input.slug}/manage`);
  });

  it("DQs a Participant: the opponent wins with no Score", async () => {
    const { target, input } = await setUp();
    const stale = await dqInMatchPanelAction({
      ...input,
      version: target.version + 1,
      dqParticipantId: target.participantAId!,
    });
    expect(stale).toMatchObject({ ok: false });

    expect(
      await dqInMatchPanelAction({
        ...input,
        version: target.version,
        dqParticipantId: target.participantAId!,
      }),
    ).toMatchObject({ ok: true });
    const done = await db.match.findUniqueOrThrow({ where: { id: target.id } });
    expect(done).toMatchObject({
      status: "COMPLETED",
      outcome: "DQ",
      winnerId: target.participantBId,
      dqParticipantId: target.participantAId,
      scoreA: null,
    });
  });
});
