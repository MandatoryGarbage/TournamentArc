import { doubleEliminationLayout } from "./double-elimination";
import type {
  BracketLayout,
  BracketSide,
  LayoutMatch,
  MatchDestination,
  MatchPosition,
  MatchSource,
} from "./layout";
import { bracketSize, standardSeedOrder } from "./seeding";
import { singleEliminationLayout } from "./single-elimination";

export type Format = BracketLayout["format"];

/**
 * Sets First To for a Stage's Top `top` Matches: every Match whose Participants are all sure to
 * finish in the top `top` Placements, even if they lose it and every Match after it. For example,
 * Top 3 in Double Elimination is Winners Finals, Losers Finals and Grand Finals (and its Reset).
 */
export interface FirstToOverride {
  top: number;
  firstTo: number;
}

/** One Stage as an Admin defines it. Stages are given in play order. */
export interface StageDefinition {
  /** How many Participants this Stage sends on. `null` on the last Stage only. */
  cut: number | null;
  /** Number of Pools: a power of two. The last Stage has 1. */
  pools: number;
  /** Default First To for this Stage's Matches. */
  firstTo: number;
  /** Where several overrides cover a Match, the one with the smallest `top` wins. */
  firstToOverrides?: readonly FirstToOverride[];
}

export interface TournamentInput {
  format: Format;
  /**
   * Every Participant's Seed as stored, in any order: unique positive whole numbers, gaps
   * allowed (for example 1, 2, 5, 9). The lowest is the top Seed. The layout refers to
   * Participants by these same Seeds.
   */
  seeds: readonly number[];
  stages: readonly StageDefinition[];
  /**
   * Whether the Tournament carries on after this Bracket (stage sequences spec §2.1): its last
   * Stage then has a Cut like any other, plays to it and hands over, instead of playing to the
   * end of the Bracket. The layout holds only the Matches played up to the Cut: no Grand Finals,
   * and a Match's `winnerTo` (or `loserTo`) is dropped where it would lead past the Cut.
   */
  continues?: boolean;
}

export type StageProblemCode =
  // Blocked
  | "noStages"
  | "tooFewParticipants"
  | "invalidSeeds"
  | "lastStageHasCut"
  | "lastStagePools"
  | "missingCut"
  | "cutTooLarge"
  | "cutNotInBracket"
  | "poolsNotPowerOfTwo"
  | "unevenQualifiers"
  | "poolsIncrease"
  | "poolTooSmall"
  | "invalidFirstTo"
  | "invalidOverride"
  | "overrideOutsideStage"
  | "duplicateOverride"
  // Round robin (see stage-sequence.ts)
  | "roundRobinOnlyPools"
  | "invalidPools"
  | "roundRobinPoolTooSmall"
  | "roundRobinPoolTooLarge"
  | "invalidQualifiersPerPool"
  | "poolNotLargerThanQualifiers"
  | "cutTooSmall"
  | "invalidTieBreakers"
  // Warnings
  | "poolUnderTwiceQualifiers"
  | "roundRobinPoolLong";

/** Something wrong with the Stage definitions, for showing to an Admin. */
export interface StageProblem {
  code: StageProblemCode;
  /** The Stage it's in, from 1. Absent for problems with the Tournament as a whole. */
  stage?: number;
  /** The Pool it's in, from 1. */
  pool?: number;
  message: string;
}

/**
 * `blocked` problems stop the Stages being used. `warnings` are problems the Admin can accept.
 */
export interface StageCheck {
  blocked: StageProblem[];
  warnings: StageProblem[];
}

/** How many Qualifiers leave from the Winners Bracket and the Losers Bracket. Single Elimination has none from the Losers Bracket. */
export interface Qualifiers {
  winners: number;
  losers: number;
}

export interface PoolLayout {
  /** From 1. */
  pool: number;
  /** The Bracket slots this Pool covers: `start` up to (not including) `end`. */
  slots: { start: number; end: number };
  /** How many Participants enter this Pool. */
  participants: number;
  /** How many Qualifiers this Pool sends on, or `null` in the last Stage. */
  qualifiers: Qualifiers | null;
}

