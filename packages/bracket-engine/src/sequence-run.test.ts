import { describe, expect, it } from "vitest";
import { entrySeedsFromBracket } from "./entry-seeds";
import { correctResult } from "./correction";
import { tournamentPlacements } from "./placements";
import { projectBracket, projectRemaining } from "./projection";
import { startStage, tournamentProgress, type MatchState } from "./progression";
import { projectRoundRobinBracket, roundRobinBracketPlacements } from "./round-robin-bracket";
import { correctRoundRobinResult, roundRobinPlacements, type RoundRobinMatchState } from "./round-robin-play";
import { sequencePlacements } from "./sequence-placements";
import { projectSequence } from "./sequence-projection";
import {
  bracketQualifierSlots,
  correctionAcrossHandOver,
  resolveSequence,
  type SequenceRun,
} from "./sequence-run";
import { de, layoutOf, newRun, playSegment, playThrough, robin, se, seedsUpTo } from "./sequence-test-utils";
import { tournamentLayout } from "./stages";

const range = (n: number) => seedsUpTo(n);

describe("a Bracket that hands over at a Cut", () => {
  it("holds only the Matches played up to the Cut, with nowhere to go past it", () => {
    const layout = layoutOf(16, [de(8), robin(1, null)]);
    const first = layout.segments[0]!;
    if (first.kind !== "bracket") throw new Error("expected a Bracket");
    const { layout: bracket } = first;
    expect(bracket.stages).toHaveLength(1);
    expect(bracket.stages[0]!.qualifiers).toEqual({ winners: 4, losers: 4 });
    expect(bracket.grandFinalsReset).toBeNull();
    // Winners Rounds 1 and 2 (8 + 4 Matches) and Losers Rounds 1 and 2 (4 + 4): no Grand Finals.
    expect(bracket.matches).toHaveLength(8 + 4 + 4 + 4);
    expect(bracket.matches.some((m) => m.position.side === "grandFinals")).toBe(false);
    const exists = new Set(bracket.matches.map((m) => JSON.stringify(m.position)));
    for (const m of bracket.matches) {
      if (m.winnerTo) expect(exists.has(JSON.stringify(m.winnerTo.match))).toBe(true);
      if (m.loserTo) expect(exists.has(JSON.stringify(m.loserTo.match))).toBe(true);
    }
  });

  it("is a Stage with a Cut like any other for a Bracket that plays on", () => {
    const result = tournamentLayout({
      format: "singleElimination",
      seeds: range(16),
      stages: [{ cut: 8, pools: 1, firstTo: 2 }],
      continues: true,
    });
    expect(result.status).toBe("ok");
    // Without it the same Stage would be the last, which has no Cut.
    expect(
      tournamentLayout({
        format: "singleElimination",
        seeds: range(16),
        stages: [{ cut: 8, pools: 1, firstTo: 2 }],
      }).status,
    ).toBe("blocked");
  });

  it("completes with its Stage, and has no winner of its own to project", () => {
    const run = playSegment(newRun(16, [de(8), robin(1, null)]), 0);
    const segment = resolveSequence(run)[0]!;
    const progress = tournamentProgress(segment.running!, segment.matches as MatchState[]);
    expect(progress).toMatchObject({ completed: true, stages: [{ status: "completed" }] });
    expect(() => projectRemaining(segment.running!, [])).toThrow(/hands over/);
    expect(projectBracket(segment.running!, []).matches.length).toBeGreaterThan(0);
  });

  it("starts as any Stage does", () => {
    const segment = resolveSequence(newRun(16, [se(8), robin(1, null)]))[0]!;
    const started = startStage(segment.running!, [], 1);
    expect(started.status).toBe("ok");
  });
});

