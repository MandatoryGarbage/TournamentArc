import {
  reportResult as engineReportResult,
  reportRoundRobinResult,
  tournamentProgress,
  type RoundRobinPosition,
  type MatchState,
  type ReportedResult,
  type TournamentProgress,
} from "@tournamentarc/bracket-engine";
import type { Match, MatchStatus, Stage } from "@tournamentarc/db";
import {
  callMatchInput,
  dqInMatchInput,
  uncallMatchInput,
  reportResultInput,
  type CallMatchInput,
  type DqInMatchInput,
  type UncallMatchInput,
  type ReportResultInput,
} from "@tournamentarc/shared";
import {
  loadBracket,
  saveProgression,
  toMatchState,
  writeMatch,
  type LoadedBracket,
  type SeedMap,
} from "./bracket-state";
import { NotFoundError, RuleViolationError, StaleMatchVersionError } from "./errors";
import {
  livePublisher,
  matchEvents,
  publishAfterCommit,
  reportResultEvents,
  type LiveUpdatePublisher,
} from "./live-updates";
import { lockTournament, parseInput, type Db, type Tx } from "./operation";
import { storePlacements } from "./placements";
import {
  loadRoundRobin,
  saveRoundRobin,
  saveRoundRobinCompletion,
  type LoadedRoundRobin,
} from "./round-robin-state";

// Running Matches (spec §3.2): Call Match, Uncall Match, Report result and DQ in a Match.
//
// Concurrency (ADR-0001). Several Organizers report at the same time, so two layers keep them from
// overwriting each other:
//   1. Optimistic locking between what an Organizer saw and what's stored. Each operation takes the
//      Match `version` the Organizer saw and is rejected with StaleMatchVersionError if the Match
//      has changed since. Every Match the operation writes, including the next Matches that receive
//      the winner and loser, is written with a version check (writeMatch), so no write lands on a
//      Match that changed after it was read.
//   2. The Tournament row lock (lockTournament), taken before anything is read. Two reports feeding
//      the same next Match therefore run one after the other: the second reads the next Match as the
//      first left it, so both Participants land in it and neither report fails. The lock is also what
//      makes Pool, Stage and Tournament completion safe: whichever report finishes a Pool sees every
//      other result in it. A version check alone couldn't promise that, since two reports finishing
//      the last two Matches of a Pool write different rows. So there's no internal retry: with the
//      lock held, a version check on a next Match can't fail.

/** A Match of this Tournament, checked against the version the acting User saw. */
export async function findMatch(
  tx: Tx,
  tournamentId: string,
  matchId: string,
  version: number,
): Promise<Match> {
  const match = await tx.match.findFirst({ where: { id: matchId, tournamentId } });
  if (!match) throw new NotFoundError("Match", matchId);
  if (match.version !== version) throw new StaleMatchVersionError(match.id, version, match.version);
  return match;
}

export const statusNames: Record<MatchStatus, string> = {
  PENDING: "Pending",
  READY: "Ready",
  IN_PROGRESS: "In Progress",
  COMPLETED: "Completed",
};

/**
 * Organizer (or Admin). Call Match: moves a Ready Match to In Progress, meaning its Participants
 * have been called to play. Rejected with StaleMatchVersionError if the Match has changed since
 * `version`, and with MATCH_NOT_READY unless it's Ready.
 */
export async function callMatch(
  db: Db,
  actingUserId: string,
  input: CallMatchInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<Match> {
  const { tournamentId, matchId, version } = parseInput(callMatchInput, input);
  const called = await db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ORGANIZER");
    const match = await findMatch(tx, tournamentId, matchId, version);
    if (match.status !== "READY") {
      throw new RuleViolationError(
        "MATCH_NOT_READY",
        `Only a Ready Match can be called, and this one is ${statusNames[match.status]}`,
      );
    }
    return writeMatch(tx, match, { status: "IN_PROGRESS" });
  });
  await publishAfterCommit(publisher, matchEvents(tournamentId, called));
  return called;
}

