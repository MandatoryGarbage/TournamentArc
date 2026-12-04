import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import {
  E2E_AUTH_SECRET,
  REALTIME_PORT,
  REALTIME_URL,
  REDIS_URL,
  WEB_ORIGIN,
  WEB_PORT,
  e2eDatabaseUrl,
} from "./e2e/env";

// End-to-end tests (README "End-to-end tests"): a real browser against `next dev` on :3100 and the
// realtime service on :4100, backed by the `<database>_e2e` Postgres database (see e2e/env.ts) and
// the Redis from docker-compose. Run `pnpm db:up` first, then `pnpm --filter @tournamentarc/web test:e2e`.
// Servers already running on those ports are reused, except in CI.

const databaseUrl = e2eDatabaseUrl();

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL: WEB_ORIGIN,
    trace: "on-first-retry",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      name: "web",
      command: `pnpm exec next dev --port ${WEB_PORT}`,
      cwd: import.meta.dirname,
      // A port check, not a URL: pages need the database, which global setup creates after this starts.
      port: WEB_PORT,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      stdout: "pipe",
      env: {
        // Environment wins over the root .env, which Next also reads (next.config.ts).
        DATABASE_URL: databaseUrl,
        REDIS_URL,
        BETTER_AUTH_URL: WEB_ORIGIN,
        BETTER_AUTH_SECRET: E2E_AUTH_SECRET,
        DISCORD_CLIENT_ID: "e2e-discord-client-id",
        DISCORD_CLIENT_SECRET: "e2e-discord-client-secret",
        DEV_ALLOWED_ORIGINS: "",
        NEXT_PUBLIC_REALTIME_URL: REALTIME_URL,
        // Its own build directory, so it can run next to a developer's `pnpm dev`.
        NEXT_DIST_DIR: ".next-e2e",
      },
    },
    {
      name: "realtime",
      command: "pnpm exec tsx src/index.ts",
      cwd: path.resolve(import.meta.dirname, "../realtime"),
      url: `${REALTIME_URL}/health`,
      reuseExistingServer: !process.env.CI,
      stdout: "pipe",
      env: {
        REALTIME_PORT: String(REALTIME_PORT),
        REDIS_URL,
        WEB_ORIGIN,
        DEV_ALLOWED_ORIGINS: "",
      },
    },
  ],
});
