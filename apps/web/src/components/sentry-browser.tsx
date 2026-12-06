"use client";

import * as Sentry from "@sentry/nextjs";
import { SENTRY_DATA_COLLECTION, scrubEvent, type SentryConfig } from "@tournamentarc/shared";

let started = false;

/**
 * Starts Sentry in the browser. The settings come from the server (the root layout reads them per
 * request, like REALTIME_URL), so the browser DSN is not baked into the build and one image serves
 * staging and production. Rendered only when SENTRY_DSN is set, so otherwise nothing loads or sends.
 */
export function SentryBrowser({ config }: { config: SentryConfig }) {
  if (!started) {
    started = true;
    Sentry.init({
      ...config,
      dataCollection: SENTRY_DATA_COLLECTION,
      tracesSampleRate: 0,
      beforeSend: scrubEvent,
    });
  }
  return null;
}
