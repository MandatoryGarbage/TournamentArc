/**
 * The Projected Bracket through every Stage of a sequence (spec stage-sequences §7): the higher Seed
 * wins every Match still to be decided, with Seed meaning the Seed in that Stage (the Tournament
 * Seed before any hand-over, the Entry Seed after one). Projected Qualifiers at a hand-over get
 * projected Entry Seeds, and the projection carries on through every later Stage. From Draft (no
 * Matches yet) it runs to a projected Tournament winner. Pure and framework-free.
 */
import type { ProjectedMatch } from "./projection";
import { projectBracket, projectRemaining } from "./projection";
import type { MatchState } from "./progression";
import {
  projectRoundRobin,
  type ProjectedRoundRobinMatch,
  type RoundRobinMatchState,
  type RoundRobinProjection,
} from "./round-robin-play";
import { resolveSequence, type ResolvedSegment, type SequenceRun } from "./sequence-run";

/** One segment's projection. Participants are stored Tournament Seeds; positions are the segment's own. */
export interface SegmentProjection {
  /**
   * The segment with its Participants: `status` says whether they're known or projected, `entering`
   * the (projected) Entry Seeds they enter with, and `toLocal` the Seed the engine uses for each of
   * them in this segment (what the Stage's pages show next to the Entry Name).
   */
  segment: ResolvedSegment;
  /** Round robin only: the Matches still to be decided and each Pool's projected Standings. */
  roundRobin: RoundRobinProjection | null;
  /**
   * Bracket only: the Matches without a result yet, in layout order. Matches against a vacant Entry
   * Seed are Byes and aren't listed. Grand Finals Reset is included when the Bracket is the last
   * Stage (see `projectRemaining`).
   */
  bracket: ProjectedMatch[] | null;
}

export interface SequenceProjection {
  segments: SegmentProjection[];
  /** The Tournament winner (stored Seed): the last Stage's projected winner, or its 1st Finish. */
  winner: number;
  /** Whether `winner` is projected rather than known: any Stage before the end isn't Completed, or the last isn't. */
  winnerProjected: boolean;
}

/**
 * Projects the whole sequence from its current state. Every Stage that is Completed keeps its real
 * results and hands over its real Qualifiers; the first that isn't gets the higher Seed winning every
 * Match still to be decided (round robin Matches add no Games, so the order is Matches won, then the
 * Tie-breakers), and its projected Qualifiers enter the next Stage, whose own stored Matches (there
 * shouldn't be any) aren't used.
 */
export function projectSequence(run: SequenceRun): SequenceProjection {
  const resolved = resolveSequence(run, { project: true });
  const segments = resolved.map((segment, i): SegmentProjection => {
    const last = i === resolved.length - 1;
    const seed = (local: number) => segment.toSeed.get(local)!;
    if (segment.roundRobin) {
      const projection = projectRoundRobin(
        segment.roundRobin,
        segment.matches as readonly RoundRobinMatchState[],
      );
      return {
        segment,
        bracket: null,
        roundRobin: {
          matches: projection.matches.map((m): ProjectedRoundRobinMatch => ({
            ...m,
            participantA: seed(m.participantA),
            participantB: seed(m.participantB),
            winner: seed(m.winner),
          })),
          standings: projection.standings.map((rows) =>
            rows.map((row) => ({ ...row, seed: seed(row.seed) })),
          ),
        },
      };
    }
    const running = segment.running!;
    const states = segment.matches as readonly MatchState[];
    const projected = last
      ? projectRemaining(running, states).matches
      : projectBracket(running, states).matches;
    return {
      segment,
      roundRobin: null,
      // Matches against a vacant Entry Seed are Byes, not Matches.
      bracket: projected
        .filter((m) => segment.toSeed.has(m.participantA) && segment.toSeed.has(m.participantB))
        .map((m) => ({
          ...m,
          participantA: seed(m.participantA),
          participantB: seed(m.participantB),
          winner: seed(m.winner),
        })),
    };
  });

  const end = resolved[resolved.length - 1]!;
  const everythingKnown = resolved.every((s) => s.status === "known");
  if (end.roundRobin) {
    const standings = segments[segments.length - 1]!.roundRobin!.standings;
    return {
      segments,
      winner: standings[0]![0]!.seed,
      winnerProjected: !everythingKnown || !end.complete,
    };
  }
  const final = projectRemaining(end.running!, end.matches as readonly MatchState[]);
  return {
    segments,
    winner: end.toSeed.get(final.winner)!,
    winnerProjected: !everythingKnown || final.winnerProjected,
  };
}
