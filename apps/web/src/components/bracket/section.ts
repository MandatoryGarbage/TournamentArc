import {
  namedRound,
  roundName,
  type BracketSide,
  type RoundNaming,
  type MatchDestination,
  type MatchPosition,
  type MatchSource,
  type MatchState,
  type TournamentLayout,
  type TournamentMatch,
} from "@tournamentarc/bracket-engine";
import type { BracketSection } from "./types";

// Pure helpers that work out what a section of the Bracket holds: its Matches, its Qualifier slots
// and the Grand Finals Reset slot. No React here, so they're unit-tested on their own.

/** A Match's identity within the Tournament, as a string for lookups. */
export const positionKey = (p: MatchPosition): string => `${p.side}:${p.round}:${p.position}`;

/** Match states by `positionKey`. */
export type MatchStates = ReadonlyMap<string, MatchState>;

export const matchStates = (matches: readonly MatchState[]): MatchStates =>
  new Map(matches.map((m) => [positionKey(m.position), m]));

const sideNames: Record<Exclude<BracketSide, "grandFinals">, string> = {
  winners: "Winners Bracket",
  losers: "Losers Bracket",
};

/** "Winners Bracket", "Losers Bracket" or "Grand Finals" (for both Grand Finals Matches). */
export const sideName = (side: BracketSide): string =>
  side === "grandFinals" ? "Grand Finals" : sideNames[side];

/** How a Bracket names its Rounds: its Format and size, the Tournament's "Name Rounds from" and any custom Round names. */
export const bracketNaming = (
  layout: TournamentLayout,
  nameRoundsFrom: number,
  custom: Readonly<Record<string, string>> = {},
): RoundNaming => ({
  format: layout.bracket.format,
  size: layout.bracket.size,
  nameRoundsFrom,
  custom,
});

/**
 * A Match's full name: "Winners Semis Match 2" in a named Round, "Winners Bracket Round 2 Match 3" in
 * a numbered one, or "Grand Finals" / "Grand Finals Reset".
 */
export function matchName(naming: RoundNaming, p: MatchPosition): string {
  if (p.side === "grandFinals") return roundName(naming, p);
  const named = namedRound(naming, p);
  return named ? `${named} Match ${p.position}` : `${sideNames[p.side]} Round ${p.round} Match ${p.position}`;
}

/**
 * The Matches drawn for a section, in layout order (Winners Bracket, then Losers Bracket, then
 * Grand Finals, each by Round and position). Matches against a Bye are never in the layout, so they
 * never appear. Grand Finals Reset isn't included: see `grandFinalsResetSlot`.
 *
 * A Pool section holds only that Stage's and Pool's Matches. Throws a RangeError for a Stage or Pool
 * the layout doesn't have.
 */
export function sectionMatches(layout: TournamentLayout, section: BracketSection): TournamentMatch[] {
  if (section.kind === "bracket") return [...layout.matches];
  checkSection(layout, section);
  return layout.matches.filter((m) => m.stage === section.stage && m.pool === section.pool);
}

function checkSection(layout: TournamentLayout, { stage, pool }: { stage: number; pool: number }): void {
  const stageLayout = layout.stages[stage - 1];
  if (!stageLayout)
    throw new RangeError(`There's no Stage ${stage}: the layout has ${layout.stages.length}.`);
  if (!stageLayout.pools.some((p) => p.pool === pool)) {
    throw new RangeError(`Stage ${stage} has no Pool ${pool}: it has ${stageLayout.pools.length}.`);
  }
}

/** One Qualifier slot at the end of a Pool section: one Participant this Pool sends on. */
export interface QualifierSlot {
  /** The Stage the Qualifier goes on to. */
  nextStage: number;
  /** The side of the Bracket they start the next Stage on (always `winners` in Single Elimination). */
  side: "winners" | "losers";
  /** Where they come from inside the Pool: a Match's winner or loser, or a Seed with Byes all the way. */
  source: MatchSource;
  /** The Match and slot they take in the next Stage. `null` at a hand-over: they leave the Bracket for a Stage of another kind. */
  destination: MatchDestination | null;
}

/**
 * The Qualifier slots a Pool section ends in, one per Qualifier, ordered by side (Winners Bracket
 * first), then by the Round and position they go to in the next Stage. Empty for the whole Bracket
 * and for the last Stage, which ends in the Tournament winner instead.
 *
 * A Qualifier is any Participant whose next Match is in a later Stage: the winner of the Pool's last
 * Winners Bracket Matches, the winner of its last Losers Bracket Matches, the losers of its last
 * Winners Bracket Round when the Cut is W + 2W (they start the next Stage in the Losers Bracket),
 * and in Stage 1 a Seed whose Byes carry them straight past the Cut.
 */
