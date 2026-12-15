import { startStage as engineStartStage, type StageProblem } from "@tournamentarc/bracket-engine";
import type { BracketSide, Match, Stage } from "@tournamentarc/db";
import { startStageInput, type StartStageInput } from "@tournamentarc/shared";
import { poolIdOf, positionKey, saveProgression, toMatchColumns } from "./bracket-state";
import { syncPlacements } from "./placements";
import { bracketSegment, loadSequence, roundRobinSegment, segmentIndexOfStage } from "./sequence-state";
import {
  NotFoundError,
  RuleViolationError,
  StagesBlockedError,
  StageWarningsNotAcceptedError,
} from "./errors";
import {
  livePublisher,
  publishAfterCommit,
  startStageEvents,
  type LiveUpdatePublisher,
} from "./live-updates";
import { publishEventOfTournament } from "./event-operation";
import { lockTournament, parseInput, type Db, type Tx } from "./operation";
import { createRoundRobinMatches, planRoundRobinMatches } from "./start-round-robin";
import type { LoadedSequence } from "./sequence-state";
import type { SegmentMatches } from "@tournamentarc/bracket-engine";

export interface StartStageResult {
  stage: Stage;
  /** The Matches the Stage starts with, in Bracket order. Never one against a Bye. */
  matches: Match[];
  /** Stage 1 only: the warnings the Admin accepted with `acceptWarnings`. Empty otherwise. */
  acceptedWarnings: StageProblem[];
}

const previousStageNotCompleted = (position: number) =>
  new RuleViolationError(
    "PREVIOUS_STAGE_NOT_COMPLETED",
    `Stage ${position - 1} has to be Completed before Stage ${position} starts`,
  );

/** A Match that would be Ready as soon as a Stage started. */
export interface ReadyAtStart {
  poolId: string;
  /** The Bracket it's in (its first Stage), `null` for a round robin Match. */
  bracketId: string | null;
  side: BracketSide;
  round: number;
  position: number;
  participantAId: string;
  participantBId: string;
  firstTo: number;
}

/** What starting a Stage would do, worked out and checked without writing anything. */
export interface StartPlan {
  stage: Stage;
  acceptedWarnings: StageProblem[];
  ready: ReadyAtStart[];
  /** Creates the Stage's Matches. */
  createMatches(): Promise<Match[]>;
  /** Set when every Match of the round robin Stage is Completed as it starts: it completes at once. */
  completes: { sequence: LoadedSequence; segment: number; matches: SegmentMatches } | null;
}

/**
 * The checks of Start Stage (below) for a Stage of the Tournament, and the Matches it would create.
 * Writes nothing, and doesn't check who's asking: the caller does.
 */
export async function planStart(
  tx: Tx,
  tournamentId: string,
  stage: Stage,
  acceptWarnings: boolean,
): Promise<StartPlan> {
  if (stage.status !== "DRAFT") {
    throw new RuleViolationError("STAGE_NOT_DRAFT", `${stage.name} has already started`);
  }
  if (stage.position > 1) {
    const previous = await tx.stage.findUniqueOrThrow({
      where: { tournamentId_position: { tournamentId, position: stage.position - 1 } },
      select: { status: true },
    });
    if (previous.status !== "COMPLETED") throw previousStageNotCompleted(stage.position);
  }

  // The layout reruns the Stage checks for the actual Participants.
  const seq = await loadSequence(tx, tournamentId);
  let acceptedWarnings: StageProblem[] = [];
  if (stage.position === 1) {
    // Only Stage 1 needs Seeds and the checks; later Stages start from what Stage 1 locked.
    const unseeded = seq.participants.filter((p) => !p.seeded);
    if (unseeded.length > 0) {
      throw new RuleViolationError(
        "PARTICIPANTS_UNSEEDED",
        `Every Participant needs a Seed before the first Stage starts: ${unseeded.map((p) => p.entryName).join(", ")} ${unseeded.length === 1 ? "has" : "have"} none`,
      );
    }
    if (seq.status === "blocked") throw new StagesBlockedError(seq.blocked, seq.warnings);
    if (seq.warnings.length > 0 && !acceptWarnings) throw new StageWarningsNotAcceptedError(seq.warnings);
    acceptedWarnings = seq.warnings;
  }
  // Stage definitions and Participants are locked once Stage 1 starts, so they still pass.
  if (seq.status === "blocked") throw new Error(`Started Tournament ${tournamentId} can't be laid out`);

  const index = segmentIndexOfStage(seq, stage.position);
  const segment = seq.resolved[index]!;
  // The Stage before is Completed, so who is in this one is known.
  if (segment.status !== "known") throw previousStageNotCompleted(stage.position);

  if (segment.layout.kind === "roundRobin") {
    // Every Match of every Pool is created at once. Entry Seeds from the Stage before are worked out here.
    const loaded = roundRobinSegment(seq, index);
    const { data, complete, states } = planRoundRobinMatches(loaded);
    return {
      stage,
      acceptedWarnings,
      ready: data
        .filter((m) => m.status === "READY")
        .map((m) => ({
          poolId: m.poolId,
          bracketId: null,
          side: m.side as BracketSide,
          round: m.round,
          position: m.position,
          participantAId: m.participantAId!,
          participantBId: m.participantBId!,
          firstTo: m.firstTo,
        })),
      createMatches: () => createRoundRobinMatches(tx, stage.id, data),
      completes: complete ? { sequence: seq, segment: index, matches: states } : null,
    };
  }

  const bracket = bracketSegment(seq, index);
  const progression = engineStartStage(
    bracket.running,
    bracket.matches,
    segment.layout.stages.indexOf(stage.position) + 1,
  );
  if (progression.status === "rejected") {
    // The stored Stage statuses agreed, so the stored Matches disagree with them.
    if (progression.code === "previousStageNotComplete") throw previousStageNotCompleted(stage.position);
    throw new Error(`The engine refused to start ${stage.name}: ${progression.message}`);
  }
  const created = new Set(progression.created.map(positionKey));
  return {
    stage,
    acceptedWarnings,
    // A Match against a vacant Entry Seed completes at once, so it's never Ready.
    ready: progression.matches
      .filter((m) => m.status === "ready" && created.has(positionKey(m.position)))
      .map((m) => {
        const columns = toMatchColumns(m, bracket.seeds);
        return {
          poolId: poolIdOf(bracket, m.position),
          bracketId: bracket.bracketId,
          side: columns.side,
          round: columns.round,
          position: columns.position,
          participantAId: columns.participantAId!,
          participantBId: columns.participantBId!,
          firstTo: columns.firstTo,
        };
      }),
    createMatches: () => saveProgression(tx, bracket, progression),
    completes: null,
  };
}