export interface StageLayout {
  /** From 1. */
  stage: number;
  /** The Winners Bracket Rounds played in this Stage, in order. */
  winnersRounds: number[];
  /** The Losers Bracket Rounds played in this Stage, in order. Always empty in Single Elimination. */
  losersRounds: number[];
  /** Whether Grand Finals (and its Reset) are in this Stage: the last Stage of a Double Elimination Tournament. */
  grandFinals: boolean;
  /** The Cut split by side, or `null` for the last Stage. */
  qualifiers: Qualifiers | null;
  pools: PoolLayout[];
}

/** A Match of the Bracket, with the Stage and Pool it's played in and its First To. */
export interface TournamentMatch extends LayoutMatch {
  stage: number;
  pool: number;
  firstTo: number;
}

export interface TournamentLayout {
  /** The Bracket layout. A Double Elimination layout is built with each Stage's Pool count. */
  bracket: BracketLayout;
  stages: StageLayout[];
  /** Every Match in `bracket.matches`, in the same order. */
  matches: TournamentMatch[];
  /** Double Elimination only: where Grand Finals Reset sits, if it's played. */
  grandFinalsReset: TournamentMatch | null;
}

export type TournamentLayoutResult =
  | { status: "ok"; layout: TournamentLayout; warnings: StageProblem[] }
  | { status: "blocked"; blocked: StageProblem[]; warnings: StageProblem[] };

/** Where a Cut falls in the Bracket. */
interface CutPoint extends Qualifiers {
  /** The last Winners Bracket Round played before the Cut. */
  winnersRound: number;
  /** The last Losers Bracket Round played before the Cut (0 for none). */
  losersRound: number;
}

/** A Stage whose Cut and Pools are known to be valid, ready to lay out. */
interface PlannedStage {
  definition: StageDefinition;
  /** Where this Stage ends, or `null` for the last Stage. */
  cut: CutPoint | null;
  winnersRounds: number[];
  losersRounds: number[];
  grandFinals: boolean;
  /** How many Participants enter each Pool. */
  participants: number[];
}

const isPowerOfTwo = (n: number) => Number.isInteger(n) && n >= 1 && Number.isInteger(Math.log2(n));
const isPositiveInteger = (n: number) => Number.isInteger(n) && n >= 1;
const range = (from: number, to: number) =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

/**
 * Where the Bracket passes through `cut` Participants, or `null` if it never does.
 *
 * Single Elimination: after Winners Bracket Round r, `size / 2^r` remain.
 * Double Elimination, with W = `size / 2^r` still in the Winners Bracket after Round r:
 * - W + W once Losers Bracket Round `2(r - 1)` has taken in Round r's losers.
 * - W + 2W just before that, once Losers Bracket Round `2r - 3` is done (only from Round 2 on,
 *   since Round 1's losers have nobody waiting for them).
 */
export function cutPoint(format: Format, size: number, cut: number): CutPoint | null {
  if (!isPositiveInteger(cut)) return null;
  const point = (winners: number, losers: number, losersRound: (r: number) => number, minRound: number) => {
    if (!isPowerOfTwo(winners)) return null;
    const winnersRound = Math.log2(size / winners);
    if (!Number.isInteger(winnersRound) || winnersRound < minRound) return null;
    return { winners, losers, winnersRound, losersRound: losersRound(winnersRound) };
  };
  if (format === "singleElimination") return cut >= 2 ? point(cut, 0, () => 0, 1) : null;
  if (cut % 2 === 0) {
    const even = point(cut / 2, cut / 2, (r) => 2 * (r - 1), 1);
    if (even) return even;
  }
  return cut % 3 === 0 ? point(cut / 3, (2 * cut) / 3, (r) => 2 * r - 3, 2) : null;
}

/**
 * Checks Stage definitions against the Format and number of Participants (spec §4.1 rules 1–6).
 * Problems come back as data, never as exceptions.
 */
export function checkStages(input: TournamentInput): StageCheck {
  return plan(input).check;
}

