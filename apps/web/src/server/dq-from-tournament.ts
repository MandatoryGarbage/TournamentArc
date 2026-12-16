import {
  applyDqFromTournament as engineApplyDqFromTournament,
  applyRoundRobinDqFromTournament,
  clearResults,
  clearRoundRobinResults,
  tournamentProgress,
} from "@tournamentarc/bracket-engine";
import type { Match, Participant } from "@tournamentarc/db";
import {
  dqFromTournamentInput,
  undoDqFromTournamentInput,
  undoDqFromTournamentPreviewInput,
  type DqFromTournamentInput,
  type UndoDqFromTournamentInput,
  type UndoDqFromTournamentPreviewInput,
} from "@tournamentarc/shared";
import {
  positionKey,
  saveCorrection,
  saveProgression,
  toMatchState,
  type LoadedBracket,
} from "./bracket-state";
import { impactOf, requireConfirmed, saveReopening, type CorrectResultResult } from "./corrections";
import { NotFoundError, RuleViolationError } from "./errors";
import { roundRobinPositionOf, saveCompletion, type ReportResultResult } from "./matches";
import {
  bracketSegment,
  dqSegmentIndex,
  loadSequence,
  roundRobinSegment,
  type LoadedSequence,
} from "./sequence-state";
import { saveRoundRobin, saveRoundRobinCompletion, type LoadedRoundRobin } from "./round-robin-state";
import {
  dqFromTournamentEvents,
  livePublisher,
  publishAfterCommit,
  undoDqFromTournamentEvents,
  type LiveUpdatePublisher,
} from "./live-updates";
import { lockTournament, parseInput, requireStarted, type Db, type Tx } from "./operation";

// DQ from the Tournament and its Undo (spec §3.2 and §4.5).
//
// The mark lives on the Participant (tournamentDqAt, tournamentDqById), and loadBracket hands every
// marked Participant to the engine, in the order the DQs were applied. The engine's settle then
// completes each Match a marked Participant is in as a DQ loss as soon as both Participants are
// known. So every operation that moves Participants through the Bracket (Start Stage, Report result,
// DQ in a Match, Correct result) keeps applying it, and their opponents never wait. This module only
// adds and removes the mark, writing through the same version-checked paths as Report result and
// Correct result (saveProgression, saveCorrection) and the same completion path (saveCompletion).
//
// A Match the engine completed for DQ from the Tournament is stored with no reportedBy
// (saveProgression only records the User whose report it is), and that is how Undo tells the
// Participant's DQ-decided Matches from a DQ in a Match an Organizer reported. Any new path that
// writes a DQ has to keep that true.

export interface DqFromTournamentResult extends Omit<ReportResultResult, "match"> {
  /** The Participant, now marked. Publish `participant.updated` for it after commit (spec §3.4). */
  participant: Participant;
  /**
   * Every Match the DQ wrote: their current Match, completed as a DQ loss, the Matches its result
   * filled or made Ready, and any later Match of theirs that the DQ then completed as well. Publish
   * a `match.updated` for each after commit.
   */
  matches: Match[];
}

/**
 * Organizer (or Admin). DQ from the Tournament (spec §4.5), for a Participant who leaves or is
 * removed. The Participant is marked as DQ'd from the Tournament, recording when and by the acting
 * User. Their current Match (Ready or In Progress) is completed as a DQ loss, and so is every Match
 * they reach after that, as soon as their opponent is known, including Matches filled later by
 * other reports and Matches in Stages that haven't started yet. No User is recorded as reporting them.
 * Everything else moves on as after any result, and a Pool, Stage or Tournament the DQs complete
 * is completed.
 *
 * When both Participants of a Match are DQ'd from the Tournament, the one DQ'd first takes the loss.
 *
 * Rejected with TOURNAMENT_NOT_STARTED unless the Tournament is Started, and with
 * ALREADY_DQ_FROM_TOURNAMENT if the Participant already is. After commit, publishes
 * `participant.updated` and the events for every Match it wrote (see live-updates.ts).
 */
