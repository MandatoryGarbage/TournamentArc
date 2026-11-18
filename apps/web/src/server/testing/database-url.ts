import { existsSync } from "node:fs";
import path from "node:path";

/**
 * The database integration tests run against: TEST_DATABASE_URL if set, otherwise DATABASE_URL
 * (from the environment or the root .env) with `_test` added to the database name, so tests never
 * touch development data.
 */
export function testDatabaseUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;

  const rootEnv = path.resolve(import.meta.dirname, "../../../../../.env");
  if (!process.env.DATABASE_URL && existsSync(rootEnv)) process.loadEnvFile(rootEnv);

  const base = process.env.DATABASE_URL;
  if (!base) {
    throw new Error("Set DATABASE_URL or TEST_DATABASE_URL (see .env.example) and run `pnpm db:up`");
  }
  const url = new URL(base);
  url.pathname = `${url.pathname}_test`;
  return url.toString();
}