/**
 * Lays out the whole Tournament: the Bracket, which Rounds and Bracket slots belong to each
 * Stage and Pool, each Pool's Qualifiers, and every Match's First To.
 *
 * Seeds are ranked lowest first and placed as in `singleEliminationLayout`. Gaps between them
 * don't matter: Seeds 1, 2, 5, 9 lay out exactly like 1, 2, 3, 4. Every Seed in the layout
 * (`bracket.slots` and each `seed` source) is the stored Seed, not its rank.
 *
 * A Double Elimination Bracket is laid out with the Pool count of the Stage holding each
 * Winners Bracket Round, so every Losers Bracket drop stays inside its Pool until the Cut (rule 5).
 * When the Stages are blocked, the problems come back instead of a layout.
 */
export function tournamentLayout(input: TournamentInput): TournamentLayoutResult {
  const { check, stages } = plan(input);
  if (check.blocked.length > 0 || !stages) {
    return { status: "blocked", blocked: check.blocked, warnings: check.warnings };
  }
  return { status: "ok", layout: build(input, stages), warnings: check.warnings };
}

function plan(input: TournamentInput): { check: StageCheck; stages: PlannedStage[] | null } {
  const { format, seeds, stages } = input;
  const n = seeds.length;
  const blocked: StageProblem[] = [];
  const warnings: StageProblem[] = [];
  const check = { blocked, warnings };

  if (n < 2) {
    blocked.push({
      code: "tooFewParticipants",
      message: `A Tournament needs at least 2 Participants, and has ${n}.`,
    });
  }
  const badSeed = seeds.find((s) => !isPositiveInteger(s));
  if (badSeed !== undefined) {
    blocked.push({
      code: "invalidSeeds",
      message: `Every Seed has to be a whole number of at least 1, not ${badSeed}.`,
    });
  } else if (new Set(seeds).size !== n) {
    const repeated = seeds.find((s, i) => seeds.indexOf(s) !== i);
    blocked.push({
      code: "invalidSeeds",
      message: `Seed ${repeated} is given to more than one Participant.`,
    });
  }
  if (stages.length === 0) {
    blocked.push({ code: "noStages", message: "A Tournament needs at least one Stage." });
  }
  if (blocked.length > 0) return { check, stages: null };

  const size = bracketSize(n);
  const rounds = Math.log2(size);
  const planned: PlannedStage[] = [];
  let entering = n;
  let previous: CutPoint = { winners: n, losers: 0, winnersRound: 0, losersRound: 0 };
  let previousPools: number | null = null;
  let valid = true;
  // Whether every Cut so far is usable, so this Stage's Rounds and entering Participants are known.
  let cutsOk = true;

  stages.forEach((definition, i) => {
    const number = i + 1;
    const last = i === stages.length - 1 && input.continues !== true;
    const problem = (code: StageProblemCode, message: string) =>
      blocked.push({ code, stage: number, message });

    // Rules 1–3: the Cut.
    let cut: CutPoint | null = null;
    let cutOk = true;
    if (last) {
      if (definition.cut !== null) {
        problem("lastStageHasCut", "The last Stage plays to the end of the Bracket, so it has no Cut.");
        cutOk = false;
      }
    } else if (definition.cut === null) {
      problem("missingCut", "Every Stage before the last needs a Cut.");
      cutOk = false;
    } else if (definition.cut >= entering) {
      problem(
        "cutTooLarge",
        `The Cut (${definition.cut}) has to be smaller than the ${entering} Participants entering this Stage.`,
      );
      cutOk = false;
    } else {
      cut = cutPoint(format, size, definition.cut);
      if (!cut) {
        problem(
          "cutNotInBracket",
          format === "singleElimination"
            ? `A Single Elimination Cut has to be a power of two of at least 2, such as 8, 16 or 32; ${definition.cut} isn't.`
            : `A Double Elimination Cut has to be W + L, where W is a power of two and L is W or 2W ` +
                `(such as 16 + 16 = 32 or 16 + 32 = 48); ${definition.cut} isn't.`,
        );
        cutOk = false;
      }
    }

    // Rules 1 and 4: the Pools.
    const pools = definition.pools;
    let poolsOk = true;
    if (last && pools !== 1) {
      problem("lastStagePools", `The last Stage has exactly 1 Pool, not ${pools}.`);
      poolsOk = false;
    } else if (!isPowerOfTwo(pools)) {
      problem(
        "poolsNotPowerOfTwo",
        `The number of Pools has to be a power of two, such as 1, 2, 4 or 8; ${pools} isn't.`,
      );
      poolsOk = false;
    } else if (cut && (cut.winners % pools !== 0 || cut.losers % pools !== 0)) {
      problem(
        "unevenQualifiers",
        format === "singleElimination"
          ? `${cut.winners} Qualifiers can't be split evenly across ${pools} Pools.`
          : `${cut.winners} Qualifiers from the Winners Bracket and ${cut.losers} from the Losers Bracket ` +
              `can't be split evenly across ${pools} Pools.`,
      );
      poolsOk = false;
    } else if (previousPools !== null && pools > previousPools) {
      // Losers Bracket drops in the earlier Stage were kept inside its Pools, and the Double
      // Elimination layout only splits Pools further as the Bracket goes on.
      problem(
        "poolsIncrease",
        `A Stage can't have more Pools than the Stage before it (${pools} after ${previousPools}).`,
      );
      poolsOk = false;
    }

    const winnersRound = cut ? cut.winnersRound : rounds;
    const losersRound = cut ? cut.losersRound : format === "doubleElimination" ? 2 * (rounds - 1) : 0;
    const winnersRounds = cutOk ? range(previous.winnersRound + 1, winnersRound) : [];
    const losersRounds = cutOk ? range(previous.losersRound + 1, losersRound) : [];
    const grandFinals = last && format === "doubleElimination";

    // First To.
    if (!isPositiveInteger(definition.firstTo)) {
      problem(
        "invalidFirstTo",
        `First To has to be a whole number of at least 1, not ${definition.firstTo}.`,
      );
    }
    const seen = new Set<number>();
    // The best Placement this Stage's Matches can guarantee: that of its last Matches.
    const stageTop = Math.min(
      ...winnersRounds.map((r) => worstPlacement(format, size, { side: "winners", round: r, position: 1 })),
      ...losersRounds.map((r) => worstPlacement(format, size, { side: "losers", round: r, position: 1 })),
      grandFinals ? 2 : Infinity,
    );
    for (const override of definition.firstToOverrides ?? []) {
      if (!isPositiveInteger(override.top)) {
        problem("invalidOverride", `A First To override needs a Top of at least 1, not ${override.top}.`);
        continue;
      }
      const name = `Top ${override.top}`;
      if (!isPositiveInteger(override.firstTo)) {
        problem(
          "invalidFirstTo",
          `First To for ${name} has to be a whole number of at least 1, not ${override.firstTo}.`,
        );
      }
      if (seen.has(override.top))
        problem("duplicateOverride", `${name} has more than one First To override.`);
      seen.add(override.top);
      if (cutsOk && cutOk && override.top < stageTop) {
        problem(
          "overrideOutsideStage",
          `No Match in this Stage is ${name}: its last Matches are Top ${stageTop}.`,
        );
      }
    }

    // Rule 6: each Pool needs more Participants than Qualifiers.
    const participants =
      cutsOk && cutOk && poolsOk ? poolParticipants(i === 0, n, size, entering, pools) : [];
    if (cut) {
      const qualifiers = (cut.winners + cut.losers) / pools;
      participants.forEach((count, p) => {
        const where = pools === 1 ? "This Stage" : `Pool ${p + 1}`;
        if (count <= qualifiers) {
          blocked.push({
            code: "poolTooSmall",
            stage: number,
            pool: p + 1,
            message: `${where} has ${count} Participants for ${qualifiers} Qualifiers, so nobody would be cut.`,
          });
        } else if (count < 2 * qualifiers) {
          warnings.push({
            code: "poolUnderTwiceQualifiers",
            stage: number,
            pool: p + 1,
            message: `${where} has ${count} Participants for ${qualifiers} Qualifiers, fewer than twice as many.`,
          });
        }
      });
    }

    if (!cutOk || !poolsOk) valid = false;
    if (!cutOk) cutsOk = false;
    planned.push({ definition, cut, winnersRounds, losersRounds, grandFinals, participants });
    if (cut) previous = cut;
    // Even a Cut the Bracket doesn't pass through still has to be smaller than the one before it.
    const statedCut = definition.cut;
    if (!last && statedCut !== null && isPositiveInteger(statedCut) && statedCut < entering) {
      entering = statedCut;
    }
    if (poolsOk) previousPools = pools;
  });

  return { check, stages: valid ? planned : null };
}

