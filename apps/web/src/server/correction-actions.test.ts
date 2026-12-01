import { describe, expect, it, vi } from "vitest";
import {
  correctionPreviewAction,
  correctResultPanelAction,
} from "@/components/match-panel/correction-actions";
import { dqInMatch, reportResult } from "./matches";
import { startStage } from "./start-stage";
import { db } from "./testing/db";
import { playStage, setUpStartedStage } from "./testing/fixtures";

// The Match panel's correction Server Actions against the test database, as the signed-in Organizer.
const session = vi.hoisted(() => ({ userId: "" }));
const revalidated = vi.hoisted(() => [] as string[]);
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => revalidated.push(path) }));
vi.mock("@/server/auth", () => ({ requireUser: async () => ({ id: session.userId }) }));
vi.mock("./db", async () => {
  const { db } = await import("./testing/db");
  return { getDb: () => db };
});

/** Single Elimination, 4 Participants, First To 2, with both semi-finals and the final played. */
async function setUpPlayed() {
  const started = await setUpStartedStage({
    format: "SINGLE_ELIMINATION",
    count: 4,
    stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }],
  });
  session.userId = started.organizer.id;
  const play = async (round: number, position: number, scoreA: number, scoreB: number) => {
    const m = await started.match("WINNERS", round, position);
    await reportResult(db, started.organizer.id, {
      tournamentId: started.tournament.id,
      matchId: m.id,
      version: m.version,
      scoreA,
      scoreB,
    });
  };
  await play(1, 1, 2, 0);
  await play(1, 2, 2, 0);
  await play(2, 1, 2, 0);
  const input = (m: { id: string; version: number }) => ({
    tournamentId: started.tournament.id,
    slug: started.tournament.slug,
    matchId: m.id,
    version: m.version,
  });
  return { ...started, input };
}

