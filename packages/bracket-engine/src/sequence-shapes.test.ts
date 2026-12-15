import { describe, expect, it } from "vitest";
import type { ParticipantPlacement } from "./placements";
import { resolveSequence } from "./sequence-run";
import { sequencePlacements } from "./sequence-placements";
import { projectSequence } from "./sequence-projection";
import { de, layoutOf, newRun, playThrough, robin, se } from "./sequence-test-utils";
import type { SequenceStageDefinition } from "./stage-sequence";

/** Placements as a map from Placement to the Seeds that share it. */
function byPlacement(list: readonly ParticipantPlacement[]): Record<number, number[]> {
  const groups: Record<number, number[]> = {};
  for (const p of list) (groups[p.placement!] ??= []).push(p.seed);
  for (const seeds of Object.values(groups)) seeds.sort((a, b) => a - b);
  return groups;
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const alone = (from: number, to: number) => Object.fromEntries(range(from, to).map((n) => [n, [n]]));

interface Shape {
  name: string;
  participants: number;
  stages: SequenceStageDefinition[];
  /** Each hand-over's Entry Seeds, in the Seeds of the Stage being left, when the higher Seed wins every Match. */
  entering: number[][];
  /** Placement → Seeds, when the higher Seed wins every Match. */
  placements: Record<number, number[]>;
}

/**
 * The shapes the acceptance criteria name. With the higher Seed (in each Stage) winning every
 * Match, each is worked out by hand in the comments.
 */
const shapes: Shape[] = [
  {
    // 12 in 3 Pools of 4: Pool 1 is Seeds 1, 6, 7, 12, Pool 2 is 2, 5, 8, 11, Pool 3 is 3, 4, 9, 10.
    // The top 2 of each go on, by Finish and then Seed: 1, 2, 3 (1st) then 4, 5, 6 (2nd). In the one
    // Pool of 6 the higher Entry Seed wins, so they finish in that order. 3rd and 4th place of the
    // Pools share a Finish across Pools: 7, 8, 9 (3rd of 3) and 10, 11, 12 (4th of 3).
    name: "round robin → round robin (3 Pools, top 2, into 1 Pool of 6)",
    participants: 12,
    stages: [robin(3, 2), robin(1, null)],
    entering: [[1, 2, 3, 4, 5, 6]],
    placements: { ...alone(1, 6), 7: [7, 8, 9], 10: [10, 11, 12] },
  },
  {
    // 16 in 4 Pools of 4, top 2 (8) into 2 Pools of 4 (Entry Seeds snaked: 1, 4, 5, 8 and 2, 3, 6, 7),
    // top 2 (4) into Double Elimination of 4. A Pool's 1st and 2nd are spread into different Pools:
    // the 2nd Finishes are Seeds 5 to 8, who go to Entry Seeds 6, 5, 8, 7. The second hand-over is the
    // same rule into a Bracket: 1st Finishes 1, 2; 2nd Finishes 3 and 4 swap so Pool 1's two are in
    // opposite halves.
    name: "round robin → round robin → Double Elimination",
    participants: 16,
    stages: [robin(4, 2), robin(2, 2), de(null)],
    entering: [
      [1, 2, 3, 4, 6, 5, 8, 7],
      [1, 2, 4, 3],
    ],
    placements: {
      1: [1],
      2: [2],
      3: [4],
      4: [3],
      5: [5, 6],
      7: [7, 8],
      9: [9, 10, 11, 12],
      13: [13, 14, 15, 16],
    },
  },
  {
    // 32 in 4 Pools of Single Elimination, Rounds 1 and 2, down to Top 8 = 4 Pools × 2; the 8 play
    // one round robin Pool. Round 2 losers (8) share 9, Round 1 losers (16) share 17.
    name: "Single Elimination Pools → round robin final (Top 8 = 4 Pools × 2)",
    participants: 32,
    stages: [se(8, 4), robin(1, null)],
    entering: [range(1, 8)],
    placements: { ...alone(1, 8), 9: range(9, 16), 17: range(17, 32) },
  },
  {
    // 16 in Double Elimination down to Top 8 = 4 + 4: Seeds 1 to 4 from the Winners Bracket, 5 to 8
    // from the Losers Bracket. The 8 play one round robin Pool. Losers Bracket Round 2 knocks out 4
    // (9th), Round 1 knocks out 4 (13th).
    name: "Double Elimination to Top 8 (4 + 4) → round robin final",
    participants: 16,
    stages: [de(8), robin(1, null)],
    entering: [range(1, 8)],
    placements: { ...alone(1, 8), 9: range(9, 12), 13: range(13, 16) },
  },
  {
    // 16 in 4 Pools of 4, top 2 (8) into Double Elimination of 8 down to Top 4 = 2 + 2, which play
    // one round robin Pool. The Double Elimination Stage knocks out 2 in Losers Round 2 (5th) and 2 in
    // Losers Round 1 (7th).
    name: "round robin → Double Elimination → round robin",
    participants: 16,
    stages: [robin(4, 2), de(4), robin(1, null)],
    entering: [
      [1, 2, 3, 4, 6, 5, 8, 7],
      [1, 2, 3, 4],
    ],
    placements: {
      ...alone(1, 4),
      5: [5, 6],
      7: [7, 8],
      9: [9, 10, 11, 12],
      13: [13, 14, 15, 16],
    },
  },
  {
    // 32 in 2 Pools of Single Elimination Round 1, to Top 16, which play Double Elimination as a new
    // Bracket (everyone starts in its Winners Bracket). Round 1 losers (16) share 17th.
    name: "Single Elimination Pools to Top 16 → Double Elimination",
    participants: 32,
    stages: [se(16, 2), de(null)],
    entering: [range(1, 16)],
    placements: {
      ...alone(1, 4),
      5: [5, 6],
      7: [7, 8],
      9: range(9, 12),
      13: range(13, 16),
      17: range(17, 32),
    },
  },
  {
    // 16 in Double Elimination down to Top 8 (4 + 4), which play Single Elimination as a new Bracket.
    name: "Double Elimination to Top 8 → Single Elimination",
    participants: 16,
    stages: [de(8), se(null)],
    entering: [range(1, 8)],
    placements: {
      1: [1],
      2: [2],
      3: [3, 4],
      5: range(5, 8),
      9: range(9, 12),
      13: range(13, 16),
    },
  },
];

describe.each(shapes)("$name", (shape) => {
  const draft = () => newRun(shape.participants, shape.stages);

  it("is laid out segment by segment, each from its own entering Participants", () => {
    const layout = layoutOf(shape.participants, shape.stages);
    const cuts = [shape.participants, ...shape.entering.map((order) => order.length)];
    expect(layout.segments.map((s) => s.seeds.length)).toEqual(cuts.slice(0, layout.segments.length));
  });

  it("gives the Qualifiers the Entry Seeds the rules work out at every hand-over", () => {
    let run = draft();
    shape.entering.forEach((order, handOver) => {
      run = playThrough(run, handOver);
      expect(resolveSequence(run)[handOver + 1]!.entering!.order).toEqual(order);
    });
  });

  it("gives Placements from the last Stage back, 1 + the number who finished above", () => {
    let run = draft();
    for (let i = 0; i < run.layout.segments.length; i++) run = playThrough(run, i);
    const list = sequencePlacements(run);
    expect(byPlacement(list)).toEqual(shape.placements);
    expect(list).toHaveLength(shape.participants);
    // The rule itself: a Placement is 1 + the number of Participants with a better one.
    for (const p of list)
      expect(p.placement).toBe(1 + list.filter((o) => o.placement! < p.placement!).length);
  });

  it("projects from Draft to a projected winner", () => {
    const projection = projectSequence(draft());
    expect(projection.winner).toBe(1);
    expect(projection.winnerProjected).toBe(true);
    expect(projection.segments.map((s) => s.segment.status)).toEqual([
      "known",
      ...shape.entering.map(() => "projected"),
    ]);
    // Everything follows from the higher Seed winning, so the projected Entry Seeds are the played ones.
    shape.entering.forEach((order, i) => {
      expect(projection.segments[i + 1]!.segment.entering!.order).toEqual(order);
    });
    // The Stages that follow are projected too: the last is a round robin Pool or a Bracket's Matches.
    const last = projection.segments[projection.segments.length - 1]!;
    if (last.roundRobin) {
      expect(last.roundRobin.standings).toHaveLength(1);
      expect(last.roundRobin.standings[0]![0]!.seed).toBe(1);
    } else {
      expect(last.bracket!.length).toBeGreaterThan(0);
      expect(last.bracket!.some((m) => m.winner === 1)).toBe(true);
    }
  });

  it("projects on from the Stages already played, and ends known once the last is", () => {
    let run = draft();
    const segments = run.layout.segments.length;
    for (let i = 0; i < segments - 1; i++) {
      run = playThrough(run, i);
      const projection = projectSequence(run);
      expect(projection.segments[i]!.segment.status).toBe("known");
      expect(projection.segments[i + 1]!.segment.status).toBe("known");
      expect(projection.winnerProjected).toBe(true);
      expect(projection.winner).toBe(1);
    }
    run = playThrough(run, segments - 1);
    const finished = projectSequence(run);
    expect(finished.winnerProjected).toBe(false);
    expect(finished.winner).toBe(1);
    expect(finished.segments.every((s) => s.segment.status === "known")).toBe(true);
  });
});
