import { unstable_rethrow } from "next/navigation";
import {
  EventForbiddenError,
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
  OperationError,
  RuleViolationError,
  SignedOutError,
  SlugTakenError,
  StaffInviteUnusableError,
  StaleMatchVersionError,
  StagesBlockedError,
  StageWarningsNotAcceptedError,
  TitleExistsError,
  WinnerChangeNotConfirmedError,
} from "@/server/errors";
import type { ActionResult, OperationFailure } from "./result";

// How the UI calls an operation: a Server Action (a "use server" function) that wraps the operation
// in runOperation, called from a client component through useOperation.
//
// Server Actions rather than route handlers, because every caller is this app's own UI: the call is
// a typed function call with no URLs, fetch or JSON parsing to write, Next checks the Origin against
// CSRF, and the action can revalidate the pages it changes. A route handler is only worth it for a
// client outside this app, and v1 has none.
//
// Next hides a thrown error's details from the browser in production, so an action never throws an
// OperationError at the client: runOperation returns it as data instead.

/** Runs an operation and returns its value, or the OperationError it threw as an OperationFailure. */
export async function runOperation<T>(operation: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, value: await operation() };
  } catch (error) {
    if (error instanceof OperationError) return { ok: false, error: toOperationFailure(error) };
    // Let Next's own control flow (redirect(), notFound()) through.
    unstable_rethrow(error);
    console.error(error);
    return { ok: false, error: { kind: "UnexpectedError" } };
  }
}

/** Subclasses come before RuleViolationError, which they extend. */
export function toOperationFailure(error: OperationError): OperationFailure {
  if (error instanceof InvalidInputError) {
    return {
      kind: "InvalidInputError",
      issues: error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
    };
  }
  if (error instanceof NotFoundError) return { kind: "NotFoundError", entity: error.entity, id: error.id };
  if (error instanceof SignedOutError) return { kind: "SignedOutError" };
  if (error instanceof StaffInviteUnusableError) {
    return { kind: "StaffInviteUnusableError", reason: error.reason };
  }
  if (error instanceof EventForbiddenError) {
    return { kind: "EventForbiddenError", required: error.required };
  }
  if (error instanceof ForbiddenError) return { kind: "ForbiddenError", required: error.required };
  if (error instanceof StaleMatchVersionError) {
    return { kind: "StaleMatchVersionError", matchId: error.matchId, currentVersion: error.currentVersion };
  }
  if (error instanceof WinnerChangeNotConfirmedError) {
    return {
      kind: "WinnerChangeNotConfirmedError",
      rule: "WINNER_CHANGE_NOT_CONFIRMED",
      clears: [...error.clears],
    };
  }
  if (error instanceof StagesBlockedError) {
    return {
      kind: "StagesBlockedError",
      rule: "STAGES_BLOCKED",
      problems: [...error.problems],
      warnings: [...error.warnings],
    };
  }
  if (error instanceof StageWarningsNotAcceptedError) {
    return {
      kind: "StageWarningsNotAcceptedError",
      rule: "STAGE_WARNINGS_NOT_ACCEPTED",
      warnings: [...error.warnings],
    };
  }
  if (error instanceof SlugTakenError) {
    return {
      kind: "SlugTakenError",
      rule: "SLUG_TAKEN",
      slug: error.slug,
      suggestion: error.suggestion,
      entity: error.entity,
    };
  }
  if (error instanceof TitleExistsError) {
    return { kind: "TitleExistsError", rule: "TITLE_EXISTS", title: error.title };
  }
  if (error instanceof RuleViolationError) {
    return { kind: "RuleViolationError", rule: error.rule, message: error.message };
  }
  // A new OperationError subclass that isn't mapped yet (messages.test.ts catches this).
  console.error(error);
  return { kind: "UnexpectedError" };
}