describe("Entry Seeds at a hand-over, from results", () => {
  it("takes the Winners side first out of Double Elimination, then the Losers side, each by Seed", () => {
    // Seed 2 loses to Seed 7 in Winners Round 2 and drops to the Losers Bracket: the Winners side is
    // 1, 3, 4 and 7, so Seed 2 follows them although they have a better Seed than Seed 3.
    const upset = (a: number, b: number) => ([a, b].sort().join() === "2,7" ? 7 : Math.min(a, b));
    const run = playSegment(newRun(16, [de(8), robin(1, null)]), 0, upset);
    const next = resolveSequence(run)[1]!;
    expect(next.entering!.order).toEqual([1, 3, 4, 7, 2, 5, 6, 8]);
    expect(next.entering!.toEntrySeed.get(2)).toBe(5);
    // The Final Pool is in Entry Seeds, and Tournament Seeds map to them and back.
    expect(next.roundRobin!.pools).toEqual([[1, 2, 3, 4, 5, 6, 7, 8]]);
    expect(next.toSeed.get(5)).toBe(2);
    expect(next.toLocal.get(2)).toBe(5);
    expect(next.status).toBe("known");
  });

  it("starts everyone in the Winners Bracket of a Double Elimination Bracket entered at a hand-over", () => {
    const run = playSegment(newRun(32, [se(16), de(null)]), 0);
    const next = resolveSequence(run)[1]!;
    if (next.layout.kind !== "bracket") throw new Error("expected a Bracket");
    expect(next.layout.layout.bracket.slots.filter((s) => s !== null)).toHaveLength(16);
    const started = startStage(next.running!, [], 1);
    if (started.status !== "ok") throw new Error(started.message);
    // Every Match in Winners Round 1 is Ready, and nothing exists in the Losers Bracket yet being played.
    const round1 = started.matches.filter((m) => m.position.side === "winners" && m.position.round === 1);
    expect(round1.every((m) => m.status === "ready")).toBe(true);
    expect(started.matches.filter((m) => m.position.side === "losers" && m.status === "ready")).toEqual([]);
  });

  it("qualifies Winners Bracket losers still waiting to drop at a W + 2W Cut, on the Losers side", () => {
    // 16 in Double Elimination to 12 = 4 + 8: after Losers Round 1, the 4 Winners Round 2 losers have
    // not played yet.
    const run = playSegment(newRun(16, [de(12), se(null)]), 0);
    const first = resolveSequence(run)[0]!;
    const { winners, losers } = bracketQualifierSlots(
      first.running!.layout,
      projectBracket(first.running!, first.matches as MatchState[]).outcomes,
      new Set(),
    );
    expect([...winners].sort()).toEqual([1, 2, 3, 4]);
    expect([...losers].sort((a, b) => (a as number) - (b as number))).toEqual(range(12).slice(4));
    expect(resolveSequence(run)[1]!.entering!.order).toEqual(range(12));
  });

  it("leaves a vacant Entry Seed for a Participant DQ'd out of a Bracket, and a Bye for them in the next", () => {
    // Seeds 14 and 3 are both DQ'd, 14 first, so 3 survives Round 1 of Single Elimination to Top 8
    // without being there to qualify.
    const draft = newRun(16, [se(8), de(null)], { dqFromTournament: [14, 3] });
    const run = playSegment(draft, 0);
    const next = resolveSequence(run)[1]!;
    expect(next.entering!.order).toEqual([1, 2, null, 4, 5, 6, 7, 8]);
    expect(next.entering!.vacant).toEqual([3]);
    expect(next.toSeed.has(3)).toBe(false);
    // The vacant Entry Seed plays as a DQ'd Participant: Entry Seed 3 loses its Match by DQ at once.
    expect(next.running!.dqFromTournament).toEqual([3]);
    const started = startStage(next.running!, [], 1);
    if (started.status !== "ok") throw new Error(started.message);
    expect(started.matches.find((m) => m.result?.outcome === "dq" && m.result.dq === 3)).toBeDefined();
  });

  it("leaves a vacant Entry Seed out of the Pool in a round robin Stage, which plays with one fewer Participant", () => {
    const run = playSegment(newRun(16, [se(8), robin(1, null)], { dqFromTournament: [14, 3] }), 0);
    const next = resolveSequence(run)[1]!;
    expect(next.entering!.order).toEqual([1, 2, null, 4, 5, 6, 7, 8]);
    expect(next.roundRobin!.pools).toEqual([[1, 2, 4, 5, 6, 7, 8]]);
    const finished = playSegment(run, 1);
    const placements = sequencePlacements(finished);
    // Seven Participants in the Pool take 1st to 7th; the DQ'd one never played a Match: no Placement.
    expect(placements.filter((p) => p.placement !== null && p.placement <= 7).map((p) => p.seed)).toEqual([
      1, 2, 4, 5, 6, 7, 8,
    ]);
    expect(placements.find((p) => p.seed === 3)).toEqual({ seed: 3, placement: null, byDq: true });
    // The 7 who lost in Round 1 and played share 10th (the empty seat keeps 9th); Seed 14, DQ'd before playing, has none.
    expect(placements.filter((p) => p.placement === 10)).toHaveLength(7);
    expect(placements.find((p) => p.seed === 14)).toEqual({ seed: 14, placement: null, byDq: true });
  });

  it("leaves a vacant Entry Seed for a Participant DQ'd out of a round robin Pool, in both kinds of next Stage", () => {
    // 8 in 2 Pools of 4 (1, 4, 5, 8 and 2, 3, 6, 7), top 2 each. Seeds 4, 5 and 8 are DQ'd from the
    // Tournament, so Pool 1's 2nd place is a DQ'd Participant and nobody takes it.
    for (const next of [robin(1, null), se(null)]) {
      const run = playSegment(newRun(8, [robin(2, 2), next], { dqFromTournament: [4, 5, 8] }), 0);
      const second = resolveSequence(run)[1]!;
      expect(second.entering!.cut).toBe(4);
      expect(second.entering!.vacant).toHaveLength(1);
      expect(second.entering!.order.filter((s) => s !== null)).toHaveLength(3);
      if (second.roundRobin) {
        // Left out of the Pool, which plays with one fewer Participant.
        expect(second.roundRobin.pools[0]).toHaveLength(3);
      } else {
        // A Bye: the vacant Entry Seed plays as a DQ'd Participant.
        expect(second.running!.dqFromTournament).toEqual(second.entering!.vacant);
      }
    }
  });
});

