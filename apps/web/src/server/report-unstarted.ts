import type { Match, Role } from "@tournamentarc/db";
import {
  matchQueueInput,
  reportUnstartedResultInput,
  type MatchQueueParticipant,
  type NextStage,
  type ReportUnstartedResultInput,
} from "@tournamentarc/shared";
import { effectiveRoleOf } from "./effective-role";
import {
  NotFoundError,
  RuleViolationError,
  StagesBlockedError,
  StageWarningsNotAcceptedError,
} from "./errors";
import {
  livePublisher,
  publishAfterCommit,
  reportResultEvents,
  startStageEvents,
  type LiveUpdatePublisher,
} from "./live-updates";
import { applyReport, participantSeed, type ReportResultResult } from "./matches";
import { lockTournament, parseInput, requireStaffRole, type Db, type Tx } from "./operation";
import { roundNamer, roundNaming } from "./round-names";
import { applyStart, planStart, type StartPlan, type StartStageResult } from "./start-stage";

// Recording a result in a Stage that hasn't started (issue #274, spec §4.2): it starts the Stage and
// records the result in one transaction. Admins and Organizers can both do it, the only way an
// Organizer starts a Stage. It never accepts Stage warnings: that's left to an Admin using Start.

/** A Stage problem's message without its final full stop, to sit inside a longer sentence. */
const sentence = (message: string) => message.replace(/\.$/, "");

/** Start Stage's checks as this path applies them, with a warnings refusal that says who can act. */
async function plan(tx: Tx, tournamentId: string, stageId: string, role: Role): Promise<StartPlan> {
  const stage = await tx.stage.findFirst({ where: { id: stageId, tournamentId } });
  if (!stage) throw new NotFoundError("Stage", stageId);
  if (stage.status !== "DRAFT") {
    throw new RuleViolationError(
      "STAGE_NOT_DRAFT",
      `${stage.name} has already started, so nothing was saved. Check the Match as it is now.`,
    );
  }
  try {
    return await planStart(tx, tournamentId, stage, false);
  } catch (error) {
    if (error instanceof StageWarningsNotAcceptedError) {
      const ask =
        role === "ADMIN"
          ? "Accept them by starting it with Start in Setup."
          : "Ask an Admin to start it with Start.";
      throw new RuleViolationError(
        "STAGE_WARNINGS_NOT_ACCEPTED",
        `${stage.name} has warnings an Admin has to accept: ${error.warnings.map((w) => sentence(w.message)).join("; ")}. ${ask}`,
      );
    }
    if (error instanceof StagesBlockedError) {
      throw new RuleViolationError(
        "STAGES_BLOCKED",
        `${stage.name} can't start yet: ${error.problems.map((p) => sentence(p.message)).join("; ")}`,
      );
    }
    throw error;
  }
}

/**
 * Organizer (or Admin), read-only. The next Stage still in Draft, with the Matches that would be Ready
 * if it started now, or why a result can't start it. `null` once every Stage has started.
 */