export async function dqFromTournament(
  db: Db,
  actingUserId: string,
  input: DqFromTournamentInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<DqFromTournamentResult> {
  const { tournamentId, participantId } = parseInput(dqFromTournamentInput, input);
  const result = await db.$transaction(async (tx) => {
    const locked = await lockTournament(tx, tournamentId, actingUserId, "ORGANIZER");
    requireStarted(locked);
    const found = await findParticipant(tx, tournamentId, participantId);
    if (found.tournamentDqAt !== null) {
      throw new RuleViolationError(
        "ALREADY_DQ_FROM_TOURNAMENT",
        `${found.entryName} is already DQ'd from the Tournament`,
      );
    }

    const participant = await tx.participant.update({
      where: { id: participantId },
      data: { tournamentDqAt: new Date(), tournamentDqById: actingUserId },
    });
    // Loaded after the mark, so the engine has them as DQ'd from the Tournament. It applies in the
    // Stage they are in now: once the next one has started, what leaves a Stage is final.
    const seq = await loadSequence(tx, tournamentId);
    if (seq.status !== "ok") throw new Error(`Started Tournament ${tournamentId} can't be laid out`);
    const index = dqSegmentIndex(seq, participantId);
    if (index < 0) return { participant, matches: [], ...noCompletion };
    if (seq.layout.segments[index]!.kind === "roundRobin") {
      const roundRobin = roundRobinSegment(seq, index);
      // Every Match of theirs that isn't Completed completes at once as a DQ loss (round-robin spec §4.4).
      const progression = applyRoundRobinDqFromTournament(roundRobin.stage, roundRobin.matches);
      if (progression.status === "rejected") {
        throw new Error(`The engine refused DQ from the Tournament: ${progression.message}`);
      }
      const matches = await saveRoundRobin(tx, roundRobin, progression);
      const completion = await saveRoundRobinCompletion(
        tx,
        roundRobin,
        roundRobin.matches,
        progression.matches,
      );
      return {
        participant,
        matches,
        completedPoolIds: completion.completedPoolIds,
        completedStages: completion.completedStages,
        tournamentCompleted: completion.tournamentCompleted,
      };
    }
    const bracket = bracketSegment(seq, index);
    const progression = engineApplyDqFromTournament(bracket.running, bracket.matches);
    // Only Start Stage and reports can be refused, so this can't be.
    if (progression.status === "rejected") {
      throw new Error(`The engine refused DQ from the Tournament: ${progression.message}`);
    }

    const before = tournamentProgress(bracket.running, bracket.matches);
    const matches = await saveProgression(tx, bracket, progression);
    const after = tournamentProgress(bracket.running, progression.matches);
    const completion = await saveCompletion(tx, bracket, before, after, progression.matches);
    return { participant, matches, ...completion };
  });
  await publishAfterCommit(publisher, dqFromTournamentEvents(tournamentId, result));
  return result;
}

export interface UndoDqFromTournamentPreview {
  /** The Participant, still marked. */
  participant: Participant;
  /** Their DQ-decided Matches, in Bracket order. Undo clears each back to Ready or Pending. */
  matches: Match[];
  /**
   * Every later Match the Undo would clear as well, in Bracket order: those the DQ-decided results
   * reached, directly or through other Matches, as for a winner-changing correction (spec §4.4).
   * Confirm the Undo with these Matches and their versions (`confirmedClears`).
   */
  clears: Match[];
  /**
   * Those of `clears` in a later Stage that has already started. When there are any, the Undo is
   * rejected (LATER_STAGE_STARTED).
   */
  blockedBy: Match[];
}

/**
 * Organizer (or Admin). What Undo DQ from the Tournament would clear, like the correction preview
 * (spec §3.3). A read: it changes nothing.
 *
 * Rejected with NOT_DQ_FROM_TOURNAMENT unless the Participant is DQ'd from the Tournament.
 */
export async function undoDqFromTournamentPreview(
  db: Db,
  actingUserId: string,
  input: UndoDqFromTournamentPreviewInput,
): Promise<UndoDqFromTournamentPreview> {
  const { tournamentId, participantId } = parseInput(undoDqFromTournamentPreviewInput, input);
  return db.$transaction(async (tx) => {
    // The lock isn't needed for safety here, but it means the preview never sees half an operation.
    await lockTournament(tx, tournamentId, actingUserId, "ORGANIZER");
    const participant = await findMarkedParticipant(tx, tournamentId, participantId);
    const seq = await loadSequence(tx, tournamentId);
    if (seq.status !== "ok") throw new Error(`Started Tournament ${tournamentId} can't be laid out`);
    const index = dqSegmentIndex(seq, participantId);
    if (index < 0) return { participant, matches: [], clears: [], blockedBy: [] };
    if (seq.layout.segments[index]!.kind === "roundRobin") {
      return { participant, ...roundRobinUndoImpact(roundRobinSegment(seq, index), participantId) };
    }
    const bracket = bracketSegment(seq, index);
    const impact = undoImpact(bracket, participantId);
    // Once the next Stage has started, nothing of theirs can be cleared: their Entry Seed is final.
    return { participant, ...impact, blockedBy: bracket.nextStarted ? impact.matches : impact.blockedBy };
  });
}

export interface UndoDqFromTournamentResult extends Omit<CorrectResultResult, "match" | "winnerChanged"> {
  /** The Participant, no longer marked. Publish `participant.updated` for it after commit. */
  participant: Participant;
  /**
   * Every Match the Undo wrote: the Participant's DQ-decided Matches and the later Matches they
   * reached, cleared, and any Match that then became Ready or (another Participant DQ'd from the
   * Tournament) completed. Publish a `match.updated` for each after commit, and for each of
   * `removedMatches`.
   */
  matches: Match[];
}

/**
 * Organizer (or Admin). Undo DQ from the Tournament (spec §4.5): removes the mark, and clears the
 * Participant's DQ-decided Matches using the correction rules (spec §4.4). Each goes back to Ready,
 * or to Pending if a Participant it had came from another DQ-decided Match. Every later Match their
 * results reached is cleared too, and goes back to Pending or Ready. DQ from the Tournament still
 * applies to anyone else marked. A Completed Pool, Stage or Tournament that's no longer complete
 * goes back to Started, and Placements are kept in step.
 *
 * Results the Participant played, and DQs in a Match an Organizer reported, stay as they are.
 *
 * Rejected with NOT_DQ_FROM_TOURNAMENT unless the Participant is DQ'd from the Tournament, and with
 * LATER_STAGE_STARTED if any Match it would clear is in a later Stage that has already started.
 * When it would clear later Matches (see undoDqFromTournamentPreview), `confirmedClears` has to list
 * exactly those at their current versions: WinnerChangeNotConfirmedError (listing them) if it's
 * missing or names different Matches, StaleMatchVersionError if one has changed since. After commit,
 * publishes `participant.updated` and the events for every Match it wrote or removed.
 */
export async function undoDqFromTournament(
  db: Db,
  actingUserId: string,
  input: UndoDqFromTournamentInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<UndoDqFromTournamentResult> {
  const { tournamentId, participantId, confirmedClears } = parseInput(undoDqFromTournamentInput, input);
  const result = await db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ORGANIZER");
    await findMarkedParticipant(tx, tournamentId, participantId);
    const seq = await loadSequence(tx, tournamentId);
    if (seq.status !== "ok") throw new Error(`Started Tournament ${tournamentId} can't be laid out`);
    const index = dqSegmentIndex(seq, participantId);
    if (index >= 0 && seq.layout.segments[index]!.kind === "roundRobin") {
      return undoRoundRobinDq(tx, roundRobinSegment(seq, index), participantId);
    }
    // DQ'd after the next Stage started, but never in it (they didn't qualify): nothing of theirs to clear.
    if (index < 0) {
      const participant = await tx.participant.update({
        where: { id: participantId },
        data: { tournamentDqAt: null, tournamentDqById: null },
      });
      return {
        participant,
        matches: [],
        removedMatches: [],
        completedPoolIds: [],
        completedStages: [],
        tournamentCompleted: false,
        reopenedPoolIds: [],
        reopenedStages: [],
        tournamentReopened: false,
      };
    }
    const loaded = bracketSegment(seq, index);
    if (loaded.nextStarted) {
      throw new RuleViolationError(
        "LATER_STAGE_STARTED",
        "The next Stage has already started, so this DQ can't be undone.",
      );
    }
    const seed = loaded.seeds.seedOf(participantId);
    const impact = undoImpact(loaded, participantId);

    // Everything from here on sees the Participant as no longer marked. Which Matches a result reached
    // depends only on results, not on who is marked, so impact.clears is what clearResults clears.
    const bracket: LoadedBracket = {
      ...loaded,
      sequence: withoutDq(loaded.sequence, participantId),
      running: {
        ...loaded.running,
        dqFromTournament: loaded.running.dqFromTournament.filter((s) => s !== seed),
      },
    };
    const own = impact.matches.map((m) => toMatchState(m, bracket.seeds).position);
    const correction = clearResults(bracket.running, bracket.matches, own);
    if (correction.status === "rejected") {
      if (correction.code === "laterStageStarted") {
        throw new RuleViolationError("LATER_STAGE_STARTED", correction.message);
      }
      throw new Error(`The engine refused to undo DQ from the Tournament: ${correction.message}`);
    }
    requireConfirmed(impact.clears, confirmedClears);

    const participant = await tx.participant.update({
      where: { id: participantId },
      data: { tournamentDqAt: null, tournamentDqById: null },
    });
    const before = tournamentProgress(bracket.running, bracket.matches);
    const { written, removed } = await saveCorrection(tx, bracket, correction);
    const after = tournamentProgress(bracket.running, correction.matches);
    const completion = await saveCompletion(tx, bracket, before, after, correction.matches);
    const reopening = await saveReopening(tx, bracket, before, after);
    return { participant, matches: written, removedMatches: removed, ...completion, ...reopening };
  });
  await publishAfterCommit(publisher, undoDqFromTournamentEvents(tournamentId, result));
  return result;
}

