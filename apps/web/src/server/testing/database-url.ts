import { existsSync } from "node:fs";
import path from "node:path";

/**
 * The database integration tests run against: TEST_DATABASE_URL if set, otherwise DATABASE_URL
 * (from the environment or the root .env) with `_test` added to the database name, so tests never
 * touch development data. The name must end in `_test` either way, because global setup empties it.
 */
export function testDatabaseUrl(): string {
  let url: URL;
  if (process.env.TEST_DATABASE_URL) {
    url = new URL(process.env.TEST_DATABASE_URL);
  } else {
    url = new URL(developmentDatabaseUrl());
    url.pathname = `${url.pathname}_test`;
  }
  if (!url.pathname.endsWith("_test")) {
    throw new Error(`The test database's name must end in _test, but it is ${url.pathname.slice(1)}`);
  }
  return url.toString();
}

function developmentDatabaseUrl(): string {
  const rootEnv = path.resolve(import.meta.dirname, "../../../../../.env");
  if (!process.env.DATABASE_URL && existsSync(rootEnv)) process.loadEnvFile(rootEnv);

  if (!process.env.DATABASE_URL) {
    throw new Error("Set DATABASE_URL or TEST_DATABASE_URL (see .env.example) and run `pnpm db:up`");
  }
  return process.env.DATABASE_URL;
}
