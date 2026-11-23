"use client";

import { useCallback, useRef, useState } from "react";
import { failureMessage } from "./messages";
import type { ActionResult, OperationFailure } from "./result";

/** How long a save can take before the UI stops waiting and offers Retry (spec §6.8). */
export const DEFAULT_TIMEOUT_MS = 15_000;

export type SaveState<T> =
  | { status: "idle" }
  | { status: "saving" }
  /** The server confirmed it. Only now may a screen show the change as done. */
  | { status: "saved"; value: T }
  | { status: "failed"; error: OperationFailure; message: string };

export interface UseOperationOptions<T> {
  timeoutMs?: number;
  /** Called once the server confirms, for example to close a panel. */
  onSaved?: (value: T) => void;
}

/**
 * Calls a Server Action and tracks its save state for one row or panel (spec §6.8):
 * "saving" until the server answers, "saved" only once it confirms, and "failed" on a rejection,
 * a network error or a timeout. It never touches the inputs, so what was entered stays put, and
 * `retry` sends the same input again.
 *
 * After a timeout the request may still finish. If it does, and nothing newer was sent, its answer
 * replaces the timeout. A retry that turns out to be a duplicate is caught by the server (most
 * operations take the Match version they were based on).
 */
export function useOperation<I, T>(
  action: (input: I) => Promise<ActionResult<T>>,
  { timeoutMs = DEFAULT_TIMEOUT_MS, onSaved }: UseOperationOptions<T> = {},
) {
  const [state, setState] = useState<SaveState<T>>({ status: "idle" });
  const latest = useRef(0);
  const lastInput = useRef<{ input: I } | null>(null);

  const fail = useCallback((error: OperationFailure) => {
    setState({ status: "failed", error, message: failureMessage(error) });
  }, []);

  const run = useCallback(
    async (input: I): Promise<ActionResult<T>> => {
      const attempt = ++latest.current;
      lastInput.current = { input };
      setState({ status: "saving" });

      const timer = setTimeout(() => {
        if (attempt === latest.current) fail({ kind: "TimeoutError" });
      }, timeoutMs);

      let result: ActionResult<T>;
      try {
        result = await action(input);
      } catch {
        // A Server Action only rejects when the request itself fails: runOperation returns every
        // server-side error as a result.
        result = { ok: false, error: { kind: "NetworkError" } };
      } finally {
        clearTimeout(timer);
      }

      if (attempt === latest.current) {
        if (result.ok) {
          setState({ status: "saved", value: result.value });
          onSaved?.(result.value);
        } else {
          fail(result.error);
        }
      }
      return result;
    },
    [action, timeoutMs, onSaved, fail],
  );

  const retry = useCallback(() => {
    if (lastInput.current) void run(lastInput.current.input);
  }, [run]);

  const reset = useCallback(() => {
    latest.current++;
    setState({ status: "idle" });
  }, []);

  return { state, run, retry, reset, saving: state.status === "saving" };
}