export async function nextStage(
  db: Db,
  actingUserId: string,
  input: { tournamentId: string },
): Promise<NextStage | null> {
  const { tournamentId } = parseInput(matchQueueInput, input);
  return db.$transaction(
    async (tx) => {
      const role = await effectiveRoleOf(tx, tournamentId, actingUserId);
      requireStaffRole(role, "ORGANIZER");

      const stages = await tx.stage.findMany({
        where: { tournamentId },
        orderBy: { position: "asc" },
        include: { pools: { select: { id: true, number: true, label: true } } },
      });
      const index = stages.findIndex((s) => s.status === "DRAFT");
      const stage = stages[index];
      if (!stage) return null;
      const about = { stageId: stage.id, stageName: stage.name, stageNumber: stage.position };
      const previous = stages[index - 1];
      if (previous && previous.status !== "COMPLETED") {
        return {
          ...about,
          status: "notReady" as const,
          waiting: true,
          reason: `${stage.name} can start once ${previous.name} is Completed.`,
        };
      }

      let planned: StartPlan;
      try {
        planned = await plan(tx, tournamentId, stage.id, role!);
      } catch (error) {
        if (!(error instanceof RuleViolationError)) throw error;
        return { ...about, status: "notReady" as const, waiting: false, reason: error.message };
      }

      const tournament = await tx.tournament.findUniqueOrThrow({
        where: { id: tournamentId },
        select: { checkInOpen: true, event: { select: { name: true } } },
      });
      const participants = await tx.participant.findMany({
        where: { tournamentId },
        select: { id: true, entryName: true, seed: true, checkedInAt: true },
      });
      const byId = new Map(participants.map((p) => [p.id, p]));
      const participant = (id: string): MatchQueueParticipant => {
        const p = byId.get(id)!;
        // Everyone is seeded once Stage 1 can start.
        return { participantId: p.id, entryName: p.entryName, seed: p.seed! };
      };
      const pools = new Map(stage.pools.map((p) => [p.id, p]));
      const name = roundNamer(await roundNaming(tx, tournamentId));
      const matches = planned.ready
        .map((m) => {
          const pool = pools.get(m.poolId)!;
          return {
            poolId: m.poolId,
            poolNumber: pool.number,
            poolLabel: pool.label,
            side: m.side,
            round: m.round,
            roundName: name(m),
            position: m.position,
            firstTo: m.firstTo,
            participantA: participant(m.participantAId),
            participantB: participant(m.participantBId),
          };
        })
        // As the Match queue lists Ready Matches: earliest Round first, then by side, Pool and place.
        .sort(
          (a, b) =>
            a.round - b.round ||
            sideOrder[a.side] - sideOrder[b.side] ||
            a.poolNumber - b.poolNumber ||
            a.position - b.position,
        );
      return {
        ...about,
        status: "ready" as const,
        matches,
        eventName: tournament.event?.name ?? null,
        notCheckedIn:
          stage.position === 1 && tournament.checkInOpen
            ? participants.filter((p) => p.checkedInAt === null).length
            : 0,
        // A Stage after a hand-over starts from the Qualifiers of the Stage before (stage-sequences spec §2.2).
        fromPools:
          previous !== undefined &&
          (previous.format === "ROUND_ROBIN" ||
            stage.format === "ROUND_ROBIN" ||
            previous.format !== stage.format),
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}

const sideOrder = { WINNERS: 0, LOSERS: 1, GRAND_FINALS: 2, ROUND_ROBIN: 3 } as const;

export interface ReportUnstartedResultResult {
  started: StartStageResult;
  report: ReportResultResult;
}

/**
 * Organizer (or Admin). Starts the Stage (start-stage.ts) and records the result of one of the Matches
 * that start makes Ready, with a Score or a DQ, in one transaction: both happen or neither does.
 *
 * Rejected, saving nothing: STAGE_NOT_DRAFT if the Stage has started (another device got there first);
 * Start Stage's own refusals if it isn't ready, warnings included; STAGE_SETUP_CHANGED unless the
 * Stage still has a Match where `match` says, with the same Participants and First To; and the
 * result's own rules (INVALID_SCORE, PARTICIPANT_NOT_IN_MATCH).
 *
 * After commit, publishes what Start Stage and Report result publish.
 */
export async function reportUnstartedResult(
  db: Db,
  actingUserId: string,
  input: ReportUnstartedResultInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<ReportUnstartedResultResult> {
  const { tournamentId, stageId, match, result } = parseInput(reportUnstartedResultInput, input);
  const saved = await db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ORGANIZER");
    const role = await effectiveRoleOf(tx, tournamentId, actingUserId);
    const started = await applyStart(tx, actingUserId, await plan(tx, tournamentId, stageId, role!));

    const { poolId, side, round, position } = match;
    const row = started.matches.find(
      (m: Match) => m.poolId === poolId && m.side === side && m.round === round && m.position === position,
    );
    if (
      !row ||
      row.status !== "READY" ||
      row.participantAId !== match.participantAId ||
      row.participantBId !== match.participantBId ||
      row.firstTo !== match.firstTo
    ) {
      // Throwing rolls the start back too.
      throw new RuleViolationError(
        "STAGE_SETUP_CHANGED",
        `${started.stage.name} has changed since you opened this Match, so nothing was saved. Check the Matches and enter the result again.`,
      );
    }
    const report = await applyReport(tx, actingUserId, row, (seeds) =>
      result.outcome === "DQ"
        ? { outcome: "dq", dq: participantSeed(row, result.dqParticipantId, seeds) }
        : { outcome: "played", scoreA: result.scoreA, scoreB: result.scoreB },
    );
    return { started, report };
  });

  // The Matches the report rewrote are published once, as it left them.
  const rewritten = new Set(saved.report.matches.map((m) => m.id));
  await publishAfterCommit(publisher, [
    ...startStageEvents(tournamentId, {
      ...saved.started,
      matches: saved.started.matches.filter((m) => !rewritten.has(m.id)),
    }),
    ...reportResultEvents(tournamentId, saved.report),
  ]);
  return saved;
}
