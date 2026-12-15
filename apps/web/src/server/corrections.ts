import {
  correctionImpact as engineCorrectionImpact,
  correctResult as engineCorrectResult,
  correctRoundRobinResult,
  correctionAcrossHandOver,
  roundRobinCorrectionImpact,
  type SegmentMatches,
  tournamentProgress,
  type MatchPosition,
  type ReportedResult,
  type StandingsRow,
  type TournamentProgress,
} from "@tournamentarc/bracket-engine";
import type { Match, Stage } from "@tournamentarc/db";
import {
  correctionPreviewInput,
  correctResultInput,
  type CorrectionPreviewInput,
  type CorrectResultInput,
} from "@tournamentarc/shared";
import { positionKey, saveCorrection, toMatchState, type LoadedBracket } from "./bracket-state";
import {
  NotFoundError,
  RuleViolationError,
  StaleMatchVersionError,
  WinnerChangeNotConfirmedError,
} from "./errors";
import {
  findMatch,
  participantSeed,
  roundRobinPositionOf,
  saveCompletion,
  statusNames,
  type ReportResultResult,
} from "./matches";
import { saveRoundRobin, saveRoundRobinCompletion, type LoadedRoundRobin } from "./round-robin-state";
import { loadBracketOf, loadRoundRobinOf, type LoadedSequence } from "./sequence-state";
import type { SeedMap } from "./bracket-state";
import {
  correctResultEvents,
  livePublisher,
  publishAfterCommit,
  type LiveUpdatePublisher,
} from "./live-updates";
import { lockTournament, parseInput, type Db, type Tx } from "./operation";

// Correcting results (spec §3.2, §3.3 and §4.4): Correction preview and Correct result. Undoing a DQ
// in a Match is a correction too. Writes go through the same version-checked path as Report result
// (saveCorrection → writeMatch), under the Tournament lock, so a correction never overwrites a
// Match it hasn't read.

export interface CorrectionPreview {
  /** The Completed Match to be corrected, as it is now. */
  match: Match;
  /**
   * Every later Match a winner-changing correction would clear, in Bracket order: those its result
   * reached, directly or through other Matches, through the winner or the loser. Confirm a
   * winner-changing correction with these Matches and their versions (`confirmedClears`).
   */
  clears: Match[];
  /**
   * Those of `clears` in a later Stage that has already started. When there are any, a
   * winner-changing correction is rejected (LATER_STAGE_STARTED); a Score-only one is still allowed.
   */
  blockedBy: Match[];
  /**
   * Round robin Matches only (round-robin spec §4.5): nothing is ever cleared in a Pool, so `clears`
   * and `blockedBy` are empty, and this says what the correction does to the Pool's Standings.
   * Set only when the preview was asked about a corrected `result`.
   */
  roundRobin: RoundRobinImpact | null;
  /**
   * Why the corrected `result` is refused across a hand-over (stage-sequences spec §5): the Stage after
   * this one has started and the correction would change who qualifies or an Entry Seed. `null` when it's
   * allowed, or when the preview wasn't asked about a corrected `result`. Round robin Matches say it in `roundRobin`.
   */
  handOver: string | null;
}

/** One line of a Pool's Standings, by Participant id. */
export interface StandingsLineIds {
  participantId: string;
  position: number;
  matchesWon: number;
  matchesLost: number;
  gamesWon: number;
  gamesLost: number;
  dqFromTournament: boolean;
}

/** What correcting a round robin Match to a given result does to its Pool. */
export interface RoundRobinImpact {
  poolId: string;
  /** The Pool's Standings before and after. */
  before: StandingsLineIds[];
  after: StandingsLineIds[];
  /** Whether any Participant's position changes. */
  changesFinish: boolean;
  /** The Qualifiers (Participant ids) before and after, when a Bracket follows and the Pool is complete. */
  qualifiers: { before: string[]; after: string[] } | null;
  /** The next Stage has started and this would change who qualifies or an Entry Seed: it's refused. */
  blocked: boolean;
}