/**
 * Undo DQ from the Tournament in a round robin Stage (round-robin spec §4.4): the Participant's
 * DQ-decided Matches go back to Ready, which reopens a Pool that was complete, and with it a round
 * robin-only Stage and Tournament. Nothing else depends on them, so no other Match is cleared and
 * nothing needs confirming. Refused once the next Stage has started (LATER_STAGE_STARTED).
 */
async function undoRoundRobinDq(
  tx: Tx,
  loaded: LoadedRoundRobin,
  participantId: string,
): Promise<UndoDqFromTournamentResult> {
  const impact = roundRobinUndoImpact(loaded, participantId);
  // Everything from here on sees the Participant as no longer marked.
  const seed = loaded.seeds.seedOf(participantId);
  const roundRobin: LoadedRoundRobin = {
    ...loaded,
    sequence: withoutDq(loaded.sequence, participantId),
    stage: { ...loaded.stage, dqFromTournament: loaded.stage.dqFromTournament.filter((s) => s !== seed) },
  };
  const correction = clearRoundRobinResults(
    roundRobin.stage,
    roundRobin.matches,
    impact.matches.map((m) => roundRobinPositionOf(loaded, m)),
    { laterStageStarted: loaded.laterStageStarted },
  );
  if (correction.status === "rejected") {
    if (correction.code === "laterStageStarted") {
      throw new RuleViolationError("LATER_STAGE_STARTED", correction.message);
    }
    throw new Error(`The engine refused to undo DQ from the Tournament: ${correction.message}`);
  }
  const participant = await tx.participant.update({
    where: { id: participantId },
    data: { tournamentDqAt: null, tournamentDqById: null },
  });
  const written = await saveRoundRobin(tx, roundRobin, correction);
  const completion = await saveRoundRobinCompletion(tx, roundRobin, roundRobin.matches, correction.matches);
  return { participant, matches: written, removedMatches: [], ...completion };
}