export function qualifierSlots(layout: TournamentLayout, section: BracketSection): QualifierSlot[] {
  if (section.kind === "bracket") return [];
  checkSection(layout, section);
  const { stage, pool } = section;
  const stageLayout = layout.stages[stage - 1]!;
  const poolLayout = stageLayout.pools.find((p) => p.pool === pool)!;
  if (stageLayout.qualifiers === null) return [];
  // A Bracket that hands over at its Cut has nothing after its last Stage to go to.
  if (stage === layout.stages.length) return handOverSlots(layout, section, poolLayout.slots);

  const inPool = new Set(sectionMatches(layout, section).map((m) => positionKey(m.position)));
  const poolSeeds =
    stage === 1
      ? new Set(
          layout.bracket.slots
            .slice(poolLayout.slots.start, poolLayout.slots.end)
            .filter((seed): seed is number => seed !== null),
        )
      : new Set<number>();
  const fromPool = (source: MatchSource) =>
    source.kind === "seed" ? poolSeeds.has(source.seed) : inPool.has(positionKey(source.of));

  const slots: QualifierSlot[] = [];
  for (const m of layout.matches) {
    if (m.stage <= stage) continue;
    for (const participant of ["A", "B"] as const) {
      const source = participant === "A" ? m.participantA : m.participantB;
      if (!fromPool(source)) continue;
      const side =
        m.position.side === "grandFinals" ? (participant === "A" ? "winners" : "losers") : m.position.side;
      slots.push({ nextStage: m.stage, side, source, destination: { match: m.position, participant } });
    }
  }
  const sideOrder = { winners: 0, losers: 1 };
  return slots.sort(
    (a, b) =>
      sideOrder[a.side] - sideOrder[b.side] ||
      (a.destination?.match.round ?? 0) - (b.destination?.match.round ?? 0) ||
      (a.destination?.match.position ?? 0) - (b.destination?.match.position ?? 0) ||
      (a.destination?.participant ?? "").localeCompare(b.destination?.participant ?? ""),
  );
}

/**
 * The Qualifier slots of a Pool section whose Bracket hands over at its Cut (stage-sequences spec §3, §8):
 * the winner of each of its last Winners or Losers Matches, in Double Elimination the loser of a Winners
 * Match who is still waiting to drop (the Losers side), and a Seed whose Byes carry them past the Cut.
 * They have no destination: they leave for the next Stage by their Entry Seed.
 */
function handOverSlots(
  layout: TournamentLayout,
  section: Extract<BracketSection, { kind: "pool" }>,
  slots: { start: number; end: number },
): QualifierSlot[] {
  const nextStage = section.stage + 1;
  const matches = sectionMatches(layout, section);
  const found: QualifierSlot[] = [];
  const doubleElimination = layout.bracket.format === "doubleElimination";
  for (const m of matches) {
    if (m.position.side !== "grandFinals" && !m.winnerTo) {
      found.push({
        nextStage,
        side: m.position.side === "losers" ? "losers" : "winners",
        source: { kind: "winner", of: m.position },
        destination: null,
      });
    }
    if (doubleElimination && m.position.side === "winners" && !m.loserTo) {
      found.push({ nextStage, side: "losers", source: { kind: "loser", of: m.position }, destination: null });
    }
  }
  if (section.stage === 1) {
    const played = new Set(
      layout.matches.flatMap((m) =>
        [m.participantA, m.participantB].flatMap((s) => (s.kind === "seed" ? [s.seed] : [])),
      ),
    );
    for (const seed of layout.bracket.slots.slice(slots.start, slots.end)) {
      if (seed !== null && !played.has(seed)) {
        found.push({ nextStage, side: "winners", source: { kind: "seed", seed }, destination: null });
      }
    }
  }
  const order = { winners: 0, losers: 1 };
  return found.sort((a, b) => order[a.side] - order[b.side]);
}

/**
 * The Seed a source gives, from the Match states so far: a Seed source always, a Match's winner or
 * loser once it's Completed. `null` while it isn't known yet.
 */
export function resolveSource(source: MatchSource, states: MatchStates): number | null {
  if (source.kind === "seed") return source.seed;
  const from = states.get(positionKey(source.of));
  if (!from?.result) return null;
  const { winner } = from.result;
  if (source.kind === "winner") return winner;
  return winner === from.participantA ? from.participantB : from.participantA;
}

/**
 * How Grand Finals Reset is drawn (spec §7.3):
 * - `none`: not drawn. Reset is off, the section has no Grand Finals, or the Winners Bracket
 *   Participant (Grand Finals Participant A) won Grand Finals, so it isn't needed.
 * - `ifNeeded`: the faded "Reset (if needed)" slot, while Grand Finals hasn't been decided.
 * - `match`: drawn as a Match: the Losers Bracket Participant won Grand Finals, so it's played.
 */
export type GrandFinalsResetSlot = "none" | "ifNeeded" | "match";

export function grandFinalsResetSlot(
  layout: TournamentLayout,
  section: BracketSection,
  states: MatchStates,
  reset: boolean,
): GrandFinalsResetSlot {
  const resetMatch = layout.grandFinalsReset;
  if (!resetMatch) return "none";
  const grandFinals = sectionMatches(layout, section).find((m) => m.position.side === "grandFinals");
  if (!grandFinals) return "none";
  // A Reset that exists is drawn even if the setting has since been turned off.
  if (states.has(positionKey(resetMatch.position))) return "match";
  if (!reset) return "none";
  const gf = states.get(positionKey(grandFinals.position));
  if (gf?.status !== "completed" || !gf.result) return "ifNeeded";
  return gf.result.winner === gf.participantB ? "match" : "none";
}
