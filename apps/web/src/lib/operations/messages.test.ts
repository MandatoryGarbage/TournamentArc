import type { StageProblem } from "@tournamentarc/bracket-engine";
import type { Match } from "@tournamentarc/db";
import { redirect } from "next/navigation";
import { describe, expect, it, vi } from "vitest";
import * as errors from "@/server/errors";
import { failureMessage } from "./messages";
import { runOperation, toOperationFailure } from "./server";

const problem = {
  code: "cutTooLarge",
  stage: 1,
  message: "Stage 1's Cut is larger than the Stage",
} as StageProblem;
const warning = {
  code: "uneven",
  stage: 1,
  message: "Pools in Stage 1 differ in size",
} as unknown as StageProblem;

/** One of each OperationError subclass, as an operation would throw it. */
const examples: errors.OperationError[] = [
  new errors.InvalidInputError([{ path: ["entryName"], message: "Required" }]),
  new errors.NotFoundError("Match", "m1"),
  new errors.ForbiddenError("ADMIN"),
  new errors.ForbiddenError("ORGANIZER"),
  new errors.StaleMatchVersionError("m1", 2, 3),
  new errors.RuleViolationError("ALREADY_DQ_FROM_TOURNAMENT", "Alice is already DQ'd from the Tournament"),
  new errors.WinnerChangeNotConfirmedError([{ id: "m2" } as Match, { id: "m3" } as Match]),
  new errors.StagesBlockedError([problem], [warning]),
  new errors.StageWarningsNotAcceptedError([warning]),
  new errors.SlugTakenError("weekly", "weekly-2"),
  new errors.SignedOutError(),
  new errors.StaffInviteUnusableError("USED"),
  new errors.StaffInviteUnusableError("NOT_FOUND"),
  new errors.StaffInviteUnusableError("EXPIRED"),
  new errors.StaffInviteUnusableError("REVOKED"),
  new errors.TitleExistsError({ id: "t1", name: "Tekken 8" }),
  new errors.EventForbiddenError("EVENT_ADMIN"),
  new errors.EventForbiddenError("EVENT_ORGANIZER"),
  new errors.SlugTakenError("fgc-monthly", "fgc-monthly-2", "Event"),
];

function isOperationErrorClass(
  value: unknown,
): value is abstract new (...args: never[]) => errors.OperationError {
  return typeof value === "function" && value.prototype instanceof errors.OperationError;
}

describe("OperationError messages", () => {
  it("has an example of every OperationError subclass in errors.ts", () => {
    const subclasses = Object.values(errors)
      .filter(isOperationErrorClass)
      .map((c) => c.name);
    expect(new Set(examples.map((e) => e.constructor.name))).toEqual(new Set(subclasses));
  });

  it.each(examples.map((e) => [e.constructor.name, e] as const))("maps %s to a message", (name, error) => {
    const failure = toOperationFailure(error);
    expect(failure.kind).toBe(name);
    const message = failureMessage(failure);
    expect(message).toBeTruthy();
    expect(message).not.toBe(failureMessage({ kind: "UnexpectedError" }));
  });

  it("says what each one means in the glossary's terms", () => {
    const messages = examples.map((e) => failureMessage(toOperationFailure(e)));
    expect(messages).toEqual([
      "Some of what you entered isn't valid. Check it and try again.",
      "This Match doesn't exist any more. Reload the page.",
      "Only an Admin of this Tournament can do this.",
      "Only an Organizer or Admin of this Tournament can do this.",
      "This Match has changed since you opened it, most likely because another Organizer got there first. Check it and decide again.",
      "Alice is already DQ'd from the Tournament",
      "Changing the winner clears 2 later Matches. Check them and confirm to go ahead.",
      "The Stages would be blocked: Stage 1's Cut is larger than the Stage",
      "Accept the Stages' warnings to go ahead: Pools in Stage 1 differ in size",
      'Another Tournament already uses "weekly". Try "weekly-2" or pick another.',
      "You're signed out. Sign in and try again.",
      "This invite has already been used. Ask an Admin for a new one.",
      "This invite link doesn't work. Check you copied all of it, or ask an Admin for a new one.",
      "This invite has expired. Ask an Admin for a new one.",
      "This invite was revoked. Ask an Admin for a new one.",
      '"Tekken 8" already exists as a Title. Pick it from the list instead.',
      "Only an Event Admin of this Event can do this.",
      "Only an Event Organizer or Event Admin of this Event can do this.",
      'Another Event already uses "fgc-monthly". Try "fgc-monthly-2" or pick another.',
    ]);
  });

  it("keeps the details a screen needs to react", () => {
    expect(toOperationFailure(examples[0]!)).toEqual({
      kind: "InvalidInputError",
      issues: [{ path: "entryName", message: "Required" }],
    });
    expect(toOperationFailure(examples[6]!)).toMatchObject({
      rule: "WINNER_CHANGE_NOT_CONFIRMED",
      clears: [{ id: "m2" }, { id: "m3" }],
    });
    expect(toOperationFailure(examples[7]!)).toMatchObject({ problems: [problem], warnings: [warning] });
    expect(toOperationFailure(examples[9]!)).toEqual({
      kind: "SlugTakenError",
      rule: "SLUG_TAKEN",
      slug: "weekly",
      suggestion: "weekly-2",
      entity: "Tournament",
    });
    expect(toOperationFailure(examples[11]!)).toEqual({ kind: "StaffInviteUnusableError", reason: "USED" });
  });

  it("has messages for failures that don't come from an OperationError", () => {
    for (const kind of ["UnexpectedError", "NetworkError", "TimeoutError"] as const) {
      expect(failureMessage({ kind })).toBeTruthy();
    }
  });
});

describe("runOperation", () => {
  it("returns the operation's value", async () => {
    await expect(runOperation(async () => 42)).resolves.toEqual({ ok: true, value: 42 });
  });

  it("returns an OperationError as a failure instead of throwing it", async () => {
    const result = await runOperation(async () => {
      throw new errors.ForbiddenError("ADMIN");
    });
    expect(result).toEqual({ ok: false, error: { kind: "ForbiddenError", required: "ADMIN" } });
  });

  it("logs any other error and returns UnexpectedError, without its details", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await runOperation(async () => {
      throw new Error("connection refused");
    });
    expect(result).toEqual({ ok: false, error: { kind: "UnexpectedError" } });
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("lets Next's redirect through", async () => {
    await expect(runOperation(async () => redirect("/elsewhere"))).rejects.toThrow();
  });
});
