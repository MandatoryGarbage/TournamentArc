import * as Sentry from "@sentry/nextjs";
import { SENTRY_DATA_COLLECTION, scrubEvent } from "@tournamentarc/shared";
import { readSentryConfig } from "@/lib/sentry/config";

// Runs once when the server (Node.js or edge runtime) starts. Errors from server components, server
// actions, route handlers and the proxy go to Sentry only when SENTRY_DSN is set; without it
// nothing is initialised and nothing is sent. The browser side starts in components/sentry-browser.tsx.
export function register(): void {
  const config = readSentryConfig();
  if (!config) return;
  Sentry.init({
    ...config,
    dataCollection: SENTRY_DATA_COLLECTION,
    // Errors only: no performance traces.
    tracesSampleRate: 0,
    beforeSend: scrubEvent,
  });
}

export const onRequestError = Sentry.captureRequestError;