/**
 * Organizer (or Admin). Correction preview (spec §3.3): the later Matches a winner-changing
 * correction of a Completed Match would clear. A read: it changes nothing.
 *
 * For a round robin Match nothing is cleared. With `result` (the corrected result being considered)
 * it says how the Pool's Standings would change instead, and whether that's refused because the next
 * Stage has started (round-robin spec §4.5).
 *
 * Rejected with MATCH_NOT_COMPLETED unless the Match is Completed.
 */
export async function correctionPreview(
  db: Db,
  actingUserId: string,
  input: CorrectionPreviewInput,
): Promise<CorrectionPreview> {
  const { tournamentId, matchId, result } = parseInput(correctionPreviewInput, input);
  return db.$transaction(async (tx) => {
    // The lock isn't needed for safety here, but it means the preview never sees half an operation.
    await lockTournament(tx, tournamentId, actingUserId, "ORGANIZER");
    const match = await tx.match.findFirst({ where: { id: matchId, tournamentId } });
    if (!match) throw new NotFoundError("Match", matchId);
    requireCompleted(match);
    if (match.side === "ROUND_ROBIN") {
      const loaded = await loadRoundRobinOf(tx, tournamentId, match);
      return {
        match,
        clears: [],
        blockedBy: [],
        handOver: null,
        roundRobin: result
          ? roundRobinImpactOf(loaded, match, reportedFrom(result, match, loaded.seeds))
          : null,
      };
    }
    const bracket = await loadBracketOf(tx, tournamentId, match);
    let handOver: string | null = null;
    if (result && bracket.nextStarted && !bracket.last) {
      const { position } = toMatchState(match, bracket.seeds);
      const correction = engineCorrectResult(
        bracket.running,
        bracket.matches,
        position,
        reportedFrom(result, match, bracket.seeds),
      );
      if (correction.status === "ok") {
        handOver = changesHandOver(bracket.sequence, bracket.segment, correction.matches, true);
      }
    }
    return { match, ...impactOf(bracket, match), roundRobin: null, handOver };
  });
}

/** A corrected result in the engine's terms: a Score, or the Seed of the Participant DQ'd. */
function reportedFrom(
  result: NonNullable<CorrectionPreviewInput["result"]>,
  row: Match,
  seeds: SeedMap,
): ReportedResult {
  return result.outcome === "PLAYED"
    ? { outcome: "played", scoreA: result.scoreA, scoreB: result.scoreB }
    : { outcome: "dq", dq: participantSeed(row, result.dqParticipantId, seeds) };
}

/** What correcting the round robin Match `row` to `reported` does to its Pool's Standings. */
function roundRobinImpactOf(
  loaded: LoadedRoundRobin,
  row: Match,
  reported: ReportedResult,
): RoundRobinImpact {
  const impact = roundRobinCorrectionImpact(
    loaded.stage,
    loaded.matches,
    roundRobinPositionOf(loaded, row),
    reported,
  );
  if (impact.status === "rejected") {
    if (impact.code === "invalidScore") throw new RuleViolationError("INVALID_SCORE", impact.message);
    throw new Error(`The engine refused the preview: ${impact.message}`);
  }
  // Once the next Stage has started, what's refused is a change to who qualifies or an Entry Seed.
  const handOver = !loaded.last && loaded.laterStageStarted && impact.changesFinish;
  let blocked = false;
  if (handOver) {
    const corrected = correctRoundRobinResult(
      loaded.stage,
      loaded.matches,
      roundRobinPositionOf(loaded, row),
      reported,
    );
    if (corrected.status === "ok") {
      blocked = changesHandOver(loaded.sequence, loaded.segment, corrected.matches, true) !== null;
    }
  }
  const lines = (rows: StandingsRow[]): StandingsLineIds[] =>
    rows.map((r) => ({
      participantId: loaded.seeds.participantIdOf(r.seed),
      position: r.position,
      matchesWon: r.matchesWon,
      matchesLost: r.matchesLost,
      gamesWon: r.gamesWon,
      gamesLost: r.gamesLost,
      dqFromTournament: r.dqFromTournament,
    }));
  const ids = (seeds: number[]) => seeds.map((s) => loaded.seeds.participantIdOf(s));
  return {
    poolId: row.poolId,
    before: lines(impact.before),
    after: lines(impact.after),
    changesFinish: impact.changesFinish,
    qualifiers: impact.qualifiers && {
      before: ids(impact.qualifiers.before),
      after: ids(impact.qualifiers.after),
    },
    blocked,
  };
}

