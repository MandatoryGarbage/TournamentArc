import { describe, expect, it } from "vitest";
import {
  isSyntheticMatchId,
  matchPosition,
  mergeMatches,
  newMatch,
  positionKey,
  resultOf,
  sameQueuedResult,
  seedIndex,
  syntheticMatchId,
  toMatchState,
  toReportedResult,
  winnerOfQueued,
  withState,
} from "./engine-state";
import {
  GRAND_FINALS_RESET,
  aWins,
  dq,
  makeSnapshot,
  participantId,
  played,
  rowAt,
  winnersAt,
} from "./testing";

describe("converting Matches to engine states and back", () => {
  const snapshot = makeSnapshot({ seeds: 8 });
  const index = seedIndex(snapshot.seeds);

  it("maps Participant ids to Seeds and a stored side to the engine's", () => {
    const row = rowAt(snapshot.matches, winnersAt(1, 1));
    const state = toMatchState(row, index);
    expect(state.position).toEqual(winnersAt(1, 1));
    expect(state.participantA).toBe(snapshot.seeds[row.participantAId!]);
    expect(state.status).toBe("ready");
    expect(state.result).toBeNull();
    expect(matchPosition(row)).toEqual(state.position);
  });

  it("round-trips a Completed Match, played or DQ'd", () => {
    const row = rowAt(snapshot.matches, winnersAt(1, 1));
    const a = snapshot.seeds[row.participantAId!]!;
    const b = snapshot.seeds[row.participantBId!]!;
    const played = withState(
      row,
      {
        ...toMatchState(row, index),
        status: "completed",
        result: { outcome: "played", winner: b, scoreA: 1, scoreB: 2 },
      },
      index,
    );
    expect(played).toMatchObject({
      status: "COMPLETED",
      outcome: "PLAYED",
      scoreA: 1,
      scoreB: 2,
      winnerId: row.participantBId,
      dqParticipantId: null,
    });
    expect(toMatchState(played, index).result).toEqual({
      outcome: "played",
      winner: b,
      scoreA: 1,
      scoreB: 2,
    });

    const dqd = withState(
      row,
      { ...toMatchState(row, index), status: "completed", result: { outcome: "dq", winner: b, dq: a } },
      index,
    );
    expect(dqd).toMatchObject({
      outcome: "DQ",
      dqParticipantId: row.participantAId,
      scoreA: null,
      scoreB: null,
    });
    expect(toMatchState(dqd, index).result).toEqual({ outcome: "dq", winner: b, dq: a });
    expect(withState(dqd, toMatchState(row, index), index)).toMatchObject({
      status: "READY",
      winnerId: null,
      outcome: null,
    });
  });

  it("keeps version and identity, and clears reportedAt only for a new result", () => {
    const row = {
      ...rowAt(snapshot.matches, winnersAt(1, 1)),
      version: 7,
      reportedAt: "2026-12-03T09:00:00.000Z",
    };
    const same = withState(row, toMatchState(row, index), index);
    expect(same).toEqual(row);
    const state = toMatchState(row, index);
    const next = withState(
      row,
      {
        ...state,
        status: "completed",
        result: { outcome: "played", winner: state.participantA!, scoreA: 2, scoreB: 0 },
      },
      index,
    );
    expect(next).toMatchObject({ id: row.id, version: 7, reportedAt: null });
  });

  it("throws for a Participant that isn't in the Tournament", () => {
    const row = { ...rowAt(snapshot.matches, winnersAt(1, 1)), participantAId: "ghost" };
    expect(() => toMatchState(row, index)).toThrow(/ghost/);
    expect(index.seedOf("ghost")).toBeUndefined();
    expect(() => index.idOf(99)).toThrow();
  });

  it("gives a created Match a synthetic id and version 0", () => {
    const state = toMatchState(rowAt(snapshot.matches, winnersAt(1, 1)), index);
    const created = newMatch({ ...state, position: GRAND_FINALS_RESET }, "pool-1-1", index);
    expect(created.id).toBe(syntheticMatchId(GRAND_FINALS_RESET));
    expect(isSyntheticMatchId(created.id)).toBe(true);
    expect(isSyntheticMatchId("m1")).toBe(false);
    expect(created).toMatchObject({ side: "GRAND_FINALS", round: 2, version: 0, poolId: "pool-1-1" });
    expect(positionKey(GRAND_FINALS_RESET)).toBe("grandFinals:2:1");
  });
});

describe("queued results", () => {
  it("reads the result a Completed Match holds", () => {
    const snapshot = makeSnapshot();
    const row = rowAt(snapshot.matches, winnersAt(1, 1));
    expect(resultOf(row)).toBeNull();
    expect(resultOf({ ...row, status: "COMPLETED", outcome: "PLAYED", scoreA: 2, scoreB: 1 })).toEqual(
      played(2, 1),
    );
    expect(resultOf({ ...row, status: "COMPLETED", outcome: "DQ", dqParticipantId: "p1" })).toEqual(dq("p1"));
  });

  it("compares outcome and scores, or the DQ'd Participant", () => {
    expect(sameQueuedResult(played(2, 0), played(2, 0))).toBe(true);
    expect(sameQueuedResult(played(2, 0), played(2, 1))).toBe(false);
    expect(sameQueuedResult(played(2, 0), dq("p1"))).toBe(false);
    expect(sameQueuedResult(dq("p1"), dq("p1"))).toBe(true);
    expect(sameQueuedResult(dq("p1"), dq("p2"))).toBe(false);
  });

  it("finds the winner", () => {
    expect(winnerOfQueued(aWins, "a", "b")).toBe("a");
    expect(winnerOfQueued(played(1, 2), "a", "b")).toBe("b");
    expect(winnerOfQueued(dq("a"), "a", "b")).toBe("b");
    expect(winnerOfQueued(dq("b"), "a", "b")).toBe("a");
  });

  it("converts to the engine's reported result", () => {
    const index = seedIndex({ [participantId(3)]: 3 });
    expect(toReportedResult(played(2, 1), index)).toEqual({ outcome: "played", scoreA: 2, scoreB: 1 });
    expect(toReportedResult(dq(participantId(3)), index)).toEqual({ outcome: "dq", dq: 3 });
    expect(() => toReportedResult(dq("ghost"), index)).toThrow();
  });
});

describe("mergeMatches", () => {
  const snapshot = makeSnapshot();
  const [first, second] = snapshot.matches;

  it("keeps the highest version of each Match", () => {
    const newer = { ...first!, version: 3, status: "COMPLETED" as const };
    expect(mergeMatches(snapshot.matches, [newer])[0]).toBe(newer);
    expect(mergeMatches([newer], [{ ...first!, version: 2 }])[0]).toBe(newer);
    expect(mergeMatches([newer], [{ ...first!, version: 3, status: "READY" }])[0]).toBe(newer);
  });

  it("adds Matches it doesn't hold, in Bracket order", () => {
    const reset = { ...second!, id: "new", side: "GRAND_FINALS" as const, round: 2, position: 1 };
    const merged = mergeMatches(snapshot.matches.slice(0, 2), [reset]);
    expect(merged.map((m) => m.id)).toEqual([first!.id, second!.id, "new"]);
  });
});
