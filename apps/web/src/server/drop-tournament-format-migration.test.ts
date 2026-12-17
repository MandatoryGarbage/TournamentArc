import { execSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createPrismaClient } from "@tournamentarc/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "./testing/database-url";

// The contract migration (#273) runs on a copy of data written by v0.4.0: Tournaments with their
// Format and custom Round names in the old columns, Stages with their own Format, Bracket Matches.
// It's applied on top of a scratch database that's migrated to just before it.

const MIGRATION = "20261216000000_drop_tournament_format";

const dbPackage = path.resolve(import.meta.dirname, "../../../../packages/db");
const migrationsDir = path.join(dbPackage, "prisma/migrations");

describe("the drop Tournament.format migration", () => {
  const scratchName = `${new URL(testDatabaseUrl()).pathname.slice(1)}_drop_format_migration`;
  const scratchUrl = (() => {
    const url = new URL(testDatabaseUrl());
    url.pathname = `/${scratchName}`;
    return url.toString();
  })();
  const admin = createPrismaClient(testDatabaseUrl());
  const scratch = createPrismaClient(scratchUrl);
  const work = mkdtempSync(path.join(tmpdir(), "drop-format-migration-"));
  const copied = path.join(work, "migrations");

  /** `prisma migrate deploy` against the scratch database, applying what's in the copied migrations. */
  function deploy() {
    const config = path.join(work, "prisma.config.mjs");
    writeFileSync(
      config,
      `export default ${JSON.stringify({
        schema: path.join(dbPackage, "prisma/schema.prisma"),
        migrations: { path: copied },
        datasource: { url: scratchUrl },
      })};\n`,
    );
    execSync(`pnpm --filter @tournamentarc/db exec prisma migrate deploy --config "${config}"`, {
      cwd: path.resolve(dbPackage, "../.."),
      env: { ...process.env, DATABASE_URL: scratchUrl },
      stdio: "pipe",
    });
  }

  const names = JSON.stringify({ format: "doubleElimination", size: 8, names: { "winners:1": "Opener" } });

  beforeAll(async () => {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${scratchName}" WITH (FORCE)`);
    await admin.$executeRawUnsafe(`CREATE DATABASE "${scratchName}"`);

    // Everything before this migration: the schema v0.4.0 has.
    mkdirSync(copied);
    for (const entry of readdirSync(migrationsDir)) {
      if (entry < MIGRATION || entry === "migration_lock.toml")
        cpSync(path.join(migrationsDir, entry), path.join(copied, entry), { recursive: true });
    }
    deploy();

    await scratch.$executeRaw`INSERT INTO "Title" ("id", "name", "defaultFirstTo") VALUES ('title', 'Title', 3)`;
    await scratch.$executeRaw`
      INSERT INTO "Tournament" ("id", "name", "slug", "titleId", "format", "roundNames", "updatedAt")
      VALUES ('t', 't', 't', 'title', 'DOUBLE_ELIMINATION', ${names}::jsonb, now())`;
    await scratch.$executeRaw`
      INSERT INTO "Stage" ("id", "tournamentId", "position", "name", "slug", "format", "poolCount", "defaultFirstTo", "roundNames", "updatedAt")
      VALUES ('s', 't', 1, 's', 's', 'DOUBLE_ELIMINATION', 1, 2, ${names}::jsonb, now())`;
    await scratch.$executeRaw`INSERT INTO "Pool" ("id", "stageId", "number") VALUES ('p', 's', 1)`;
    await scratch.$executeRaw`
      INSERT INTO "Match" ("id", "tournamentId", "poolId", "bracketId", "side", "round", "position", "firstTo", "updatedAt")
      VALUES ('m', 't', 'p', 's', 'WINNERS', 1, 1, 2, now())`;

    // Now the migration under test.
    cpSync(path.join(migrationsDir, MIGRATION), path.join(copied, MIGRATION), { recursive: true });
    deploy();
  }, 120_000);

  afterAll(async () => {
    await scratch.$disconnect();
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${scratchName}" WITH (FORCE)`);
    await admin.$disconnect();
    rmSync(work, { recursive: true, force: true });
  }, 60_000);

  it("drops the Tournament's Format and Round names columns", async () => {
    const columns = await scratch.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'Tournament' AND column_name IN ('format', 'roundNames')`;
    expect(columns).toEqual([]);
  });

  it("drops the two triggers for the release before v0.4.0", async () => {
    const triggers = await scratch.$queryRaw<{ tgname: string }[]>`
      SELECT tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY tgname`;
    expect(triggers).toEqual([]);
    const functions = await scratch.$queryRaw<{ proname: string }[]>`
      SELECT proname FROM pg_proc
      WHERE proname IN ('Stage_default_format', 'Match_default_bracket')`;
    expect(functions).toEqual([]);
  });

  it("keeps the Stage's Format, Round names and Matches", async () => {
    const stages = await scratch.$queryRaw<{ format: string; roundNames: unknown }[]>`
      SELECT "format"::text, "roundNames" FROM "Stage" WHERE "id" = 's'`;
    expect(stages).toEqual([{ format: "DOUBLE_ELIMINATION", roundNames: JSON.parse(names) }]);
    const matches = await scratch.$queryRaw<{ bracketId: string }[]>`
      SELECT "bracketId" FROM "Match" WHERE "id" = 'm'`;
    expect(matches).toEqual([{ bracketId: "s" }]);
  });

  it("no longer fills a Stage's Format or a Match's Bracket", async () => {
    await expect(
      scratch.$executeRaw`
        INSERT INTO "Stage" ("id", "tournamentId", "position", "name", "slug", "poolCount", "defaultFirstTo", "updatedAt")
        VALUES ('no-format', 't', 2, 'x', 'x', 1, 2, now())`,
    ).rejects.toThrow(/format/);
    await expect(
      scratch.$executeRaw`
        INSERT INTO "Match" ("id", "tournamentId", "poolId", "side", "round", "position", "firstTo", "updatedAt")
        VALUES ('no-bracket', 't', 'p', 'WINNERS', 1, 2, 2, now())`,
    ).rejects.toThrow(/Match_bracket_by_side/);
  });
});