/**
 * Organizer (or Admin). Uncall Match: moves an In Progress Match back to Ready. Rejected with
 * StaleMatchVersionError if the Match has changed since `version`, and with MATCH_NOT_IN_PROGRESS
 * unless it's In Progress.
 */
export async function uncallMatch(
  db: Db,
  actingUserId: string,
  input: UncallMatchInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<Match> {
  const { tournamentId, matchId, version } = parseInput(uncallMatchInput, input);
  const uncalled = await db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ORGANIZER");
    const match = await findMatch(tx, tournamentId, matchId, version);
    if (match.status !== "IN_PROGRESS") {
      throw new RuleViolationError(
        "MATCH_NOT_IN_PROGRESS",
        `Only an In Progress Match can be uncalled, and this one is ${statusNames[match.status]}`,
      );
    }
    return writeMatch(tx, match, { status: "READY" });
  });
  await publishAfterCommit(publisher, matchEvents(tournamentId, uncalled));
  return uncalled;
}

export interface ReportResultResult {
  /** The reported Match, now Completed. */
  match: Match;
  /**
   * Every Match the report wrote, the reported one included: the next Matches that received the
   * winner or loser, any that became Ready, and Grand Finals Reset if it was created. These are the
   * Matches whose `match.updated` event should be published once the transaction commits (spec §3.4).
   */
  matches: Match[];
  /** The ids of the Pools the report completed (`pool.completed`). */
  completedPoolIds: string[];
  /** The Stages the report completed (`stage.completed`). */
  completedStages: Stage[];
  /** Whether the report completed the Tournament (`tournament.completed`). */
  tournamentCompleted: boolean;
}

/**
 * Organizer (or Admin). Report result with a Score (spec §4.3).
 *
 * Requires the Match to be Ready or In Progress (MATCH_NOT_READY) and unchanged since `version`
 * (StaleMatchVersionError), and the Score to be valid: the winner has exactly First To Games and
 * the loser fewer (INVALID_SCORE).
 *
 * The Match becomes Completed, recorded as reported by the acting User. The winner moves to their
 * next slot. In Double Elimination, the loser drops into the Losers Bracket, or is knocked out if
 * they were already in it. Every Match that now has both Participants becomes Ready. When the
 * Losers Bracket Participant wins Grand Finals and Grand Finals Reset is on, the Reset Match is
 * created. A Pool completes when its Qualifiers are known, a Stage when all its Pools are, and the
 * Tournament when its last Stage does.
 *
 * After commit, publishes the events the result lists (see live-updates.ts).
 */
export async function reportResult(
  db: Db,
  actingUserId: string,
  input: ReportResultInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<ReportResultResult> {
  const { tournamentId, matchId, version, scoreA, scoreB } = parseInput(reportResultInput, input);
  const result = await db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ORGANIZER");
    const row = await findMatch(tx, tournamentId, matchId, version);
    return applyReport(tx, actingUserId, row, () => ({ outcome: "played", scoreA, scoreB }));
  });
  await publishAfterCommit(publisher, reportResultEvents(tournamentId, result));
  return result;
}

/**
 * Organizer (or Admin). DQ in a Match (spec §4.5): completes a Ready or In Progress Match as a DQ
 * loss for `dqParticipantId`, recorded as reported by the acting User. The opponent wins and no
 * Score is recorded. After that it moves Participants on like any other result (see reportResult):
 * in Double Elimination, a Participant DQ'd in the Winners Bracket drops into the Losers Bracket and
 * can still play there. Undoing it is a correction (correctResult).
 *
 * Rejected like reportResult (MATCH_NOT_READY, StaleMatchVersionError), and with
 * PARTICIPANT_NOT_IN_MATCH unless `dqParticipantId` is one of the Match's two Participants.
 */
