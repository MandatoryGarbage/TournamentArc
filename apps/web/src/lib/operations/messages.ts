import type { OperationFailure } from "./result";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The message a screen shows when an operation doesn't go through. A screen can show more where it
 * has room (the Matches a correction clears, each Stage problem), but this is always enough on its own.
 *
 * A RuleViolationError's message is written on the server in the glossary's terms and names what's
 * involved ("Alice is already DQ'd from the Tournament"), so it's shown as it is.
 */
const megabytes = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);

export function failureMessage(failure: OperationFailure): string {
  switch (failure.kind) {
    case "InvalidInputError":
      return "Some of what you entered isn't valid. Check it and try again.";
    case "NotFoundError":
      return `This ${failure.entity} doesn't exist any more. Reload the page.`;
    case "SignedOutError":
      return "You're signed out. Sign in and try again.";
    case "ForbiddenError":
      return failure.required === "ADMIN"
        ? "Only an Admin of this Tournament can do this."
        : "Only an Organizer or Admin of this Tournament can do this.";
    case "EventForbiddenError":
      return failure.required === "EVENT_ADMIN"
        ? "Only an Event Admin of this Event can do this."
        : "Only an Event Organizer or Event Admin of this Event can do this.";
    case "StaleMatchVersionError":
      return "This Match has changed since you opened it, most likely because another Organizer got there first. Check it and decide again.";
    case "RuleViolationError":
    case "LocalRejection":
      return failure.message;
    case "WinnerChangeNotConfirmedError":
      return `Changing the winner clears ${plural(failure.clears.length, "later Match", "later Matches")}. Check them and confirm to go ahead.`;
    case "StagesBlockedError":
      return `The Stages would be blocked: ${failure.problems.map((p) => p.message).join("; ")}`;
    case "StageWarningsNotAcceptedError":
      return `Accept the Stages' warnings to go ahead: ${failure.warnings.map((w) => w.message).join("; ")}`;
    case "SlugTakenError":
      return `Another ${failure.entity} already uses "${failure.slug}". Try "${failure.suggestion}" or pick another.`;
    case "TitleExistsError":
      return `"${failure.title.name}" already exists as a Title. Pick it from the list instead.`;
    case "StaffInviteUnusableError":
      return {
        NOT_FOUND:
          "This invite link doesn't work. Check you copied all of it, or ask an Admin for a new one.",
        USED: "This invite has already been used. Ask an Admin for a new one.",
        EXPIRED: "This invite has expired. Ask an Admin for a new one.",
        REVOKED: "This invite was revoked. Ask an Admin for a new one.",
      }[failure.reason];
    case "UnexpectedError":
      return "Something went wrong on our side. Try again.";
    case "ImageTooLargeError":
      return `That image is ${megabytes(failure.bytes)} MB. The limit is ${failure.limit / 1024 / 1024} MB.`;
    case "NetworkError":
      return "Couldn't reach the server. Check your connection and try again.";
    case "TimeoutError":
      return "The server didn't answer in time, so this may not have saved. Check your connection and try again.";
  }
}
