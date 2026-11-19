import { expect } from "vitest";
import { RuleViolationError, type Rule } from "../errors";

/** The error the operation was rejected with. Fails the test if it succeeded. */
export function rejectionOf(operation: Promise<unknown>): Promise<unknown> {
  return operation.then(
    () => expect.unreachable("the operation should have been rejected"),
    (e: unknown) => e,
  );
}

/** Asserts the operation failed because it would break `rule`. */
export async function expectRuleViolation(operation: Promise<unknown>, rule: Rule): Promise<void> {
  const error = await rejectionOf(operation);
  expect(error).toBeInstanceOf(RuleViolationError);
  expect((error as RuleViolationError).rule).toBe(rule);
}