/**
 * The reason a correction in segment `index`, which leaves `corrected` as its Match states, is refused
 * across a hand-over (stage-sequences spec §5): the next Stage has started and it would change who
 * qualifies or an Entry Seed. `null` when it's allowed. A correction in the last segment has no hand-over.
 */
export function changesHandOver(
  seq: LoadedSequence,
  index: number,
  corrected: SegmentMatches,
  nextStarted: boolean,
): string | null {
  if (index >= seq.layout.segments.length - 1) return null;
  const check = correctionAcrossHandOver(seq.run, index, corrected, { nextSegmentStarted: nextStarted });
  return check.status === "rejected" ? check.message : null;
}

/**
 * Correct result of a round robin Match (round-robin spec §4.5). Nothing inside a Pool depends on a
 * result, so no other Match is cleared and nothing needs confirming. Once the next Stage has started,
 * a correction that would change a Finish is refused (LATER_STAGE_STARTED). The Pool, Stage and
 * Tournament stay complete, and a round robin-only Tournament's Placements follow the new Standings.
 */
async function correctRoundRobinMatch(
  tx: Tx,
  actingUserId: string,
  row: Match,
  result: CorrectResultInput["result"],
): Promise<CorrectResultResult> {
  const loaded = await loadRoundRobinOf(tx, row.tournamentId, row);
  const position = roundRobinPositionOf(loaded, row);
  const reported = reportedFrom(result, row, loaded.seeds);
  const correction = correctRoundRobinResult(loaded.stage, loaded.matches, position, reported);
  if (correction.status === "rejected") {
    if (correction.code === "invalidScore") throw new RuleViolationError("INVALID_SCORE", correction.message);
    if (correction.code === "laterStageStarted") {
      throw new RuleViolationError("LATER_STAGE_STARTED", correction.message);
    }
    throw new Error(`The engine refused the correction: ${correction.message}`);
  }
  const refused = changesHandOver(
    loaded.sequence,
    loaded.segment,
    correction.matches,
    loaded.laterStageStarted,
  );
  if (refused !== null) throw new RuleViolationError("LATER_STAGE_STARTED", refused);
  const corrected = correction.matches.find(
    (m) =>
      m.position.round === position.round &&
      m.position.pool === position.pool &&
      m.position.position === position.position,
  )!;
  const winnerChanged = loaded.seeds.participantIdOf(corrected.result!.winner) !== row.winnerId;
  const written = await saveRoundRobin(tx, loaded, correction, {
    reportedBy: { position, userId: actingUserId },
  });
  const completion = await saveRoundRobinCompletion(tx, loaded, loaded.matches, correction.matches);
  return {
    // A correction to the result the Match already has changes nothing, so writes nothing.
    match: written.find((m) => m.id === row.id) ?? row,
    matches: written,
    removedMatches: [],
    winnerChanged,
    ...completion,
  };
}

export interface CorrectResultResult extends ReportResultResult {
  /** Whether the winner changed. When it didn't, only the corrected Match was written. */
  winnerChanged: boolean;
  /**
   * Every Match the correction wrote, the corrected one included: the later Matches it cleared and
   * those the corrected result then filled, became Ready or (DQ from the Tournament) completed, and
   * Grand Finals Reset if it was created. Publish a `match.updated` for each after commit.
   */
  matches: Match[];
  /** Matches the correction deleted, as they were: Grand Finals Reset, once Grand Finals no longer calls for it. */
  removedMatches: Match[];
  /** Pools that were complete and aren't any more, because the Matches deciding their Qualifiers were cleared. */
  reopenedPoolIds: string[];
  /** Stages that were Completed and went back to Started. */
  reopenedStages: Stage[];
  /** Whether the Tournament was Completed and went back to Started. */
  tournamentReopened: boolean;
}