/**
 * A round robin Participant's DQ-decided Matches, as for the elimination Undo, in schedule order.
 * Nothing later depends on them, so `clears` is empty. Once the next Stage has started they are
 * `blockedBy`, since clearing them would change a Finish.
 */
function roundRobinUndoImpact(
  loaded: LoadedRoundRobin,
  participantId: string,
): Pick<UndoDqFromTournamentPreview, "matches" | "clears" | "blockedBy"> {
  const poolOrder = new Map(loaded.poolIds.map((id, i) => [id, i]));
  const matches = [...loaded.rows.values()]
    .filter(
      (m) =>
        m.status === "COMPLETED" &&
        m.outcome === "DQ" &&
        m.dqParticipantId === participantId &&
        m.reportedById === null,
    )
    .sort(
      (a, b) =>
        poolOrder.get(a.poolId)! - poolOrder.get(b.poolId)! || a.round - b.round || a.position - b.position,
    );
  return { matches, clears: [], blockedBy: loaded.laterStageStarted ? matches : [] };
}

/** The sequence as it is once `participantId` is no longer DQ'd from the Tournament. */
function withoutDq(seq: LoadedSequence, participantId: string): LoadedSequence {
  const seed = seq.tournamentSeeds.seedOf(participantId);
  return {
    ...seq,
    run: { ...seq.run, dqFromTournament: seq.run.dqFromTournament.filter((s) => s !== seed) },
  };
}

