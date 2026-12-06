import { existsSync } from "node:fs";
import path from "node:path";

// Where the end-to-end run lives, shared by playwright.config.ts (which starts the servers) and the
// fixtures (which write rows and sign Users in). Ports differ from `pnpm dev` (3000 and 4000), so
// both can run at once.

// E2E_WEB_PORT and E2E_REALTIME_PORT let a second worktree run its own servers beside another run.
export const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3100);
export const REALTIME_PORT = Number(process.env.E2E_REALTIME_PORT ?? 4100);
export const WEB_ORIGIN = `http://localhost:${WEB_PORT}`;
export const REALTIME_URL = `http://localhost:${REALTIME_PORT}`;

/** Signs the session cookies the e2e web app issues and the fixtures forge. Test-only. */
export const E2E_AUTH_SECRET = "e2e-only-secret-that-is-long-enough-0123456789";

const rootEnv = path.resolve(import.meta.dirname, "../../../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";

/**
 * The database the e2e run uses: E2E_DATABASE_URL if set, otherwise DATABASE_URL (environment or the
 * root .env) with `_e2e` added to the database name. Never the development or integration-test
 * database, because global setup empties it. The name must end in `_e2e`.
 */
export function e2eDatabaseUrl(): string {
  let url: URL;
  if (process.env.E2E_DATABASE_URL) {
    url = new URL(process.env.E2E_DATABASE_URL);
  } else {
    if (!process.env.DATABASE_URL) {
      throw new Error("Set DATABASE_URL or E2E_DATABASE_URL (see .env.example) and run `pnpm db:up`");
    }
    url = new URL(process.env.DATABASE_URL);
    url.pathname = `${url.pathname}_e2e`;
  }
  if (!url.pathname.endsWith("_e2e")) {
    throw new Error(`The e2e database's name must end in _e2e, but it is ${url.pathname.slice(1)}`);
  }
  return url.toString();
}