describe("running a sequence", () => {
  it("only knows a later segment once the one before is Completed, unless it's projected", () => {
    const run = newRun(16, [de(8), robin(1, null)]);
    expect(resolveSequence(run).map((s) => s.status)).toEqual(["known", "unknown"]);
    expect(resolveSequence(run, { project: true }).map((s) => s.status)).toEqual(["known", "projected"]);
    expect(resolveSequence(playSegment(run, 0)).map((s) => s.status)).toEqual(["known", "known"]);
  });

  it("gives each segment the engine's own objects, in the segment's Seeds, ready to run", () => {
    const run = playSegment(newRun(16, [robin(4, 2), robin(2, 2), de(null)]), 0);
    const [first, second, third] = resolveSequence(run);
    expect(first!.roundRobin!.pools).toHaveLength(4);
    expect(first!.roundRobin!.qualifiersPerPool).toBe(2);
    expect(second!.roundRobin!.pools).toEqual([
      [1, 4, 5, 8],
      [2, 3, 6, 7],
    ]);
    expect(third!.status).toBe("unknown");
    expect(third!.running).toBeNull();
  });

  it("works through a whole Tournament, Stage by Stage, to its end", () => {
    let run = newRun(16, [robin(4, 2), robin(2, 2), de(null)]);
    for (let i = 0; i < 3; i++) run = playSegment(run, i);
    const all = resolveSequence(run);
    expect(all.map((s) => s.complete)).toEqual([true, true, true]);
    expect(sequencePlacements(run)).toHaveLength(16);
  });

  it("applies Grand Finals Reset only to a last Stage that is elimination", () => {
    // A Bracket that hands over never plays Grand Finals, and a round robin last Stage has none.
    const handsOver = resolveSequence(newRun(16, [de(8), robin(1, null)], { reset: true }));
    expect(handsOver[0]!.running!.reset).toBe(false);
    expect(handsOver[1]!.running).toBeNull();
    const last = playSegment(newRun(16, [se(8), de(null)], { reset: true }), 0);
    expect(resolveSequence(last)[1]!.running!.reset).toBe(true);
    expect(resolveSequence(playSegment(newRun(16, [robin(4, 2), de(null)]), 0))[1]!.running!.reset).toBe(
      false,
    );
  });
});