/**
 * How many Participants enter each Pool. In the first Stage that's the Pool's Bracket slots
 * without a Bye. Later Stages are entered by the previous Cut, spread evenly over the Bracket.
 */
function poolParticipants(
  first: boolean,
  n: number,
  size: number,
  entering: number,
  pools: number,
): number[] {
  if (!first) return Array.from({ length: pools }, () => entering / pools);
  const width = size / pools;
  const counts = Array.from({ length: pools }, () => 0);
  standardSeedOrder(size).forEach((seed, slot) => {
    if (seed <= n) counts[Math.floor(slot / width)]!++;
  });
  return counts;
}

function build(input: TournamentInput, planned: PlannedStage[]): TournamentLayout {
  const { format } = input;
  const n = input.seeds.length;
  const size = bracketSize(n);

  // Which Stage holds each Round, by side.
  const stageOf = (side: BracketSide, round: number): number => {
    if (side === "grandFinals") return planned.length - 1;
    const i = planned.findIndex((s) =>
      (side === "winners" ? s.winnersRounds : s.losersRounds).includes(round),
    );
    if (i < 0) throw new Error(`No Stage holds ${side} Round ${round}`);
    return i;
  };

  const continues = input.continues === true;
  // Rounds past the last Stage's Cut aren't played here: they take the last Stage's Pool count.
  const poolsAt = (round: number): number => {
    const i = planned.findIndex((s) => s.winnersRounds.includes(round));
    return planned[i < 0 ? planned.length - 1 : i]!.definition.pools;
  };

  const ranked: BracketLayout =
    format === "singleElimination"
      ? singleEliminationLayout(n)
      : doubleEliminationLayout(
          n,
          range(1, Math.log2(size)).map((round) => poolsAt(round)),
        );
  const stored = withStoredSeeds(
    ranked,
    [...input.seeds].sort((a, b) => a - b),
  );
  const bracket = continues ? cutAtLastStage(stored, planned) : stored;

  const stages = planned.map((s, i): StageLayout => {
    const pools = s.definition.pools;
    const qualifiers = s.cut ? { winners: s.cut.winners, losers: s.cut.losers } : null;
    return {
      stage: i + 1,
      winnersRounds: s.winnersRounds,
      losersRounds: s.losersRounds,
      grandFinals: s.grandFinals,
      qualifiers,
      pools: s.participants.map((count, p) => ({
        pool: p + 1,
        slots: { start: (p * size) / pools, end: ((p + 1) * size) / pools },
        participants: count,
        qualifiers: qualifiers && { winners: qualifiers.winners / pools, losers: qualifiers.losers / pools },
      })),
    };
  });

  const annotate = (match: LayoutMatch): TournamentMatch => {
    const i = stageOf(match.position.side, match.position.round);
    const { definition } = planned[i]!;
    return {
      ...match,
      stage: i + 1,
      pool: Math.floor(firstSlot(match.position) / (size / definition.pools)) + 1,
      firstTo: firstToAt(definition, worstPlacement(format, size, match.position)),
    };
  };

  return {
    bracket,
    stages,
    matches: bracket.matches.map(annotate),
    grandFinalsReset:
      bracket.format === "doubleElimination" && !continues ? annotate(bracket.grandFinalsReset) : null,
  };
}