/**
 * Organizer (or Admin). Correct result (spec §4.4) of a Completed Match, played or DQ. The corrected
 * result has to be valid, as for a report (INVALID_SCORE, PARTICIPANT_NOT_IN_MATCH), and is
 * recorded as reported by the acting User.
 *
 * - **Same winner:** only the Match's Score (or outcome) changes. Nothing else is written, even when
 *   its result reached a later Stage that has already started.
 * - **Winner changes:** every later Match the original result reached (see correctionPreview) is
 *   cleared back to Pending or Ready, then the corrected result is applied as a new report.
 *   Rejected with LATER_STAGE_STARTED if any of those Matches is in a later Stage that has already
 *   started. When any Match would be cleared, `confirmedClears` has to list exactly those Matches at
 *   their current versions: WinnerChangeNotConfirmedError (listing them) if it's missing or names
 *   different Matches, StaleMatchVersionError if one has changed since. A Completed Pool, Stage or
 *   Tournament that's no longer complete goes back to Started.
 *
 * Rejected with MATCH_NOT_COMPLETED unless the Match is Completed, and with StaleMatchVersionError
 * if it has changed since `version`. After commit, publishes a
 * `match.updated` for every affected Match, and any completions (see live-updates.ts).
 */
export async function correctResult(
  db: Db,
  actingUserId: string,
  input: CorrectResultInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<CorrectResultResult> {
  const { tournamentId, matchId, version, result, confirmedClears } = parseInput(correctResultInput, input);

  const saved = await db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ORGANIZER");
    const row = await findMatch(tx, tournamentId, matchId, version);
    requireCompleted(row);
    if (row.side === "ROUND_ROBIN") return correctRoundRobinMatch(tx, actingUserId, row, result);
    const bracket = await loadBracketOf(tx, tournamentId, row);
    const { position } = toMatchState(row, bracket.seeds);
    const reported: ReportedResult =
      result.outcome === "PLAYED"
        ? { outcome: "played", scoreA: result.scoreA, scoreB: result.scoreB }
        : { outcome: "dq", dq: participantSeed(row, result.dqParticipantId, bracket.seeds) };

    const correction = engineCorrectResult(bracket.running, bracket.matches, position, reported);
    if (correction.status === "rejected") {
      if (correction.code === "invalidScore")
        throw new RuleViolationError("INVALID_SCORE", correction.message);
      if (correction.code === "laterStageStarted") {
        throw new RuleViolationError("LATER_STAGE_STARTED", correction.message);
      }
      throw new Error(`The engine refused the correction: ${correction.message}`);
    }

    const refused = changesHandOver(
      bracket.sequence,
      bracket.segment,
      correction.matches,
      bracket.nextStarted,
    );
    if (refused !== null) throw new RuleViolationError("LATER_STAGE_STARTED", refused);
    const corrected = correction.matches.find((m) => positionKey(m.position) === positionKey(position))!;
    const winnerChanged = bracket.seeds.participantIdOf(corrected.result!.winner) !== row.winnerId;
    if (winnerChanged) requireConfirmed(impactOf(bracket, row).clears, confirmedClears);

    const before = tournamentProgress(bracket.running, bracket.matches);
    const { written, removed } = await saveCorrection(tx, bracket, correction, {
      reportedBy: { position, userId: actingUserId },
    });
    const after = tournamentProgress(bracket.running, correction.matches);
    const completion = await saveCompletion(tx, bracket, before, after, correction.matches);
    const reopening = await saveReopening(tx, bracket, before, after);

    return {
      // A correction to the result the Match already has changes nothing, so writes nothing.
      match: written.find((m) => m.id === row.id) ?? row,
      matches: written,
      removedMatches: removed,
      winnerChanged,
      ...completion,
      ...reopening,
    };
  });
  await publishAfterCommit(publisher, correctResultEvents(tournamentId, saved));
  return saved;
}