/**
 * Starts the planned Stage, and the Tournament with its first one. The caller holds the Tournament
 * lock and has checked the acting User may start it.
 */
export async function applyStart(tx: Tx, actingUserId: string, plan: StartPlan): Promise<StartStageResult> {
  const { stage, acceptedWarnings } = plan;
  const tournamentId = stage.tournamentId;
  const matches = await plan.createMatches();
  const started = await tx.stage.update({
    where: { id: stage.id },
    data: {
      status: plan.completes ? "COMPLETED" : "STARTED",
      startedAt: new Date(),
      startedById: actingUserId,
    },
  });
  if (plan.completes) {
    // Only the last Stage can take the Tournament with it.
    const { sequence, segment } = plan.completes;
    if (segment === sequence.layout.segments.length - 1) {
      await tx.tournament.update({ where: { id: tournamentId }, data: { status: "COMPLETED" } });
    }
    await syncPlacements(tx, sequence, segment, plan.completes.matches);
  }
  if (stage.position === 1) {
    // Starting the Tournament publishes it (ui-core spec §5.3). It also
    // closes registration for good: the Participants are locked now (registration spec §3.1).
    await tx.tournament.update({
      where: { id: tournamentId },
      data: { status: "STARTED", published: true, checkInOpen: false, registrationOpen: false },
    });
    // And its Event, if it's in one (docs/specs/events.md §2.3).
    await publishEventOfTournament(tx, tournamentId);
  }
  return { stage: started, matches, acceptedWarnings };
}

/**
 * Admin only. Starts a Stage (spec §4.2): creates every Match in its Rounds, moves Participants
 * facing a Bye straight on, and makes every Match with both Participants known Ready. In later
 * Stages each Qualifier starts in the Bracket slot they qualified into, with no re-seeding.
 *
 * The Stage has to be in Draft, and the Stage before it Completed. Stage 1 also needs every
 * Participant seeded and the Stage checks (spec §4.1) to pass for the actual Participants: blocked
 * problems are rejected with StagesBlockedError, and warnings with StageWarningsNotAcceptedError
 * unless the Admin passes `acceptWarnings`. Starting Stage 1 starts the Tournament, which locks its
 * Participants, Seeds and Stage definitions, since every setup operation needs the Tournament in Draft.
 * It also publishes the Tournament (an Admin can Unpublish it again, which pauses its results), and ends check-in (registration
 * spec §6.1). Participants who haven't checked in never block the start: the setup page's `checkIn` warns.
 *
 * A Stage can be round robin or elimination, in any order (stage-sequences spec §5). A round robin Stage creates
 * every Match of every Pool, all Ready (start-round-robin.ts). A Stage that follows a hand-over works out
 * the Entry Seeds from the Stage before, which is Completed, and is laid out from them: a Bracket's first
 * Stage with the usual Seed order and Byes, or round robin Pools by snaking. A vacant Entry Seed (a
 * Participant DQ'd from the Tournament who would have qualified) is a Bye in a Bracket, and left out of a
 * Pool. A Participant DQ'd from the Tournament who still enters loses by DQ at once. A Stage inside a
 * Bracket starts as before: see sequence-state.ts.
 *
 * After commit, publishes `stage.started` and a `match.updated` for each of its Matches.
 *
 * Recording a result in a Stage that's ready to start also starts it, for an Organizer too: see
 * report-unstarted.ts.
 */
export async function startStage(
  db: Db,
  actingUserId: string,
  input: StartStageInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<StartStageResult> {
  const { tournamentId, stageId, acceptWarnings } = parseInput(startStageInput, input);

  const result = await db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ADMIN");

    const stage = await tx.stage.findFirst({ where: { id: stageId, tournamentId } });
    if (!stage) throw new NotFoundError("Stage", stageId);
    return applyStart(tx, actingUserId, await planStart(tx, tournamentId, stage, acceptWarnings));
  });
  await publishAfterCommit(publisher, startStageEvents(tournamentId, result));
  return result;
}
