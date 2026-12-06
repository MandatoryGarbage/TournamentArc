import { sentryConfig, type SentryConfig } from "@tournamentarc/shared";

/**
 * Sentry's settings, read from the environment when called (not at build time). Each variable is
 * named in full so it also works in the edge runtime. Undefined when `SENTRY_DSN` is unset: Sentry
 * stays off.
 */
export function readSentryConfig(): SentryConfig | undefined {
  return sentryConfig({
    SENTRY_DSN: process.env.SENTRY_DSN,
    SENTRY_ENVIRONMENT: process.env.SENTRY_ENVIRONMENT,
    SENTRY_RELEASE: process.env.SENTRY_RELEASE,
    RAILWAY_GIT_COMMIT_SHA: process.env.RAILWAY_GIT_COMMIT_SHA,
    GIT_COMMIT_SHA: process.env.GIT_COMMIT_SHA,
    NODE_ENV: process.env.NODE_ENV,
  });
}
