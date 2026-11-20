import type { StageProblem } from "@tournamentarc/bracket-engine";
import type { Role } from "@tournamentarc/db";

/**
 * Every error an operation throws on purpose. Anything else is a bug or an infrastructure failure.
 * A route handler can map the subclasses to responses: 400, 404, 403 and 409.
 */
export abstract class OperationError extends Error {}

/** The input doesn't have the right shape, for example an empty name. */
export class InvalidInputError extends OperationError {
  override name = "InvalidInputError";
  constructor(readonly issues: readonly { path: PropertyKey[]; message: string }[]) {
    super(
      `Invalid input: ${issues.map((i) => `${i.path.map(String).join(".") || "(root)"}: ${i.message}`).join("; ")}`,
    );
  }
}

export type Entity = "Tournament" | "Title" | "User" | "Player" | "Participant" | "Staff role" | "Stage";

export class NotFoundError extends OperationError {
  override name = "NotFoundError";
  constructor(
    readonly entity: Entity,
    readonly id: string,
  ) {
    super(`${entity} ${id} not found`);
  }
}

/** The acting User doesn't hold the Staff role the operation needs in this Tournament. */
export class ForbiddenError extends OperationError {
  override name = "ForbiddenError";
  constructor(readonly required: Role) {
    super(required === "ADMIN" ? "Only an Admin can do this" : "Only an Organizer or Admin can do this");
  }
}

/** A rule from docs/specs/tournament-core.md that the operation would break. */
export type Rule =
  | "TOURNAMENT_NOT_DRAFT"
  | "LAST_ADMIN"
  | "ALREADY_STAFF"
  | "PLAYER_ALREADY_PARTICIPANT"
  | "STAGES_BLOCKED"
  | "SEEDS_INCOMPLETE"
  | "PARTICIPANTS_UNSEEDED"
  | "STAGE_NOT_DRAFT"
  | "PREVIOUS_STAGE_NOT_COMPLETED"
  | "STAGE_WARNINGS_NOT_ACCEPTED";

export class RuleViolationError extends OperationError {
  override name = "RuleViolationError";
  constructor(
    readonly rule: Rule,
    message: string,
  ) {
    super(message);
  }
}

/**
 * The change would leave the Stage definitions blocked (spec §4.1). `problems` are the ones it
 * causes. `warnings` are any the checks also gave, so the Admin sees them all at once.
 */
export class StagesBlockedError extends RuleViolationError {
  override name = "StagesBlockedError";
  constructor(
    readonly problems: readonly StageProblem[],
    readonly warnings: readonly StageProblem[] = [],
  ) {
    super("STAGES_BLOCKED", `The Stages would be blocked: ${problems.map((p) => p.message).join("; ")}`);
  }
}

/**
 * Starting Stage 1 would mean going ahead with warnings from the Stage checks (spec §4.1 rule 6)
 * that the Admin hasn't accepted. Nothing is blocked: starting again with `acceptWarnings` goes ahead.
 */
export class StageWarningsNotAcceptedError extends RuleViolationError {
  override name = "StageWarningsNotAcceptedError";
  constructor(readonly warnings: readonly StageProblem[]) {
    super(
      "STAGE_WARNINGS_NOT_ACCEPTED",
      `The Admin has to accept the Stages' warnings first: ${warnings.map((w) => w.message).join("; ")}`,
    );
  }
}
