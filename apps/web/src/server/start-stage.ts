import { startStage as engineStartStage, type StageProblem } from "@tournamentarc/bracket-engine";
import type { Match, Stage } from "@tournamentarc/db";
import { startStageInput, type StartStageInput } from "@tournamentarc/shared";
import { loadBracket, saveProgression } from "./bracket-state";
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
import { lockTournament, parseInput, type Db } from "./operation";
import { createRoundRobinMatches } from "./start-round-robin";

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
    const bracket = await loadBracket(tx, tournamentId);
    let acceptedWarnings: StageProblem[] = [];
    let matches: Match[];
    if (bracket.status === "roundRobin") {
      // Only Stage 1 can be round robin, and every Match of it is created at once.
      if (stage.position !== 1) throw new Error(`Stage ${stage.position} can't be round robin`);
      ({ matches, acceptedWarnings } = await createRoundRobinMatches(
        tx,
        tournamentId,
        stage.id,
        bracket,
        acceptWarnings,
      ));
    } else {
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
      if (bracket.status === "blocked")
        throw new Error(`Started Tournament ${tournamentId} can't be laid out`);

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
      matches = await saveProgression(tx, bracket, progression);
    }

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
  });
  await publishAfterCommit(publisher, startStageEvents(tournamentId, result));
  return result;
}
