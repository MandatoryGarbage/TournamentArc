// Error tracking (ADR-0004). Both apps read the same variables when they start, not when they are
// built, so one image serves staging and production.

export interface SentryConfig {
  dsn: string;
  /** `staging` or `production`. */
  environment: string;
  /** The commit SHA the running image was built from, when known. */
  release: string | undefined;
}

type Env = Record<string, string | undefined>;

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * What to start Sentry with, or undefined to leave it off entirely. Without `SENTRY_DSN` (local
 * development, tests, CI) nothing is initialised and nothing is sent.
 *
 * `SENTRY_RELEASE` names the release; hosts that expose the commit SHA are used when it is unset
 * (`RAILWAY_GIT_COMMIT_SHA` on Railway, `GIT_COMMIT_SHA`).
 */
export function sentryConfig(env: Env): SentryConfig | undefined {
  const dsn = clean(env.SENTRY_DSN);
  if (!dsn) return undefined;
  return {
    dsn,
    environment: clean(env.SENTRY_ENVIRONMENT) ?? clean(env.NODE_ENV) ?? "development",
    release: clean(env.SENTRY_RELEASE) ?? clean(env.RAILWAY_GIT_COMMIT_SHA) ?? clean(env.GIT_COMMIT_SHA),
  };
}

/** The slice of a Sentry event that can carry personal data. */
interface ScrubbableEvent {
  request?: {
    data?: unknown;
    cookies?: unknown;
    query_string?: unknown;
    headers?: Record<string, unknown>;
  };
  user?: { ip_address?: unknown; [key: string]: unknown };
}

const SENSITIVE_HEADERS = ["cookie", "set-cookie", "authorization", "x-forwarded-for", "x-real-ip"];

/**
 * Removes request bodies, cookies, auth headers and IP addresses from an event before it is sent.
 * `sendDefaultPii: false` already keeps the SDK from adding most of these; this is the second line.
 */
export function scrubEvent<T extends ScrubbableEvent>(event: T): T {
  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    if (event.request.headers) {
      for (const name of Object.keys(event.request.headers)) {
        if (SENSITIVE_HEADERS.includes(name.toLowerCase())) delete event.request.headers[name];
      }
    }
  }
  if (event.user) delete event.user.ip_address;
  return event;
}

/**
 * What the SDK may collect on its own: nothing personal. This is `sendDefaultPii: false` in the
 * Sentry v11 SDK's terms (the option was replaced by `dataCollection`): no user info, cookies,
 * headers, request or response bodies, or query strings.
 */
export const SENTRY_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [] as never[],
  urlQueryParams: false,
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
} as const;