export async function dqInMatch(
  db: Db,
  actingUserId: string,
  input: DqInMatchInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<ReportResultResult> {
  const { tournamentId, matchId, version, dqParticipantId } = parseInput(dqInMatchInput, input);
  const result = await db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ORGANIZER");
    const row = await findMatch(tx, tournamentId, matchId, version);
    if (row.status !== "READY" && row.status !== "IN_PROGRESS") throw matchNotReady(row);
    return applyReport(tx, actingUserId, row, (seeds) => ({
      outcome: "dq",
      dq: participantSeed(row, dqParticipantId, seeds),
    }));
  });
  await publishAfterCommit(publisher, reportResultEvents(tournamentId, result));
  return result;
}

/**
 * The stored Seed of `participantId`, who has to be one of the Match's Participants
 * (PARTICIPANT_NOT_IN_MATCH otherwise).
 */
export function participantSeed(
  row: Pick<Match, "participantAId" | "participantBId">,
  participantId: string,
  seeds: SeedMap,
): number {
  if (participantId !== row.participantAId && participantId !== row.participantBId) {
    throw new RuleViolationError(
      "PARTICIPANT_NOT_IN_MATCH",
      `Participant ${participantId} isn't playing in this Match`,
    );
  }
  return seeds.seedOf(participantId);
}

/**
 * Reports a result for the Match at `row`, already checked against the version the acting User
 * saw, as Report result describes. `reported` gives the result in the engine's terms.
 */
export async function applyReport(
  tx: Tx,
  actingUserId: string,
  row: Match,
  reported: (seeds: SeedMap) => ReportedResult,
): Promise<ReportResultResult> {
  if (row.side === "ROUND_ROBIN") return applyRoundRobinReport(tx, actingUserId, row, reported);
  const bracket = await loadStartedBracket(tx, row.tournamentId);
  const { position } = toMatchState(row, bracket.seeds);

  const progression = engineReportResult(bracket.running, bracket.matches, position, reported(bracket.seeds));
  if (progression.status === "rejected") {
    if (progression.code === "matchNotReady") throw matchNotReady(row);
    if (progression.code === "invalidScore")
      throw new RuleViolationError("INVALID_SCORE", progression.message);
    throw new Error(`The engine refused the result: ${progression.message}`);
  }

  const before = tournamentProgress(bracket.running, bracket.matches);
  const matches = await saveProgression(tx, bracket, progression, {
    reportedBy: { position, userId: actingUserId },
  });
  const after = tournamentProgress(bracket.running, progression.matches);
  const completion = await saveCompletion(tx, bracket, before, after, progression.matches);

  return { match: matches.find((m) => m.id === row.id)!, matches, ...completion };
}

/**
 * Report result and DQ in a Match for a round robin Match (round-robin spec §4.3): the Match
 * completes and nothing else moves. The Pool completes with its last Match, and in a round robin-only
 * Tournament that completes the Stage and the Tournament, and fills in its Placements.
 */
async function applyRoundRobinReport(
  tx: Tx,
  actingUserId: string,
  row: Match,
  reported: (seeds: SeedMap) => ReportedResult,
): Promise<ReportResultResult> {
  const loaded = await loadStartedRoundRobin(tx, row.tournamentId);
  const position = roundRobinPositionOf(loaded, row);
  const progression = reportRoundRobinResult(loaded.stage, loaded.matches, position, reported(loaded.seeds));
  if (progression.status === "rejected") {
    if (progression.code === "matchNotReady") throw matchNotReady(row);
    if (progression.code === "invalidScore")
      throw new RuleViolationError("INVALID_SCORE", progression.message);
    throw new Error(`The engine refused the result: ${progression.message}`);
  }
  const matches = await saveRoundRobin(tx, loaded, progression, {
    reportedBy: { position, userId: actingUserId },
  });
  const completion = await saveRoundRobinCompletion(tx, loaded, loaded.matches, progression.matches);
  return {
    match: matches.find((m) => m.id === row.id)!,
    matches,
    completedPoolIds: completion.completedPoolIds,
    completedStages: completion.completedStages,
    tournamentCompleted: completion.tournamentCompleted,
  };
}

