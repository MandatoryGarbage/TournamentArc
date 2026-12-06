import * as Sentry from "@sentry/node";
import { SENTRY_DATA_COLLECTION, scrubEvent, sentryConfig } from "@tournamentarc/shared";

/**
 * Starts error tracking when `SENTRY_DSN` is set; otherwise does nothing and sends nothing. Settings
 * are read from the environment when the service starts, so one image serves every environment.
 * Uncaught exceptions and unhandled rejections are reported by the SDK's default integrations.
 */
export function startSentry(env: Record<string, string | undefined> = process.env): boolean {
  const config = sentryConfig(env);
  if (!config) return false;
  Sentry.init({
    ...config,
    dataCollection: SENTRY_DATA_COLLECTION,
    tracesSampleRate: 0,
    beforeSend: scrubEvent,
  });
  return true;
}
