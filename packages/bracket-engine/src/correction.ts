import type { MatchPosition, MatchSource } from "./layout";
import {
  applyDqFromTournament,
  reportResult,
  type MatchResult,
  type MatchState,
  type ProgressionProblemCode,
  type ReportedResult,
  type RunningTournament,
} from "./progression";
import type { TournamentMatch } from "./stages";

export type CorrectionProblemCode = ProgressionProblemCode | "matchNotCompleted" | "laterStageStarted";

type Rejected = { status: "rejected"; code: CorrectionProblemCode; message: string };

/**
 * Which later Matches a winner-changing correction of one Match would clear: every Match its result
 * reached, directly or through other Matches, through the winner or the loser, in Bracket order
 * (Winners Bracket, Losers Bracket, Grand Finals, Grand Finals Reset). `blockedBy` lists those in a
 * later Stage that has already started; when there are any, a winner-changing correction is
 * rejected, though a Score-only correction is still allowed.
 */
export type CorrectionImpact =
  { status: "ok"; affected: MatchPosition[]; blockedBy: MatchPosition[] } | Rejected;

/**
 * The Match states after a correction, or why it was rejected.
 *
 * `matches` is every Match state: the ones given that still exist, in the same order, then any
 * created. `created`, `updated` and `removed` list which Matches are new, changed or gone (Grand
 * Finals Reset, once Grand Finals no longer calls for it), so they can be inserted, written with a
 * version check, or deleted. Everything else is exactly as given.
 */
export type Correction =
  | {
      status: "ok";
      matches: MatchState[];
      created: MatchPosition[];
      updated: MatchPosition[];
      removed: MatchPosition[];
    }
  | Rejected;

const key = (p: MatchPosition) => `${p.side}:${p.round}:${p.position}`;
const name = ({ side, round, position }: MatchPosition) =>
  side === "grandFinals"
    ? round === 1
      ? "Grand Finals"
      : "Grand Finals Reset"
    : `${side === "winners" ? "Winners" : "Losers"} Bracket Round ${round} position ${position}`;
const reject = (code: CorrectionProblemCode, message: string): Rejected => ({
  status: "rejected",
  code,
  message,
});

/** Every Match of the Bracket in Bracket order, Grand Finals Reset last, by position. */
function bracketMatches(t: RunningTournament): Map<string, TournamentMatch> {
  const all = new Map(t.layout.matches.map((m) => [key(m.position), m]));
  const reset = t.layout.grandFinalsReset;
  if (reset) all.set(key(reset.position), reset);
  return all;
}

/** The Completed Matches at `positions`, or why one can't be corrected. */
function completedMatches(
  matches: readonly MatchState[],
  positions: readonly MatchPosition[],
): MatchState[] | Rejected {
  const found: MatchState[] = [];
  for (const position of positions) {
    const match = matches.find((m) => key(m.position) === key(position));
    if (!match) return reject("unknownMatch", `${name(position)} hasn't been created.`);
    if (match.status !== "completed") {
      return reject(
        "matchNotCompleted",
        `${name(position)} is ${match.status}, so it has no result to correct.`,
      );
    }
    found.push(match);
  }
  return found;
}

/**
 * Every Match that the results of `from` reached, directly or through other Matches, through the
 * winner or the loser, in Bracket order and leaving out `from` itself. A Match is reached when one
 * of its Participants comes from a reached Match that has a result.
 */
function affectedBy(t: RunningTournament, matches: readonly MatchState[], from: readonly MatchPosition[]) {
  const layout = bracketMatches(t);
  const existing = new Map(matches.map((m) => [key(m.position), m]));
  const reached = new Set(from.map(key));
  const affected: MatchPosition[] = [];
  const reachedFrom = (source: MatchSource) =>
    source.kind !== "seed" && reached.has(key(source.of)) && existing.get(key(source.of))?.result != null;
  // Bracket order puts every Match after the Matches its Participants come from.
  for (const [k, m] of layout) {
    if (reached.has(k) || !existing.has(k)) continue;
    if (reachedFrom(m.participantA) || reachedFrom(m.participantB)) {
      reached.add(k);
      affected.push(m.position);
    }
  }
  return affected;
}

/**
 * The Matches the result at `position` reached (see `affectedBy`), and which of them are in a later
 * Stage that has already started. Every affected Match exists, so its Stage has started.
 */
function impactOf(t: RunningTournament, matches: readonly MatchState[], position: MatchPosition) {
  const layout = bracketMatches(t);
  const stageOf = (p: MatchPosition) => layout.get(key(p))!.stage;
  const affected = affectedBy(t, matches, [position]);
  return { affected, blockedBy: affected.filter((p) => stageOf(p) > stageOf(position)) };
}

/**
 * Which later Matches a winner-changing correction of the Completed Match at `position` would
 * clear, worked out before anything is cleared (the correction preview).
 */
export function correctionImpact(
  t: RunningTournament,
  matches: readonly MatchState[],
  position: MatchPosition,
): CorrectionImpact {
  const found = completedMatches(matches, [position]);
  if (!Array.isArray(found)) return found;
  return { status: "ok", ...impactOf(t, matches, position) };
}

