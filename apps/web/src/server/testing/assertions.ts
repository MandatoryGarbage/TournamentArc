import { expect } from "vitest";
import { RuleViolationError, type Rule } from "../errors";

/** Asserts the operation failed because it would break `rule`. */
export async function expectRuleViolation(operation: Promise<unknown>, rule: Rule): Promise<void> {
  const error: unknown = await operation.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(RuleViolationError);
  expect((error as RuleViolationError).rule).toBe(rule);
}
