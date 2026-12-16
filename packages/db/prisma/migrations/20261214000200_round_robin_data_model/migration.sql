-- Round robin data model, step 2 of 2: the expand half of docs/specs/round-robin.md §8.
--
--   * Stage gains its Format, backfilled from its Tournament's, plus `qualifiersPerPool` and the ordered
--     `tieBreakers` (round robin only). Every existing Stage is Single or Double Elimination, exactly as
--     its Tournament, so existing Tournaments behave as before.
--   * Round robin Matches get an identity of their own, (poolId, round, position), that can't clash with
--     Bracket positions or across Pools. Bracket Matches keep (tournamentId, side, round, position).
--
-- `Tournament.format` stays and is still written, so this release can be rolled back; a later contract
-- migration drops it once nothing reads it.

-- ─── Stage ────────────────────────────────────────────────────────────────────

-- The column is added empty, backfilled, then made required, so it's never NULL once the migration is
-- done.
ALTER TABLE "Stage" ADD COLUMN "format" "Format";
UPDATE "Stage" SET "format" = "Tournament"."format"
  FROM "Tournament" WHERE "Tournament"."id" = "Stage"."tournamentId";
ALTER TABLE "Stage" ALTER COLUMN "format" SET NOT NULL;

-- The release before this one keeps serving while this migration runs, and can be rolled back to, and it
-- creates Stages without a Format (docs/deployment.md, "expand, then contract"). So a Stage inserted
-- without one takes its Tournament's. Dropped with `Tournament.format` by the contract migration.
CREATE FUNCTION "Stage_default_format"() RETURNS trigger AS $$
BEGIN
  IF NEW."format" IS NULL THEN
    SELECT "format" INTO NEW."format" FROM "Tournament" WHERE "id" = NEW."tournamentId";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "Stage_default_format" BEFORE INSERT ON "Stage"
  FOR EACH ROW EXECUTE FUNCTION "Stage_default_format"();

-- The Format now lives on the Stages, so a Tournament has to have one. The app never leaves a Tournament
-- without a Stage (a new one starts with one, and Define Stages rejects an empty list), so this should
-- find nothing; if some Tournament does have none, it gets the default "Bracket" Stage a new Tournament
-- starts with (one Pool, no Cut, its Title's First To), in its own Format, so it keeps its Format.
WITH "NewStage" AS (
  INSERT INTO "Stage" ("id", "tournamentId", "position", "name", "slug", "format", "cut", "poolCount",
                       "defaultFirstTo", "status", "createdAt", "updatedAt")
  SELECT gen_random_uuid()::text, t."id", 1, 'Bracket', 'bracket', t."format", NULL, 1,
         ti."defaultFirstTo", 'DRAFT', now(), now()
  FROM "Tournament" t
  JOIN "Title" ti ON ti."id" = t."titleId"
  WHERE NOT EXISTS (SELECT 1 FROM "Stage" s WHERE s."tournamentId" = t."id")
  RETURNING "id"
)
INSERT INTO "Pool" ("id", "stageId", "number") SELECT gen_random_uuid()::text, "id", 1 FROM "NewStage";

ALTER TABLE "Stage" ADD COLUMN "qualifiersPerPool" INTEGER;
ALTER TABLE "Stage" ADD COLUMN "tieBreakers" "TieBreaker"[] DEFAULT ARRAY[]::"TieBreaker"[];

-- ─── CHECK constraints (hand-written: Prisma can't express these) ─────────────

-- Only round robin Stages have Qualifiers per Pool and Tie-breakers.
ALTER TABLE "Stage" ADD CONSTRAINT "Stage_round_robin_only_columns"
  CHECK ("format" = 'ROUND_ROBIN' OR ("qualifiersPerPool" IS NULL AND cardinality("tieBreakers") = 0));
ALTER TABLE "Stage" ADD CONSTRAINT "Stage_qualifiersPerPool_positive" CHECK ("qualifiersPerPool" >= 1);
-- Tie-breakers are listed at most once each (there are only three, so each position is checked).
ALTER TABLE "Stage" ADD CONSTRAINT "Stage_tieBreakers_distinct" CHECK (
  cardinality("tieBreakers") <= 3
  AND ("tieBreakers"[2] IS NULL OR "tieBreakers"[1] <> "tieBreakers"[2])
  AND ("tieBreakers"[3] IS NULL OR ("tieBreakers"[1] <> "tieBreakers"[3] AND "tieBreakers"[2] <> "tieBreakers"[3]))
);
-- A round robin Stage's Cut is Pools × Qualifiers per Pool, or has neither (a round robin-only Stage).
ALTER TABLE "Stage" ADD CONSTRAINT "Stage_round_robin_cut" CHECK (
  "format" <> 'ROUND_ROBIN'
  OR ("cut" IS NULL AND "qualifiersPerPool" IS NULL)
  OR "cut" = "poolCount" * "qualifiersPerPool"
);
-- Pools are a power of two in the Bracket only: a round robin Stage can have any number.
ALTER TABLE "Stage" DROP CONSTRAINT "Stage_poolCount_power_of_two";
ALTER TABLE "Stage" ADD CONSTRAINT "Stage_poolCount_power_of_two" CHECK (
  "poolCount" >= 1 AND ("format" = 'ROUND_ROBIN' OR ("poolCount" & ("poolCount" - 1)) = 0)
);

-- ─── Match identity ───────────────────────────────────────────────────────────

-- Bracket Matches: (tournamentId, side, round, position), as before. The index keeps its name, so
-- Prisma still recognises it, and round robin Matches are left out of it: their Rounds and positions
-- repeat from one Pool to the next.
DROP INDEX "Match_tournamentId_side_round_position_key";
CREATE UNIQUE INDEX "Match_tournamentId_side_round_position_key"
  ON "Match"("tournamentId", "side", "round", "position") WHERE "side" <> 'ROUND_ROBIN';

-- Round robin Matches: (poolId, round, position). Partial, because Bracket Matches on different sides
-- share (poolId, round, position).
CREATE UNIQUE INDEX "Match_round_robin_position_key"
  ON "Match"("poolId", "round", "position") WHERE "side" = 'ROUND_ROBIN';