/** The round robin Stage of a Tournament that has round robin Matches, so it has started. */
export async function loadStartedRoundRobin(tx: Tx, tournamentId: string): Promise<LoadedRoundRobin> {
  const loaded = await loadRoundRobin(tx, tournamentId);
  if (!loaded) throw new Error(`Tournament ${tournamentId} has round robin Matches but no round robin Stage`);
  return loaded;
}

/** A stored round robin Match's identity in the engine: its Pool's number, Round and position. */
export function roundRobinPositionOf(
  loaded: Pick<LoadedRoundRobin, "poolIds">,
  row: Pick<Match, "poolId" | "round" | "position">,
): RoundRobinPosition {
  const pool = loaded.poolIds.indexOf(row.poolId) + 1;
  if (pool === 0) throw new Error(`Match is in Pool ${row.poolId}, which isn't in the round robin Stage`);
  return { pool, round: row.round, position: row.position };
}

const matchNotReady = (row: Match) =>
  new RuleViolationError(
    "MATCH_NOT_READY",
    `Only a Ready or In Progress Match can take a result, and this one is ${statusNames[row.status]}`,
  );

/** The Bracket of a Tournament that has Matches, so Stage 1 has started. */
export async function loadStartedBracket(tx: Tx, tournamentId: string): Promise<LoadedBracket> {
  const bracket = await loadBracket(tx, tournamentId);
  // A Match exists, so Stage 1 has started, which needed the Stages to pass.
  if (bracket.status !== "ok") throw new Error(`Started Tournament ${tournamentId} can't be laid out`);
  return bracket;
}

/**
 * Stores what a report or correction completed. Pool completion is derived, so only Stages and the
 * Tournament have a status to update. `matches` is every Match state after the write.
 *
 * Placements are kept in step whenever the Tournament was or is complete: stored when it completes,
 * deleted when a correction reopens it, and recomputed when a correction leaves it complete (a new
 * winner, or a DQ undone). storePlacements replaces them, so this is the one place they're written.
 */
export async function saveCompletion(
  tx: Tx,
  bracket: LoadedBracket,
  before: TournamentProgress,
  after: TournamentProgress,
  matches: readonly MatchState[],
): Promise<Omit<ReportResultResult, "match" | "matches">> {
  const completedPoolIds: string[] = [];
  const completedStages: Stage[] = [];
  for (const stage of after.stages) {
    const was = before.stages[stage.stage - 1]!;
    const stored = bracket.stages[stage.stage - 1]!;
    for (const pool of stage.pools) {
      if (pool.complete && !was.pools[pool.pool - 1]!.complete) {
        completedPoolIds.push(stored.poolIds[pool.pool - 1]!);
      }
    }
    if (stage.status === "completed" && was.status !== "completed") {
      // Only a Started Stage can complete: anything else means the stored status has drifted.
      const [completed] = await tx.stage.updateManyAndReturn({
        where: { id: stored.id, status: "STARTED" },
        data: { status: "COMPLETED" },
      });
      if (!completed) throw new Error(`${stored.name} completed but wasn't stored as Started`);
      completedStages.push(completed);
    }
  }

  const tournamentCompleted = after.completed && !before.completed;
  if (tournamentCompleted) {
    const { count } = await tx.tournament.updateMany({
      where: { id: bracket.tournamentId, status: "STARTED" },
      data: { status: "COMPLETED" },
    });
    if (count === 0)
      throw new Error(`Tournament ${bracket.tournamentId} completed but wasn't stored as Started`);
  }
  if (before.completed || after.completed) await storePlacements(tx, bracket, matches);
  return { completedPoolIds, completedStages, tournamentCompleted };
}