describe("the correction Server Actions", () => {
  it("previews the Matches a winner change clears, with names and current results", async () => {
    const { tournament, match } = await setUpPlayed();
    const first = await match("WINNERS", 1, 1);
    const final = await match("WINNERS", 2, 1);

    const read = await correctionPreviewAction({ tournamentId: tournament.id, matchId: first.id });

    expect(read).toMatchObject({
      ok: true,
      value: {
        clears: [
          {
            matchId: final.id,
            version: final.version,
            where: "Bracket · Round 2",
            result: expect.stringMatching(/ 2–0 .*, .* wins$/),
          },
        ],
        blockedBy: [],
      },
    });
  });

  it("saves a Score-only correction straight away, with no confirmation", async () => {
    const { tournament, match, input } = await setUpPlayed();
    const first = await match("WINNERS", 1, 1);

    const result = await correctResultPanelAction({
      ...input(first),
      result: { outcome: "PLAYED", scoreA: 2, scoreB: 1 },
    });

    expect(result).toEqual({ ok: true, value: { winnerChanged: false } });
    expect(await match("WINNERS", 1, 1)).toMatchObject({ scoreA: 2, scoreB: 1, winnerId: first.winnerId });
    expect((await match("WINNERS", 2, 1)).status).toBe("COMPLETED");
    expect(revalidated).toContain(`/t/${tournament.slug}/manage`);
  });

  it("applies a winner change only with the confirmed list, and re-lists when the list changed", async () => {
    const { match, input } = await setUpPlayed();
    const first = await match("WINNERS", 1, 1);
    const final = await match("WINNERS", 2, 1);
    const flip = { outcome: "PLAYED", scoreA: 0, scoreB: 2 } as const;

    // Without a confirmation nothing is saved, and the failure carries the Matches to show.
    const unconfirmed = await correctResultPanelAction({ ...input(first), result: flip });
    expect(unconfirmed).toMatchObject({
      ok: false,
      error: { kind: "WinnerChangeNotConfirmedError", clears: [{ id: final.id }] },
    });
    expect(await match("WINNERS", 1, 1)).toMatchObject({ scoreA: 2, winnerId: first.winnerId });

    // A confirmation of a list that's no longer the list fails the same way.
    const stale = await correctResultPanelAction({
      ...input(first),
      result: flip,
      confirmedClears: [{ matchId: first.id, version: first.version }],
    });
    expect(stale).toMatchObject({ ok: false, error: { kind: "WinnerChangeNotConfirmedError" } });
    expect(await match("WINNERS", 1, 1)).toMatchObject({ scoreA: 2, winnerId: first.winnerId });

    const confirmed = await correctResultPanelAction({
      ...input(first),
      result: flip,
      confirmedClears: [{ matchId: final.id, version: final.version }],
    });
    expect(confirmed).toEqual({ ok: true, value: { winnerChanged: true } });
    expect(await match("WINNERS", 1, 1)).toMatchObject({ scoreB: 2, winnerId: first.participantBId });
    expect((await match("WINNERS", 2, 1)).status).not.toBe("COMPLETED");
  });

  it("says a later Stage has started: the winner can't change, a Score-only correction still can", async () => {
    const started = await setUpStartedStage({
      format: "DOUBLE_ELIMINATION",
      count: 8,
      stages: [
        { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
        { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
    });
    session.userId = started.organizer.id;
    await playStage(started.tournament.id, 1, started.organizer.id);
    await startStage(db, started.admin.id, {
      tournamentId: started.tournament.id,
      stageId: started.stageIds[1]!,
    });
    const poolFinal = await started.match("WINNERS", 2, 1);
    const base = {
      tournamentId: started.tournament.id,
      slug: started.tournament.slug,
      matchId: poolFinal.id,
      version: poolFinal.version,
    };

    const read = await correctionPreviewAction({ tournamentId: base.tournamentId, matchId: poolFinal.id });
    if (!read.ok) throw new Error("preview failed");
    expect(read.value.blockedBy.length).toBeGreaterThan(0);
    expect(read.value.blockedBy[0]!.where).toMatch(/^Top 4/);

    const flip = await correctResultPanelAction({
      ...base,
      result: { outcome: "PLAYED", scoreA: 0, scoreB: 2 },
      confirmedClears: read.value.clears.map((m) => ({ matchId: m.matchId, version: m.version })),
    });
    expect(flip).toMatchObject({
      ok: false,
      error: { kind: "RuleViolationError", rule: "LATER_STAGE_STARTED" },
    });

    const scoreOnly = await correctResultPanelAction({
      ...base,
      result: { outcome: "PLAYED", scoreA: 2, scoreB: 1 },
    });
    expect(scoreOnly).toEqual({ ok: true, value: { winnerChanged: false } });
  });

  it("undoes a DQ in a Match: into a played result, or a DQ of the other Participant", async () => {
    const started = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    });
    session.userId = started.organizer.id;
    const target = await started.match("WINNERS", 1, 1);
    const tournamentId = started.tournament.id;
    await dqInMatch(db, started.organizer.id, {
      tournamentId,
      matchId: target.id,
      version: target.version,
      dqParticipantId: target.participantAId!,
    });
    const base = (m: { id: string; version: number }) => ({
      tournamentId,
      slug: started.tournament.slug,
      matchId: m.id,
      version: m.version,
    });
    const confirmation = async () => {
      const read = await correctionPreviewAction({ tournamentId, matchId: target.id });
      if (!read.ok) throw new Error("preview failed");
      return read.value.clears.map((m) => ({ matchId: m.matchId, version: m.version }));
    };

    // The DQ'd Participant (A) plays and wins instead: the winner changes.
    const played = await correctResultPanelAction({
      ...base(await started.match("WINNERS", 1, 1)),
      result: { outcome: "PLAYED", scoreA: 2, scoreB: 0 },
      confirmedClears: await confirmation(),
    });
    expect(played).toEqual({ ok: true, value: { winnerChanged: true } });
    expect(await started.match("WINNERS", 1, 1)).toMatchObject({
      outcome: "PLAYED",
      winnerId: target.participantAId,
      dqParticipantId: null,
    });

    // And back to a DQ, this time of A (the winner now): B wins.
    const other = await correctResultPanelAction({
      ...base(await started.match("WINNERS", 1, 1)),
      result: { outcome: "DQ", dqParticipantId: target.participantAId! },
      confirmedClears: await confirmation(),
    });
    expect(other).toEqual({ ok: true, value: { winnerChanged: true } });
    expect(await started.match("WINNERS", 1, 1)).toMatchObject({
      outcome: "DQ",
      winnerId: target.participantBId,
    });
  });
});