describe("correcting a result in a Stage that hands over", () => {
  /** A round robin Stage of 8 in 2 Pools sending 2 each into a final Pool of 4, with Stage 1 played. */
  const robinRun = () => playSegment(newRun(8, [robin(2, 2), robin(1, null)]), 0);
  const stageOf = (run: SequenceRun) => resolveSequence(run)[0]!;

  /** The Match of the two Seeds in a round robin Stage. */
  const matchOf = (run: SequenceRun, a: number, b: number) =>
    (stageOf(run).matches as RoundRobinMatchState[]).find(
      (m) => (m.participantA === a && m.participantB === b) || (m.participantA === b && m.participantB === a),
    )!;
  const upsetOf = (m: RoundRobinMatchState) =>
    m.result!.winner === m.participantA
      ? ({ outcome: "played", scoreA: 0, scoreB: m.firstTo } as const)
      : ({ outcome: "played", scoreA: m.firstTo, scoreB: 0 } as const);

  it("changes nothing when only Participants who don't qualify swap places", () => {
    // Pool 1 is 1, 4, 5, 8: Seed 1 wins, Seed 4 second. 5 beating 8 is already so; reverse it.
    const run = robinRun();
    const match = matchOf(run, 5, 8);
    const corrected = correctRoundRobinResult(
      stageOf(run).roundRobin!,
      stageOf(run).matches as RoundRobinMatchState[],
      match.position,
      upsetOf(match),
    );
    if (corrected.status !== "ok") throw new Error(corrected.message);
    const result = correctionAcrossHandOver(run, 0, corrected.matches, { nextSegmentStarted: true });
    expect(result).toMatchObject({ status: "ok", changes: false });
  });

  it("changes nothing for a Score-only correction", () => {
    const run = robinRun();
    const match = matchOf(run, 1, 4);
    const { firstTo } = match;
    const corrected = correctRoundRobinResult(
      stageOf(run).roundRobin!,
      stageOf(run).matches as RoundRobinMatchState[],
      match.position,
      {
        outcome: "played",
        scoreA: firstTo,
        scoreB: firstTo - 1,
      },
    );
    if (corrected.status !== "ok") throw new Error(corrected.message);
    expect(correctionAcrossHandOver(run, 0, corrected.matches, { nextSegmentStarted: true })).toMatchObject({
      status: "ok",
      changes: false,
    });
  });

  it("refuses a correction that changes who qualifies once the next Stage has started, and allows it before", () => {
    const run = robinRun();
    // Pool 1: 4 beating 1 puts 4 first, then 1 and 5... the order of the top 2 changes (an Entry Seed).
    const match = matchOf(run, 1, 4);
    const corrected = correctRoundRobinResult(
      stageOf(run).roundRobin!,
      stageOf(run).matches as RoundRobinMatchState[],
      match.position,
      upsetOf(match),
    );
    if (corrected.status !== "ok") throw new Error(corrected.message);
    const refused = correctionAcrossHandOver(run, 0, corrected.matches, { nextSegmentStarted: true });
    expect(refused).toMatchObject({ status: "rejected", code: "laterStageStarted" });
    const allowed = correctionAcrossHandOver(run, 0, corrected.matches, { nextSegmentStarted: false });
    expect(allowed).toMatchObject({ status: "ok", changes: true });
    if (allowed.status === "ok") {
      expect(allowed.before!.order).not.toEqual(allowed.after!.order);
    }
  });

  it("refuses a correction that changes who qualifies from a Bracket", () => {
    const run = playSegment(newRun(16, [se(8), robin(1, null)]), 0);
    const segment = resolveSequence(run)[0]!;
    const states = segment.matches as MatchState[];
    // Seed 1 v 16 in Round 1: Seed 16 wins instead.
    const final = states.find((m) => m.participantA === 1 && m.participantB === 16)!;
    const corrected = correctResult(segment.running!, states, final.position, {
      outcome: "played",
      scoreA: 0,
      scoreB: final.firstTo,
    });
    if (corrected.status !== "ok") throw new Error(corrected.message);
    expect(correctionAcrossHandOver(run, 0, corrected.matches, { nextSegmentStarted: true })).toMatchObject({
      status: "rejected",
      code: "laterStageStarted",
    });
  });

  it("allows a Score-only correction in a Bracket that hands over", () => {
    const run = playSegment(newRun(16, [se(8), robin(1, null)]), 0);
    const segment = resolveSequence(run)[0]!;
    const states = segment.matches as MatchState[];
    const match = states.find((m) => m.participantA === 1 && m.participantB === 16)!;
    const corrected = correctResult(segment.running!, states, match.position, {
      outcome: "played",
      scoreA: match.firstTo,
      scoreB: 1,
    });
    if (corrected.status !== "ok") throw new Error(corrected.message);
    expect(correctionAcrossHandOver(run, 0, corrected.matches, { nextSegmentStarted: true })).toMatchObject({
      status: "ok",
      changes: false,
    });
  });

  it("counts a correction that reopens the Stage as a change", () => {
    const run = playSegment(newRun(16, [de(8), robin(1, null)]), 0);
    const segment = resolveSequence(run)[0]!;
    const states = segment.matches as MatchState[];
    // The winner of Winners Round 1 changes, so the Matches that follow are cleared.
    const match = states.find((m) => m.participantA === 1 && m.participantB === 16)!;
    const corrected = correctResult(segment.running!, states, match.position, {
      outcome: "played",
      scoreA: 0,
      scoreB: match.firstTo,
    });
    if (corrected.status !== "ok") throw new Error(corrected.message);
    const result = correctionAcrossHandOver(run, 0, corrected.matches, { nextSegmentStarted: false });
    expect(result).toMatchObject({ status: "ok", changes: true });
    if (result.status === "ok") expect(result.after).toBeNull();
  });

  it("only applies to a Stage that hands over", () => {
    const run = playSegment(newRun(16, [se(8), robin(1, null)]), 0);
    expect(() => correctionAcrossHandOver(run, 1, [])).toThrow(/doesn't hand over/);
  });
});

describe("the two shapes that came before are cases of the general rule", () => {
  it("gives a round robin-only Tournament the Placements it always did", () => {
    const run = playThrough(newRun(6, [robin(1, null)]), 0);
    const stage = resolveSequence(run)[0]!;
    expect(sequencePlacements(run)).toEqual(
      roundRobinPlacements(stage.roundRobin!, stage.matches as RoundRobinMatchState[]),
    );
  });

  it("gives a Single or Double Elimination Tournament the Placements it always did", () => {
    for (const stages of [[se(null)], [de(null)], [se(8, 2), se(null)], [de(8, 2), de(null)]]) {
      const run = playThrough(newRun(16, stages), 0);
      const segment = resolveSequence(run)[0]!;
      expect(sequencePlacements(run)).toEqual(
        tournamentPlacements(segment.running!, segment.matches as MatchState[]),
      );
    }
  });

  it("gives round robin Pools into a Bracket the Placements and Projection it always did", () => {
    for (const bracket of [se(null), de(null)]) {
      const draft = newRun(15, [robin(3, 2), bracket], { dqFromTournament: [1] });
      // Draft: projected through the Pools into the Bracket.
      const projectedRun = resolveSequence(draft, { project: true });
      const old = projectRoundRobinBracket(projectedRun[0]!.roundRobin!, [], projectedRun[1]!.running!);
      const now = projectSequence(draft);
      expect(now.winner).toBe(old.bracket.winner);
      expect(now.segments[1]!.bracket).toEqual(old.bracket.matches);
      expect(now.segments[1]!.segment.entering!.order).toEqual(old.seeding.order);

      // Played: the same Placements.
      let run = playSegment(draft, 0);
      run = playSegment(run, 1);
      const [pools, last] = resolveSequence(run);
      expect(sequencePlacements(run)).toEqual(
        roundRobinBracketPlacements(
          pools!.roundRobin!,
          pools!.matches as RoundRobinMatchState[],
          last!.running!,
          last!.matches as MatchState[],
        ),
      );
    }
  });
});

describe("placements across a sequence", () => {
  it("shares Finishes across Pools in a middle round robin Stage, below everyone who qualified", () => {
    // 14 in 3 Pools (5, 5, 4), top 2 (6) into 2 Pools of 3, top 2 (4) into a final Pool of 4.
    const run = playThrough(newRun(14, [robin(3, 2), robin(2, 2), robin(1, null)]), 2);
    const groups = Object.entries(
      sequencePlacements(run).reduce<Record<number, number>>((all, p) => {
        all[p.placement!] = (all[p.placement!] ?? 0) + 1;
        return all;
      }, {}),
    ).map(([placement, size]) => [Number(placement), size]);
    // 1st to 4th alone (the final Pool); the 2 who finished 3rd in the middle Stage share 5th; of the
    // first Stage, the 3 who finished 3rd share 7th, the 3 who finished 4th share 10th, and the 2 5ths share 13th.
    expect(groups).toEqual([
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 1],
      [5, 2],
      [7, 3],
      [10, 3],
      [13, 2],
    ]);
  });

  it("lists only what is known while a Tournament is running", () => {
    const draft = newRun(16, [robin(4, 2), robin(2, 2), de(null)]);
    expect(sequencePlacements(draft)).toEqual([]);
    // Once the first Stage is complete its non-Qualifiers are known: 3rd and 4th of every Pool.
    const first = playSegment(draft, 0);
    expect(sequencePlacements(first).map((p) => p.placement)).toEqual([9, 9, 9, 9, 13, 13, 13, 13]);
    const second = playSegment(first, 1);
    expect(sequencePlacements(second)).toHaveLength(8 + 4);
  });

  it("puts a Bracket's knocked-out Participants below its Qualifiers, shared by the Round they went out in", () => {
    // 32 in Single Elimination Pools to Top 16, then Double Elimination: 16 went out in Round 1.
    const run = playSegment(newRun(32, [se(16, 2), de(null)]), 0);
    const placements = sequencePlacements(run);
    expect(placements).toHaveLength(16);
    expect(new Set(placements.map((p) => p.placement))).toEqual(new Set([17]));
  });

  it("places a Participant DQ'd after playing, before the next Stage started, just below the full Cut", () => {
    // 16 into Single Elimination Round 1 to Top 8, then a Pool of 8. Seed 3 won Round 1 and is then DQ'd
    // from the Tournament before the Pool starts: they don't qualify, their Entry Seed stays empty, and
    // they place 9th (1 + the Cut, which doesn't shrink; 8th stays unused), and the 8 who went out in Round 1 start at 10th.
    const played = playSegment(newRun(16, [se(8), robin(1, null)]), 0);
    const run = { ...played, dqFromTournament: [3] };
    const next = resolveSequence(run)[1]!;
    expect(next.entering!.order).toEqual([1, 2, null, 4, 5, 6, 7, 8]);
    const list = sequencePlacements(run);
    expect(list.find((p) => p.seed === 3)).toEqual({ seed: 3, placement: 9, byDq: true });
    expect(list.filter((p) => p.placement === 10)).toHaveLength(8);
  });

  it("keeps the Entry Seeds once the next Stage has started: a Participant DQ'd after that still enters it", () => {
    const played = playSegment(newRun(16, [se(8), robin(1, null)]), 0);
    // The Pool started when no DQ had been applied; Seed 3 was DQ'd after.
    const run = { ...played, dqFromTournament: [3], dqCountAtStart: [undefined, 0] };
    const next = resolveSequence(run)[1]!;
    expect(next.entering!.order).toEqual(range(8));
    expect(next.entering!.vacant).toEqual([]);
    // They're in the Pool, DQ'd there.
    expect(next.roundRobin!.pools).toEqual([range(8)]);
    expect(next.roundRobin!.dqFromTournament).toEqual([3]);
  });
});

describe("Qualifiers out of a Bracket and Entry Seeds agree", () => {
  it("matches entrySeedsFromBracket on the Winners and Losers sides", () => {
    const run = playSegment(newRun(16, [de(8), robin(1, null)]), 0);
    const first = resolveSequence(run)[0]!;
    const { winners, losers } = bracketQualifierSlots(
      first.running!.layout,
      projectBracket(first.running!, first.matches as MatchState[]).outcomes,
      new Set(),
    );
    expect(resolveSequence(run)[1]!.entering!.order).toEqual(entrySeedsFromBracket(winners, losers).order);
  });
});
