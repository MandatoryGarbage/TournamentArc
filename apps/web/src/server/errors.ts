import type { StageProblem } from "@tournamentarc/bracket-engine";
import type { EventStaffRole, Match, Role } from "@tournamentarc/db";

/**
 * Every error an operation throws on purpose. Anything else is a bug or an infrastructure failure.
 * A route handler can map the subclasses to responses: 400, 404, 403 and 409 (a RuleViolationError
 * or a StaleMatchVersionError).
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

export type Entity =
  | "Tournament"
  | "Event"
  | "Title"
  | "User"
  | "Player"
  | "Participant"
  | "Staff role"
  | "Staff Invite"
  | "Stage"
  | "Pool"
  | "Match"
  | "Image";

export class NotFoundError extends OperationError {
  override name = "NotFoundError";
  constructor(
    readonly entity: Entity,
    readonly id: string,
  ) {
    super(`${entity} ${id} not found`);
  }
}

/**
 * Nobody is signed in, or their session has expired. Thrown by `requireUser()` (src/server/auth)
 * before an operation runs, so operations themselves never see it.
 */
export class SignedOutError extends OperationError {
  override name = "SignedOutError";
  constructor() {
    super("Sign in to do this");
  }
}

/** The acting User doesn't hold the Staff role the operation needs in this Tournament. */
export class ForbiddenError extends OperationError {
  override name = "ForbiddenError";
  constructor(readonly required: Role) {
    super(required === "ADMIN" ? "Only an Admin can do this" : "Only an Organizer or Admin can do this");
  }
}

/**
 * The acting User doesn't hold the Event role the operation needs in this Event (docs/specs/events.md
 * §2.5). Also thrown for an Event that doesn't exist, or one that's been deleted, so a User can't tell
 * which Event ids exist.
 */
export class EventForbiddenError extends OperationError {
  override name = "EventForbiddenError";
  constructor(readonly required: EventStaffRole) {
    super(
      required === "EVENT_ADMIN"
        ? "Only an Event Admin can do this"
        : "Only an Event Organizer or Event Admin can do this",
    );
  }
}

/**
 * Optimistic locking (ADR-0001): the Match has changed since the acting User last saw it, so their
 * Call, Uncall, report, DQ or correction (including a Match it confirmed clearing) is rejected instead of being applied to a Match they haven't seen. Most
 * likely another Organizer got there first. The User should reload the Match and decide again.
 */
export class StaleMatchVersionError extends OperationError {
  override name = "StaleMatchVersionError";
  constructor(
    readonly matchId: string,
    readonly expectedVersion: number,
    readonly currentVersion: number,
  ) {
    super(
      `Match ${matchId} has changed since it was loaded (version ${expectedVersion}, now ` +
        `${currentVersion}). Reload it and try again.`,
    );
  }
}