/**
 * The Bracket with only the Matches played up to the last Stage's Cut. A destination that would
 * lead past the Cut is dropped: a winner goes on to the next Stage of the Tournament, and a
 * Winners Bracket loser waiting to drop is simply still in (the Qualifier).
 */
function cutAtLastStage<L extends BracketLayout>(layout: L, planned: readonly PlannedStage[]): L {
  const lastWinners = Math.max(0, ...planned.flatMap((s) => s.winnersRounds));
  const lastLosers = Math.max(0, ...planned.flatMap((s) => s.losersRounds));
  const played = ({ side, round }: MatchPosition) =>
    side === "winners" ? round <= lastWinners : side === "losers" && round <= lastLosers;
  const kept = layout.matches.filter((m) => played(m.position));
  const exists = new Set(kept.map((m) => positionKey(m.position)));
  const reachable = (d: MatchDestination | undefined) =>
    d && exists.has(positionKey(d.match)) ? d : undefined;
  return {
    ...layout,
    matches: kept.map((m): LayoutMatch => {
      const { loserTo, ...rest } = m;
      const drop = reachable(loserTo);
      return {
        ...rest,
        winnerTo: reachable(m.winnerTo ?? undefined) ?? null,
        ...(drop ? { loserTo: drop } : {}),
      };
    }),
  };
}