/**
 * Clears the results at `positions` and of every Match they reached, before a settle. When Grand
 * Finals is cleared, Grand Finals Reset is removed, since it only exists once Grand Finals calls
 * for it. Later Matches that lost a Participant become Pending, even if they were In Progress.
 */
function clear(
  t: RunningTournament,
  matches: readonly MatchState[],
  positions: readonly MatchPosition[],
  affected: readonly MatchPosition[],
): MatchState[] {
  const own = new Set(positions.map(key));
  const later = new Set(affected.map(key));
  const grandFinals = key({ side: "grandFinals", round: 1, position: 1 });
  const reset = t.layout.grandFinalsReset && key(t.layout.grandFinalsReset.position);
  const dropReset = own.has(grandFinals) || later.has(grandFinals);
  return matches.flatMap((m): MatchState[] => {
    const k = key(m.position);
    if (dropReset && k === reset) return [];
    if (!own.has(k) && !later.has(k)) return [m];
    // A cleared Match at `positions` keeps its Participants, so it can take a report straight away.
    // The settle that follows (reportResult or applyDqFromTournament) fills in every cleared
    // Match's Participants from its sources again and sets Pending or Ready.
    return [{ ...m, status: own.has(k) ? "ready" : "pending", result: null }];
  });
}

const sameResult = (a: MatchResult | null, b: MatchResult | null) => JSON.stringify(a) === JSON.stringify(b);
const sameState = (a: MatchState, b: MatchState) =>
  a.participantA === b.participantA &&
  a.participantB === b.participantB &&
  a.status === b.status &&
  a.firstTo === b.firstTo &&
  sameResult(a.result, b.result);

/** Lists what changed from `given` to `next`, keeping `given`'s order and adding new Matches after it. */
function changes(given: readonly MatchState[], next: readonly MatchState[]): Correction {
  const before = new Map(given.map((m) => [key(m.position), m]));
  const after = new Map(next.map((m) => [key(m.position), m]));
  const matches = [
    ...given.flatMap((m) => after.get(key(m.position)) ?? []),
    ...next.filter((m) => !before.has(key(m.position))),
  ];
  return {
    status: "ok",
    matches,
    created: next.filter((m) => !before.has(key(m.position))).map((m) => m.position),
    updated: given
      .filter((m) => {
        const now = after.get(key(m.position));
        return now !== undefined && !sameState(m, now);
      })
      .map((m) => m.position),
    removed: given.filter((m) => !after.has(key(m.position))).map((m) => m.position),
  };
}

const laterStageStarted = (position: MatchPosition, blockedBy: readonly MatchPosition[]) =>
  reject(
    "laterStageStarted",
    `Changing ${name(position)} would clear ${blockedBy.map(name).join(", ")}, in a later Stage that has ` +
      `already started.`,
  );

/**
 * Corrects the result of a Completed Match. A DQ can be undone or turned into a played result the
 * same way. The corrected result has to be valid, as for a report.
 *
 * - **Same winner:** only the Match's Score or outcome changes, even when the Match reached a
 *   later Stage that has already started.
 * - **Winner changes:** every later Match the original result reached (see `correctionImpact`) is
 *   cleared back to Pending or Ready, then the corrected result is applied as a new report, so
 *   Participants move on, Matches become Ready, DQ from the Tournament applies and Grand Finals
 *   Reset is created as usual. Rejected if any of those Matches is in a later Stage that has
 *   already started. A Completed Pool or Stage whose Qualifiers change goes back to Started, as
 *   `tournamentProgress` shows.
 */
export function correctResult(
  t: RunningTournament,
  matches: readonly MatchState[],
  position: MatchPosition,
  reported: ReportedResult,
): Correction {
  const found = completedMatches(matches, [position]);
  if (!Array.isArray(found)) return found;
  const original = found[0]!;
  const { affected, blockedBy } = impactOf(t, matches, position);
  const reapplied = reportResult(t, clear(t, matches, [position], affected), position, reported);
  if (reapplied.status === "rejected") return reapplied;
  const result = reapplied.matches.find((m) => key(m.position) === key(position))!.result!;

  if (result.winner === original.result!.winner) {
    return changes(
      matches,
      matches.map((m) => (m === original ? { ...m, result } : m)),
    );
  }
  if (blockedBy.length > 0) return laterStageStarted(position, blockedBy);
  return changes(matches, reapplied.matches);
}

/**
 * Clears the results of the Completed Matches at `positions` and of every later Match they
 * reached, without reporting anything in their place. Undoing DQ from the Tournament uses this:
 * remove the Participant from `t.dqFromTournament`, then clear their DQ-decided Matches. Cleared
 * Matches go back to Pending or Ready, and DQ from the Tournament still applies to anyone else
 * marked. Rejected if any Match they reached is in a later Stage that has already started.
 */
export function clearResults(
  t: RunningTournament,
  matches: readonly MatchState[],
  positions: readonly MatchPosition[],
): Correction {
  const found = completedMatches(matches, positions);
  if (!Array.isArray(found)) return found;
  for (const position of positions) {
    const { blockedBy } = impactOf(t, matches, position);
    if (blockedBy.length > 0) return laterStageStarted(position, blockedBy);
  }
  const affected = affectedBy(t, matches, positions);
  const settled = applyDqFromTournament(t, clear(t, matches, positions, affected));
  if (settled.status === "rejected") return settled;
  return changes(matches, settled.matches);
}
