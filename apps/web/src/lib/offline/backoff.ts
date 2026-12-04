// Retry delays for sending the queue (ui-core §6.9 "Sending": a retry on a backoff timer is the
// fallback when neither the Live indicator nor the browser's `online` event fires).

export const BACKOFF_BASE_MS = 2_000;
export const BACKOFF_MAX_MS = 60_000;

/**
 * The wait before retry number `attempt` (from 0): 2s, 4s, 8s … capped at 60s. `jitter` returns a
 * number in [0, 1) and spreads the result over 50%–100% of the delay, so several devices that lost
 * the connection together don't all retry at once.
 */
export function retryDelay(attempt: number, jitter: () => number = Math.random): number {
  const steps = Math.max(0, Math.floor(attempt));
  const delay = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.min(steps, 16));
  return Math.round(delay * (0.5 + 0.5 * jitter()));
}
