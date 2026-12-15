import { execSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createPrismaClient } from "@tournamentarc/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "./testing/database-url";

// The Bracket-in-Match-identity migration (docs/specs/stage-sequences.md §9, #299) runs on a copy of data
// written by the release before: every Bracket Match and custom Round name goes to its Tournament's one
// Bracket, and what the release before inserts afterwards still works. It's applied on top of a scratch
// database that's migrated to just before it.

const MIGRATION = "20261215000000_bracket_in_match_identity";

const dbPackage = path.resolve(import.meta.dirname, "../../../../packages/db");
const migrationsDir = path.join(dbPackage, "prisma/migrations");

describe("the Bracket in Match identity migration", () => {
  const scratchName = `${new URL(testDatabaseUrl()).pathname.slice(1)}_bracket_migration`;
  const scratchUrl = (() => {
    const url = new URL(testDatabaseUrl());
    url.pathname = `/${scratchName}`;
    return url.toString();
  })();
  const admin = createPrismaClient(testDatabaseUrl());
  const scratch = createPrismaClient(scratchUrl);
  const work = mkdtempSync(path.join(tmpdir(), "bracket-migration-"));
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

  const names = (title: string) =>
    JSON.stringify({ format: "doubleElimination", size: 8, names: { "winners:1": title } });

  beforeAll(async () => {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${scratchName}" WITH (FORCE)`);
    await admin.$executeRawUnsafe(`CREATE DATABASE "${scratchName}"`);

    // Everything before this migration, as the release before this one has it.
    mkdirSync(copied);
    for (const entry of readdirSync(migrationsDir)) {
      if (entry < MIGRATION || entry === "migration_lock.toml")
        cpSync(path.join(migrationsDir, entry), path.join(copied, entry), { recursive: true });
    }
    deploy();

    await scratch.$executeRaw`INSERT INTO "Title" ("id", "name", "defaultFirstTo") VALUES ('title', 'Title', 3)`;
    // "single": one Bracket Stage. "rrde": Pools then a Bracket. "rronly": round robin only, whose Format
    // is stored as ROUND_ROBIN today. "plain": a Bracket with no custom names.
    for (const [id, format, roundNames] of [
      ["single", "SINGLE_ELIMINATION", names("Single Opener")],
      ["rrde", "DOUBLE_ELIMINATION", names("Bracket Opener")],
      ["rronly", "ROUND_ROBIN", null],
      ["plain", "DOUBLE_ELIMINATION", null],
    ] as const) {
      await scratch.$executeRaw`
        INSERT INTO "Tournament" ("id", "name", "slug", "titleId", "format", "roundNames", "updatedAt")
        VALUES (${id}, ${id}, ${id}, 'title', ${format}::"Format", ${roundNames}::jsonb, now())`;
    }
    for (const [id, tournament, position, format] of [
      ["single-1", "single", 1, "SINGLE_ELIMINATION"],
      ["rrde-1", "rrde", 1, "ROUND_ROBIN"],
      ["rrde-2", "rrde", 2, "DOUBLE_ELIMINATION"],
      ["rronly-1", "rronly", 1, "ROUND_ROBIN"],
      ["plain-1", "plain", 1, "DOUBLE_ELIMINATION"],
      ["plain-2", "plain", 2, "DOUBLE_ELIMINATION"],
    ] as const) {
      await scratch.$executeRaw`
        INSERT INTO "Stage" ("id", "tournamentId", "position", "name", "slug", "format", "poolCount", "defaultFirstTo", "updatedAt")
        VALUES (${id}, ${tournament}, ${position}, ${id}, ${id}, ${format}::"Format", 1, 2, now())`;
      await scratch.$executeRaw`INSERT INTO "Pool" ("id", "stageId", "number") VALUES (${`${id}-pool`}, ${id}, 1)`;
    }
    for (const [id, tournament, pool, side] of [
      ["single-m", "single", "single-1-pool", "WINNERS"],
      ["rrde-rr", "rrde", "rrde-1-pool", "ROUND_ROBIN"],
      ["rrde-w", "rrde", "rrde-2-pool", "WINNERS"],
      ["rrde-l", "rrde", "rrde-2-pool", "LOSERS"],
      ["plain-w", "plain", "plain-1-pool", "WINNERS"],
    ] as const) {
      await scratch.$executeRaw`
        INSERT INTO "Match" ("id", "tournamentId", "poolId", "side", "round", "position", "firstTo", "updatedAt")
        VALUES (${id}, ${tournament}, ${pool}, ${side}::"BracketSide", 1, 1, 2, now())`;
    }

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

  it("backfills each Bracket Match with its Tournament's Bracket, and leaves round robin Matches without one", async () => {
    const rows = await scratch.$queryRaw<{ id: string; bracketId: string | null }[]>`
      SELECT "id", "bracketId" FROM "Match" ORDER BY "id"`;

    expect(rows).toEqual([
      // A Bracket's first Stage is the one that starts it, even in a Tournament with Pools before it.
      { id: "plain-w", bracketId: "plain-1" },
      { id: "rrde-l", bracketId: "rrde-2" },
      { id: "rrde-rr", bracketId: null },
      { id: "rrde-w", bracketId: "rrde-2" },
      { id: "single-m", bracketId: "single-1" },
    ]);
  });

  it("moves each custom Round name to the Tournament's Bracket, and only there", async () => {
    const rows = await scratch.$queryRaw<{ id: string; roundNames: unknown }[]>`
      SELECT "id", "roundNames" FROM "Stage" WHERE "roundNames" IS NOT NULL ORDER BY "id"`;

    expect(rows).toEqual([
      { id: "rrde-2", roundNames: JSON.parse(names("Bracket Opener")) },
      { id: "single-1", roundNames: JSON.parse(names("Single Opener")) },
    ]);
    // The old column is untouched: the release before this one reads it.
    const old = await scratch.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Tournament" WHERE "roundNames" IS NOT NULL ORDER BY "id"`;
    expect(old.map((t) => t.id)).toEqual(["rrde", "single"]);
  });

  it("stores a round robin-only Tournament's Format as Single Elimination, and leaves the others", async () => {
    const rows = await scratch.$queryRaw<{ id: string; format: string }[]>`
      SELECT "id", "format"::text FROM "Tournament" ORDER BY "id"`;

    expect(rows).toEqual([
      { id: "plain", format: "DOUBLE_ELIMINATION" },
      { id: "rrde", format: "DOUBLE_ELIMINATION" },
      { id: "rronly", format: "SINGLE_ELIMINATION" },
      { id: "single", format: "SINGLE_ELIMINATION" },
    ]);
  });

  it("fills the Bracket of a Match the release before inserts without one, and still refuses a duplicate", async () => {
    const insert = (id: string, tournament: string, pool: string, side: string, position: number) =>
      scratch.$executeRaw`
        INSERT INTO "Match" ("id", "tournamentId", "poolId", "side", "round", "position", "firstTo", "updatedAt")
        VALUES (${id}, ${tournament}, ${pool}, ${side}::"BracketSide", 1, ${position}, 2, now())`;

    await insert("old-w", "rrde", "rrde-2-pool", "WINNERS", 2);
    await insert("old-rr", "rrde", "rrde-1-pool", "ROUND_ROBIN", 2);
    const rows = await scratch.$queryRaw<{ id: string; bracketId: string | null }[]>`
      SELECT "id", "bracketId" FROM "Match" WHERE "id" IN ('old-w', 'old-rr') ORDER BY "id"`;
    expect(rows).toEqual([
      { id: "old-rr", bracketId: null },
      { id: "old-w", bracketId: "rrde-2" },
    ]);

    // The same Tournament, side, Round and position as an existing Match, in another Pool: refused.
    await expect(insert("dup", "plain", "plain-2-pool", "WINNERS", 1)).rejects.toThrow(
      /Match_bracketId_side_round_position_key/,
    );
  });

  it("lets Matches of two Brackets share a side, Round and position", async () => {
    // Not something the release before can do, but what the new key allows.
    await scratch.$executeRaw`
      INSERT INTO "Match" ("id", "tournamentId", "poolId", "bracketId", "side", "round", "position", "firstTo", "updatedAt")
      VALUES ('second-bracket', 'plain', 'plain-2-pool', 'plain-2', 'WINNERS', 1, 1, 2, now())`;
  });

  it("requires a Bracket on exactly the Bracket Matches", async () => {
    await expect(
      scratch.$executeRaw`
        INSERT INTO "Match" ("id", "tournamentId", "poolId", "bracketId", "side", "round", "position", "firstTo", "updatedAt")
        VALUES ('rr-with-bracket', 'rrde', 'rrde-1-pool', 'rrde-2', 'ROUND_ROBIN', 5, 5, 2, now())`,
    ).rejects.toThrow(/Match_bracket_by_side/);
  });
});
