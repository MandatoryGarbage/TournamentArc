import { execSync } from "node:child_process";
import path from "node:path";
import { createPrismaClient } from "@tournamentarc/db";
import { e2eDatabaseUrl } from "./env";

/**
 * Runs once before the tests: brings the e2e database up to the latest migration (creating it if
 * needed), then empties it. Tests create their own Users and Tournaments, so they can run in
 * parallel without seeing each other's rows.
 */
export default async function globalSetup(): Promise<void> {
  const url = e2eDatabaseUrl();

  execSync("pnpm --filter @tournamentarc/db exec prisma migrate deploy", {
    cwd: path.resolve(import.meta.dirname, "../../.."),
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
