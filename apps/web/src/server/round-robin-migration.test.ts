import { execSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createPrismaClient } from "@tournamentarc/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "./testing/database-url";

// The round robin data model migrations (docs/specs/round-robin.md §8, #267) run on a copy of data
// written by the release before: every Stage's Format is backfilled from its Tournament's, and
// existing Tournaments keep working. The two migrations are applied on top of a scratch database
// that's migrated to just before them.

const ROUND_ROBIN_MIGRATIONS = ["20261214000100_round_robin_enums", "20261214000200_round_robin_data_model"];

const dbPackage = path.resolve(import.meta.dirname, "../../../../packages/db");
const migrationsDir = path.join(dbPackage, "prisma/migrations");

describe("the round robin data model migrations", () => {
  const scratchName = `${new URL(testDatabaseUrl()).pathname.slice(1)}_rr_migration`;
  const scratchUrl = (() => {
    const url = new URL(testDatabaseUrl());
    url.pathname = `/${scratchName}`;
    return url.toString();
  })();
  const admin = createPrismaClient(testDatabaseUrl());
  const scratch = createPrismaClient(scratchUrl);
  const work = mkdtempSync(path.join(tmpdir(), "rr-migration-"));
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

  beforeAll(async () => {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${scratchName}" WITH (FORCE)`);
    await admin.$executeRawUnsafe(`CREATE DATABASE "${scratchName}"`);

    // Everything before the round robin migrations, as the release before this one has it.
    mkdirSync(copied);
    for (const entry of readdirSync(migrationsDir)) {
      // Only those before them: later migrations are applied by their own tests.
      if (entry < ROUND_ROBIN_MIGRATIONS[0]! || entry === "migration_lock.toml")
        cpSync(path.join(migrationsDir, entry), path.join(copied, entry), { recursive: true });
    }
    deploy();

    await scratch.$executeRaw`INSERT INTO "Title" ("id", "name", "defaultFirstTo") VALUES ('title', 'Title', 3)`;
    for (const [id, format] of [
      ["single", "SINGLE_ELIMINATION"],
      ["double", "DOUBLE_ELIMINATION"],
      ["stageless", "DOUBLE_ELIMINATION"],
    ] as const) {
      await scratch.$executeRaw`
        INSERT INTO "Tournament" ("id", "name", "slug", "titleId", "format", "updatedAt")
        VALUES (${id}, ${id}, ${id}, 'title', ${format}::"Format", now())`;
    }
    // "single" has one Stage, "double" has Pools then a Bracket with a Match in each.
    for (const [id, tournament, position, cut, pools] of [
      ["single-1", "single", 1, null, 1],
      ["double-1", "double", 1, 4, 2],
      ["double-2", "double", 2, null, 1],
    ] as const) {
      await scratch.$executeRaw`
        INSERT INTO "Stage" ("id", "tournamentId", "position", "name", "slug", "cut", "poolCount", "defaultFirstTo", "updatedAt")
        VALUES (${id}, ${tournament}, ${position}, ${id}, ${id}, ${cut}, ${pools}, 2, now())`;
      await scratch.$executeRaw`INSERT INTO "Pool" ("id", "stageId", "number") VALUES (${`${id}-pool`}, ${id}, 1)`;
    }
    await scratch.$executeRaw`
      INSERT INTO "Match" ("id", "tournamentId", "poolId", "side", "round", "position", "firstTo", "updatedAt")
      VALUES ('old-match', 'double', 'double-1-pool', 'WINNERS', 1, 1, 2, now())`;

    // Now the migrations under test.
    for (const entry of ROUND_ROBIN_MIGRATIONS) {
      cpSync(path.join(migrationsDir, entry), path.join(copied, entry), { recursive: true });
    }
    deploy();
  }, 120_000);

  afterAll(async () => {
    await scratch.$disconnect();
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${scratchName}" WITH (FORCE)`);
    await admin.$disconnect();
    rmSync(work, { recursive: true, force: true });
  }, 60_000);

  it("backfills every existing Stage's Format from its Tournament's", async () => {
    const stages = await scratch.$queryRaw<{ id: string; format: string; tournamentFormat: string }[]>`
      SELECT s."id", s."format"::text, t."format"::text AS "tournamentFormat"
      FROM "Stage" s JOIN "Tournament" t ON t."id" = s."tournamentId" ORDER BY s."id"`;

    expect(stages).toHaveLength(4); // The three that existed, and one for the Tournament that had none.
    for (const s of stages) expect(s.format).toBe(s.tournamentFormat);
    expect(stages.find((s) => s.id === "single-1")!.format).toBe("SINGLE_ELIMINATION");
    expect(stages.find((s) => s.id === "double-2")!.format).toBe("DOUBLE_ELIMINATION");
  });

  it("leaves existing Stages elimination Stages, with no Qualifiers per Pool and no Tie-breakers", async () => {
    const rows = await scratch.$queryRaw<{ qualifiersPerPool: number | null; tieBreakers: string[] }[]>`
      SELECT "qualifiersPerPool", "tieBreakers"::text[] FROM "Stage" WHERE "id" IN ('single-1', 'double-1', 'double-2')`;

    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row).toEqual({ qualifiersPerPool: null, tieBreakers: [] });
  });

  it("gives a Tournament with no Stage the default one, in its Format and with its Title's First To", async () => {
    const stages = await scratch.$queryRaw<
      {
        id: string;
        name: string;
        format: string;
        cut: number | null;
        poolCount: number;
        defaultFirstTo: number;
        pools: bigint;
      }[]
    >`
      SELECT s."id", s."name", s."format"::text, s."cut", s."poolCount", s."defaultFirstTo",
             (SELECT count(*) FROM "Pool" p WHERE p."stageId" = s."id") AS "pools"
      FROM "Stage" s WHERE s."tournamentId" = 'stageless' AND s."position" = 1`;

    expect(stages).toHaveLength(1);
    expect(stages[0]).toMatchObject({
      name: "Bracket",
      format: "DOUBLE_ELIMINATION",
      cut: null,
      poolCount: 1,
      defaultFirstTo: 3,
      pools: 1n,
    });
  });

  it("keeps existing Matches and the Bracket's identity rule", async () => {
    const matches = await scratch.$queryRaw<
      { id: string; side: string }[]
    >`SELECT "id", "side"::text FROM "Match"`;
    expect(matches).toEqual([{ id: "old-match", side: "WINNERS" }]);

    // Same Tournament, side, Round and position as the Match above, in another Pool: still refused.
    await expect(
      scratch.$executeRaw`
        INSERT INTO "Match" ("id", "tournamentId", "poolId", "side", "round", "position", "firstTo", "updatedAt")
        VALUES ('dup', 'double', 'double-2-pool', 'WINNERS', 1, 1, 2, now())`,
    ).rejects.toThrow(/Match_tournamentId_side_round_position_key/);
  });

  it("lets round robin Matches repeat their Round and position across Pools, but not within one", async () => {
    await scratch.$executeRaw`
      INSERT INTO "Stage" ("id", "tournamentId", "position", "name", "slug", "format", "qualifiersPerPool", "cut", "poolCount", "defaultFirstTo", "updatedAt")
      VALUES ('rr', 'stageless', 2, 'Pools', 'pools', 'ROUND_ROBIN', 1, 3, 3, 2, now())`;
    for (const n of [1, 2]) {
      await scratch.$executeRaw`INSERT INTO "Pool" ("id", "stageId", "number") VALUES (${`rr-pool-${n}`}, 'rr', ${n})`;
    }
    const insert = (id: string, pool: string) => scratch.$executeRaw`
      INSERT INTO "Match" ("id", "tournamentId", "poolId", "side", "round", "position", "firstTo", "updatedAt")
      VALUES (${id}, 'stageless', ${pool}, 'ROUND_ROBIN', 1, 1, 2, now())`;

    await insert("rr-1", "rr-pool-1");
    await insert("rr-2", "rr-pool-2");
    await expect(insert("rr-3", "rr-pool-1")).rejects.toThrow(/Match_round_robin_position_key/);
  });
});
