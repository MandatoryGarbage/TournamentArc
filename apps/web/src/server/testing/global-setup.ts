import { execSync } from "node:child_process";
import path from "node:path";
import { createPrismaClient } from "@tournamentarc/db";
import { testDatabaseUrl } from "./database-url";

/**
 * Runs once before all test files: brings the test database up to the latest migration, then
 * empties it. Tests don't clean up after themselves. Each one creates its own Users, Titles and
 * Tournaments, so test files can run in parallel without seeing each other's rows.
 */
export default async function setup(): Promise<void> {
  const url = testDatabaseUrl();

  execSync("pnpm --filter @tournamentarc/db exec prisma migrate deploy", {
    cwd: path.resolve(import.meta.dirname, "../../../../.."),
    env: { ...process.env, DATABASE_URL: url },
    stdio: "inherit",
  });

  const db = createPrismaClient(url);
  try {
    const tables = await db.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    if (tables.length > 0) {
      await db.$executeRawUnsafe(
        `TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`,
      );
    }
  } finally {
    await db.$disconnect();
  }
}
