import type { StageProblem } from "@tournamentarc/bracket-engine";
import type { EventStaffRole, Match, Role } from "@tournamentarc/db";
import type { Entity, Rule, StaffInviteUnusableReason } from "@/server/errors";

/** Which check refused a report on this device. */
export type LocalRejectionReason =
  /** The Score isn't valid for the Match. */
  | "invalidScore"
  /** The DQ'd Participant isn't in the Match. */
  | "notInMatch"
  /** The Match isn't Ready on this device's projection, or changed since the report was queued. */
  | "notReady"
  /** An earlier Queued report it depends on has a Conflict. */
  | "blocked"
  /** The snapshot isn't loaded yet. */
  | "notLoaded";

/**
 * Why an operation didn't go through, as plain data that can cross from a Server Action to the
 * browser. One kind for each `OperationError` subclass in `src/server/errors.ts`, keeping the fields
 * a screen needs to react (the Rule, the Matches a correction would clear, the Stage problems), plus
 * three the server can't send: an unexpected server error, and the request failing or timing out.
 */
export type OperationFailure =
  | { kind: "InvalidInputError"; issues: { path: string; message: string }[] }
  | { kind: "NotFoundError"; entity: Entity; id: string }
  | { kind: "SignedOutError" }
  | { kind: "ForbiddenError"; required: Role }
  | { kind: "EventForbiddenError"; required: EventStaffRole }
  | { kind: "StaleMatchVersionError"; matchId: string; currentVersion: number }
  | { kind: "RuleViolationError"; rule: Rule; message: string }
  | { kind: "WinnerChangeNotConfirmedError"; rule: "WINNER_CHANGE_NOT_CONFIRMED"; clears: Match[] }
  | {
      kind: "StagesBlockedError";
      rule: "STAGES_BLOCKED";
      problems: StageProblem[];
      warnings: StageProblem[];
    }
  | { kind: "StageWarningsNotAcceptedError"; rule: "STAGE_WARNINGS_NOT_ACCEPTED"; warnings: StageProblem[] }
  | {
      kind: "SlugTakenError";
      rule: "SLUG_TAKEN";
      slug: string;
      suggestion: string;
      entity: "Tournament" | "Event";
    }
  | { kind: "TitleExistsError"; rule: "TITLE_EXISTS"; title: { id: string; name: string } }
  | { kind: "StaffInviteUnusableError"; reason: StaffInviteUnusableReason }
  /** Anything that isn't an OperationError: a bug or an infrastructure failure, logged on the server. */
  | { kind: "UnexpectedError" }
  /** A picture over the upload limit, refused in the browser before it was sent (see `uploadImageFile`). */
  | { kind: "ImageTooLargeError"; bytes: number; limit: number }
  /**
   * Offline reporting refused a report on this device, before it was queued or sent (ui-core §6.9
   * "Entering reports"). Not a server rule, so it carries no server `Rule` code: `reason` says which
   * check failed and `message` is what the Organizer is shown.
   */
  | { kind: "LocalRejection"; reason: LocalRejectionReason; message: string }
  /** The request didn't complete, for example because the device is offline. */
  | { kind: "NetworkError" }
  /** No answer within the timeout. The save may still have happened. */
  | { kind: "TimeoutError" };

/** What every Server Action returns: the operation's value once the server has confirmed it, or why not. */
export type ActionResult<T> = { ok: true; value: T } | { ok: false; error: OperationFailure };