const positionKey = (p: MatchPosition) => `${p.side}:${p.round}:${p.position}`;

/** Swaps each Seed rank (1 = top) in a layout for the stored Seed at that rank. */
function withStoredSeeds<L extends BracketLayout>(layout: L, sorted: readonly number[]): L {
  const stored = (rank: number) => sorted[rank - 1]!;
  const source = (s: MatchSource): MatchSource =>
    s.kind === "seed" ? { kind: "seed", seed: stored(s.seed) } : s;
  return {
    ...layout,
    slots: layout.slots.map((rank) => (rank === null ? null : stored(rank))),
    matches: layout.matches.map((m) => ({
      ...m,
      participantA: source(m.participantA),
      participantB: source(m.participantB),
    })),
  };
}

/** The first Bracket slot a Match covers (see `MatchPosition`). Grand Finals covers them all. */
function firstSlot({ side, round, position }: MatchPosition): number {
  if (side === "grandFinals") return 0;
  const width = side === "winners" ? 2 ** round : 2 ** (Math.ceil(round / 2) + 1);
  return (position - 1) * width;
}

/** The override with the smallest Top that covers a Match with this worst Placement, or the Stage default. */
function firstToAt(definition: StageDefinition, placement: number): number {
  let best: FirstToOverride | null = null;
  for (const o of definition.firstToOverrides ?? []) {
    if (o.top >= placement && (!best || o.top < best.top)) best = o;
  }
  return best ? best.firstTo : definition.firstTo;
}

/**
 * The worst Placement a Participant in this Match can finish with: the Placement they get if
 * they lose it and, in Double Elimination, then lose in the Losers Bracket too. A Match is in
 * the Top N when this is at most N.
 *
 * Everyone knocked out in one Round shares the Placement 1 + the number who finish above them
 * (spec §4.6). Only the first Round knocked out can be short of Participants because of Byes, so
 * the numbers follow from the Bracket size alone.
 */
export function worstPlacement(format: Format, size: number, { side, round }: MatchPosition): number {
  const rounds = Math.log2(size);
  if (format === "singleElimination") return 1 + size / 2 ** round;
  if (side === "grandFinals") return 2;
  // A Winners Bracket loser drops into Losers Bracket Round 2(r − 1), or Round 1 from Round 1.
  // From the Winners Bracket final of a 2-Participant Bracket, they drop straight into Grand Finals.
  const losersRound = side === "losers" ? round : Math.max(1, 2 * (round - 1));
  const losersRounds = 2 * (rounds - 1);
  if (losersRound > losersRounds) return 2;
  // Grand Finals' 2, plus 1 for each Participant knocked out in a later Losers Bracket Round.
  let placement = 3;
  for (let j = losersRound + 1; j <= losersRounds; j++) placement += size / 2 ** (Math.ceil(j / 2) + 1);
  return placement;
}