const noCompletion = {
  completedPoolIds: [],
  completedStages: [],
  tournamentCompleted: false,
};

async function findParticipant(tx: Tx, tournamentId: string, participantId: string): Promise<Participant> {
  const participant = await tx.participant.findFirst({ where: { id: participantId, tournamentId } });
  if (!participant) throw new NotFoundError("Participant", participantId);
  return participant;
}

/** The Participant, who has to be DQ'd from the Tournament (NOT_DQ_FROM_TOURNAMENT otherwise). */
async function findMarkedParticipant(
  tx: Tx,
  tournamentId: string,
  participantId: string,
): Promise<Participant> {
  const participant = await findParticipant(tx, tournamentId, participantId);
  if (participant.tournamentDqAt === null) {
    throw new RuleViolationError(
      "NOT_DQ_FROM_TOURNAMENT",
      `${participant.entryName} isn't DQ'd from the Tournament, so there's nothing to undo`,
    );
  }
  return participant;
}

/**
 * The Participant's DQ-decided Matches (Completed as a DQ loss for them, with no reportedBy, so by
 * DQ from the Tournament rather than by an Organizer), and the later Matches clearing them would
 * clear, all in Bracket order.
 */
function undoImpact(
  bracket: LoadedBracket,
  participantId: string,
): Pick<UndoDqFromTournamentPreview, "matches" | "clears" | "blockedBy"> {
  const order = bracketOrder(bracket);
  const byOrder = (a: Match, b: Match) =>
    order.get(positionKey(positionOf(bracket, a)))! - order.get(positionKey(positionOf(bracket, b)))!;

  const matches = [...bracket.rows.values()]
    .filter(
      (m) =>
        m.status === "COMPLETED" &&
        m.outcome === "DQ" &&
        m.dqParticipantId === participantId &&
        m.reportedById === null,
    )
    .sort(byOrder);
  const own = new Set(matches.map((m) => m.id));
  const clears = new Map<string, Match>();
  const blockedBy = new Map<string, Match>();
  for (const match of matches) {
    const impact = impactOf(bracket, match);
    for (const row of impact.clears) if (!own.has(row.id)) clears.set(row.id, row);
    for (const row of impact.blockedBy) blockedBy.set(row.id, row);
  }
  return {
    matches,
    clears: [...clears.values()].sort(byOrder),
    blockedBy: [...blockedBy.values()].sort(byOrder),
  };
}

const positionOf = (bracket: LoadedBracket, match: Match) => toMatchState(match, bracket.seeds).position;

/** Each Match's place in Bracket order (Winners Bracket, Losers Bracket, Grand Finals, Reset), by positionKey. */
function bracketOrder(bracket: LoadedBracket): Map<string, number> {
  const { matches, grandFinalsReset } = bracket.running.layout;
  const positions = [
    ...matches.map((m) => m.position),
    ...(grandFinalsReset ? [grandFinalsReset.position] : []),
  ];
  return new Map(positions.map((p, i) => [positionKey(p), i]));
}
