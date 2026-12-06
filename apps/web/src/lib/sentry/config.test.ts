import { scrubEvent, sentryConfig } from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";

describe("sentryConfig", () => {
  it("is off without a DSN", () => {
    expect(sentryConfig({})).toBeUndefined();
    expect(sentryConfig({ SENTRY_DSN: "  ", SENTRY_ENVIRONMENT: "production" })).toBeUndefined();
  });

  it("takes the environment and release from the variables", () => {
    expect(
      sentryConfig({
        SENTRY_DSN: "https://key@example.ingest.sentry.io/1",
        SENTRY_ENVIRONMENT: "staging",
        SENTRY_RELEASE: "abc123",
        RAILWAY_GIT_COMMIT_SHA: "ignored",
      }),
    ).toEqual({
      dsn: "https://key@example.ingest.sentry.io/1",
      environment: "staging",
      release: "abc123",
    });
  });

  it("falls back to the host's commit SHA", () => {
    const config = sentryConfig({ SENTRY_DSN: "https://k@e/1", RAILWAY_GIT_COMMIT_SHA: "def456" });
    expect(config?.release).toBe("def456");
  });
});

describe("scrubEvent", () => {
  it("drops bodies, cookies, credentials and IP addresses", () => {
    const event = scrubEvent({
      request: {
        data: { password: "x" },
        cookies: { session: "y" },
        headers: { Cookie: "a=b", Authorization: "Bearer z", "user-agent": "ua" },
      },
      user: { ip_address: "1.2.3.4", id: "u1" },
    });
    expect(event.request).toEqual({ headers: { "user-agent": "ua" } });
    expect(event.user).toEqual({ id: "u1" });
  });
});