function requireCompleted(match: Match): void {
  if (match.status !== "COMPLETED") {
    throw new RuleViolationError(
      "MATCH_NOT_COMPLETED",
      `Only a Completed Match's result can be corrected, and this one is ${statusNames[match.status]}`,
    );
  }
}

/** The stored rows of the Matches a winner-changing correction of `match` would clear. */
export function impactOf(
  bracket: LoadedBracket,
  match: Match,
): Pick<CorrectionPreview, "clears" | "blockedBy"> {
  const { position } = toMatchState(match, bracket.seeds);
  const impact = engineCorrectionImpact(bracket.running, bracket.matches, position);
  // The Match is Completed, so the engine can always work out its impact.
  if (impact.status === "rejected") throw new Error(`The engine refused the preview: ${impact.message}`);
  // A Match against a vacant Entry Seed is a Bye: it has no row, and nobody sees it cleared.
  const rowAt = (p: MatchPosition) => bracket.rows.get(positionKey(p)) ?? [];
  return { clears: impact.affected.flatMap(rowAt), blockedBy: impact.blockedBy.flatMap(rowAt) };
}

/**
 * Checks that the Organizer confirmed clearing exactly `clears`, each at the version they saw.
 * Nothing needs confirming when nothing would be cleared, so any confirmation is then ignored.
 */
export function requireConfirmed(
  clears: readonly Match[],
  confirmed: readonly { matchId: string; version: number }[] | undefined,
): void {
  if (clears.length === 0) return;
  const seen = new Map((confirmed ?? []).map((c) => [c.matchId, c.version]));
  if (
    seen.size !== (confirmed ?? []).length ||
    seen.size !== clears.length ||
    !clears.every((m) => seen.has(m.id))
  ) {
    throw new WinnerChangeNotConfirmedError(clears);
  }
  for (const match of clears) {
    const version = seen.get(match.id)!;
    if (version !== match.version) throw new StaleMatchVersionError(match.id, version, match.version);
  }
}

/**
 * Stores what the correction un-completed: a Completed Stage that's no longer complete goes back to
 * Started, and so does the Tournament. Pool completion is derived, so Pools are only reported.
 */
export async function saveReopening(
  tx: Tx,
  bracket: LoadedBracket,
  before: TournamentProgress,
  after: TournamentProgress,
): Promise<Pick<CorrectResultResult, "reopenedPoolIds" | "reopenedStages" | "tournamentReopened">> {
  const reopenedPoolIds: string[] = [];
  const reopenedStages: Stage[] = [];
  for (const stage of after.stages) {
    const was = before.stages[stage.stage - 1]!;
    const stored = bracket.stages[stage.stage - 1]!;
    for (const pool of stage.pools) {
      if (!pool.complete && was.pools[pool.pool - 1]!.complete) {
        reopenedPoolIds.push(stored.poolIds[pool.pool - 1]!);
      }
    }
    if (was.status === "completed" && stage.status !== "completed") {
      const [reopened] = await tx.stage.updateManyAndReturn({
        where: { id: stored.id, status: "COMPLETED" },
        data: { status: "STARTED" },
      });
      if (!reopened) throw new Error(`${stored.name} was complete but wasn't stored as Completed`);
      reopenedStages.push(reopened);
    }
  }

  const tournamentReopened = bracket.last && before.completed && !after.completed;
  if (tournamentReopened) {
    const { count } = await tx.tournament.updateMany({
      where: { id: bracket.tournamentId, status: "COMPLETED" },
      data: { status: "STARTED" },
    });
    if (count === 0) {
      throw new Error(`Tournament ${bracket.tournamentId} was complete but wasn't stored as Completed`);
    }
  }
  return { reopenedPoolIds, reopenedStages, tournamentReopened };
}
