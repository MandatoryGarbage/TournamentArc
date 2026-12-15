import { startStage as engineStartStage, type StageProblem } from "@tournamentarc/bracket-engine";
import type { BracketSide, Match, Stage } from "@tournamentarc/db";
import { startStageInput, type StartStageInput } from "@tournamentarc/shared";
import { loadBracket, poolIdOf, positionKey, saveProgression, toMatchColumns } from "./bracket-state";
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
import { isRunnableSequence, SEQUENCE_NOT_RUNNABLE_MESSAGE } from "./tournament-format";
import { createRoundRobinMatches, planRoundRobinMatches } from "./start-round-robin";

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

  // A sequence beyond the shapes the app can run is set up but can't start until #301 runs its hand-overs.
  const sequence = await tx.stage.findMany({
    where: { tournamentId },
    orderBy: { position: "asc" },
    select: { format: true },
  });
  if (!isRunnableSequence(sequence)) {
    throw new RuleViolationError("SEQUENCE_NOT_RUNNABLE", SEQUENCE_NOT_RUNNABLE_MESSAGE);
  }

  // The layout reruns the Stage checks for the actual Participants.
  const bracket = await loadBracket(tx, tournamentId);
  if (bracket.status === "roundRobin") {
    // Only Stage 1 can be round robin, and every Match of it is created at once.
    if (stage.position !== 1) throw new Error(`Stage ${stage.position} can't be round robin`);
    const { data, acceptedWarnings } = await planRoundRobinMatches(
      tx,
      tournamentId,
      stage.id,
      bracket,
      acceptWarnings,
    );
    return {
      stage,
      acceptedWarnings,
      ready: data.map((m) => ({
        poolId: m.poolId,
        side: m.side,
        round: m.round,
        position: m.position,
        participantAId: m.participantAId!,
        participantBId: m.participantBId!,
        firstTo: m.firstTo,
      })),
      createMatches: () => createRoundRobinMatches(tx, stage.id, data),
    };
  }

  let acceptedWarnings: StageProblem[] = [];
  if (stage.position === 1) {
    // Only Stage 1 needs Seeds and the checks; later Stages start from what Stage 1 locked.
    const unseeded = bracket.participants.filter((p) => !p.seeded);
    if (unseeded.length > 0) {
      throw new RuleViolationError(
        "PARTICIPANTS_UNSEEDED",
        `Every Participant needs a Seed before the first Stage starts: ${unseeded.map((p) => p.entryName).join(", ")} ${unseeded.length === 1 ? "has" : "have"} none`,
      );
    }
    if (bracket.status === "blocked") throw new StagesBlockedError(bracket.blocked, bracket.warnings);
    if (bracket.warnings.length > 0 && !acceptWarnings) {
      throw new StageWarningsNotAcceptedError(bracket.warnings);
    }
    acceptedWarnings = bracket.warnings;
  }
  // Stage definitions and Participants are locked once Stage 1 starts, so they still pass.
  if (bracket.status === "blocked") throw new Error(`Started Tournament ${tournamentId} can't be laid out`);

  // With Pools before the Bracket, its first Stage is the Tournament's second.
  const progression = engineStartStage(
    bracket.running,
    bracket.matches,
    stage.position - bracket.stageOffset,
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
    // A Match against a vacant Bracket Seed completes at once, so it's never Ready.
    ready: progression.matches
      .filter((m) => m.status === "ready" && created.has(positionKey(m.position)))
      .map((m) => {
        const columns = toMatchColumns(m, bracket.seeds);
        return {
          poolId: poolIdOf(bracket, m.position),
          side: columns.side,
          round: columns.round,
          position: columns.position,
          participantAId: columns.participantAId!,
          participantBId: columns.participantBId!,
          firstTo: columns.firstTo,
        };
      }),
    createMatches: () => saveProgression(tx, bracket, progression),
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
    data: { status: "STARTED", startedAt: new Date(), startedById: actingUserId },
  });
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
 * Stage 1 may be a round robin Stage (round-robin spec §4.1): then every Match of every Pool is created, all
 * Ready, and checked the same way by the round robin checks (start-round-robin.ts). The Stage after it, the
 * Bracket's first, starts once every Pool is Completed, and builds the Bracket from the Qualifiers by their
 * Bracket Seeds (spec §2.6): see loadBracket. A Qualifier's Match against a vacant Bracket Seed (a Participant
 * DQ'd from the Tournament in a qualifying place) is a Bye: it's never created.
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