/** A rule from docs/specs/tournament-core.md that the operation would break. */
export type Rule =
  | "TOURNAMENT_NOT_DRAFT"
  | "TOURNAMENT_NOT_STARTED"
  | "TOURNAMENT_RESET"
  | "LAST_ADMIN"
  | "LAST_EVENT_ADMIN"
  | "ALREADY_STAFF"
  | "PLAYER_ALREADY_PARTICIPANT"
  | "TOURNAMENT_LIMIT_REACHED"
  | "STAGES_BLOCKED"
  | "SEEDS_INCOMPLETE"
  | "PARTICIPANTS_UNSEEDED"
  | "STAGE_NOT_DRAFT"
  | "STAGE_SETUP_CHANGED"
  | "PREVIOUS_STAGE_NOT_COMPLETED"
  | "STAGE_WARNINGS_NOT_ACCEPTED"
  | "MATCH_NOT_READY"
  | "MATCH_NOT_IN_PROGRESS"
  | "MATCH_NOT_COMPLETED"
  | "PARTICIPANT_NOT_IN_MATCH"
  | "LATER_STAGE_STARTED"
  | "WINNER_CHANGE_NOT_CONFIRMED"
  | "ALREADY_DQ_FROM_TOURNAMENT"
  | "NOT_DQ_FROM_TOURNAMENT"
  | "INVALID_SCORE"
  | "SLUG_TAKEN"
  | "NOT_SITE_ADMIN"
  | "CREATION_LIMIT_REACHED"
  | "IMAGE_LIMIT_REACHED"
  | "IMAGE_TOO_LARGE"
  | "IMAGE_NOT_SUPPORTED"
  | "IMAGE_TOO_MANY_PIXELS"
  | "TITLE_EXISTS"
  | "TOURNAMENT_PUBLISHED"
  | "EVENT_PUBLISHED"
  | "EVENT_NOT_PUBLISHED"
  | "EVENT_TIME_ZONE_MISSING"
  | "OUTSIDE_EVENT_DATES"
  | "CHECK_IN_OFF"
  | "CHECK_IN_CLOSED"
  | "CHECK_IN_STILL_OPEN"
  | "CHECK_IN_OPEN"
  | "TOURNAMENT_NOT_STANDALONE"
  | "TOURNAMENT_NOT_PUBLISHED"
  | "REGISTRATION_CLOSED";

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
 * A winner-changing correction (spec §4.4) would clear later Matches that the Organizer hasn't
 * confirmed: no confirmation was given, or the Matches it would clear aren't the ones confirmed
 * (another result reached them since the preview). `clears` is what it would clear now, so the
 * Organizer can check them and confirm again.
 */
export class WinnerChangeNotConfirmedError extends RuleViolationError {
  override name = "WinnerChangeNotConfirmedError";
  constructor(readonly clears: readonly Match[]) {
    super(
      "WINNER_CHANGE_NOT_CONFIRMED",
      `Changing the winner clears ${clears.length} later Match${clears.length === 1 ? "" : "es"}, ` +
        `which the Organizer has to confirm first`,
    );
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

/**
 * Another Tournament (ui-core spec §4), or another Event (events spec §2.1) when `entity` says so,
 * already has the slug. `suggestion` is a free slug like it, such as `weekly-2` for `weekly`, for the
 * Admin to take or change.
 */
export class SlugTakenError extends RuleViolationError {
  override name = "SlugTakenError";
  constructor(
    readonly slug: string,
    readonly suggestion: string,
    readonly entity: "Tournament" | "Event" = "Tournament",
    /** The slug is a route of the Event's own (`manage`), not another Tournament's. */
    readonly reserved = false,
  ) {
    super(
      "SLUG_TAKEN",
      reserved
        ? `The slug "${slug}" is reserved. Try "${suggestion}".`
        : `Another ${entity} already has the slug "${slug}". Try "${suggestion}".`,
    );
  }
}

/**
 * A Title like this one already exists (ui-core spec §5.1): same name ignoring case, accents,
 * spacing and punctuation. `title` is the existing one, for the Admin to pick instead.
 */
export class TitleExistsError extends RuleViolationError {
  override name = "TitleExistsError";
  constructor(readonly title: { id: string; name: string }) {
    super("TITLE_EXISTS", `"${title.name}" already exists as a Title. Pick it from the list instead.`);
  }
}

/** Why a Staff Invite can't be accepted (or revoked) any more. */
export type StaffInviteUnusableReason = "NOT_FOUND" | "USED" | "EXPIRED" | "REVOKED";

/**
 * The Staff Invite can't be accepted (ui-core spec §5.7): no invite has that token, or it's been
 * used, has expired or was revoked. Revoke Invite throws it too, for an invite that's no longer
 * pending. The screen shows `reason` as is: the person needs a new link from an Admin.
 */
export class StaffInviteUnusableError extends OperationError {
  override name = "StaffInviteUnusableError";
  constructor(readonly reason: StaffInviteUnusableReason) {
    super(
      {
        NOT_FOUND: "This Staff Invite doesn't exist",
        USED: "This Staff Invite has already been used",
        EXPIRED: "This Staff Invite has expired",
        REVOKED: "This Staff Invite was revoked",
      }[reason],
    );
  }
}
