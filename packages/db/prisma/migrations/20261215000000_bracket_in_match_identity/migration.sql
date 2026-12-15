-- Stage sequences, data model: docs/specs/stage-sequences.md §9, the expand half (#299).
--
--   * A Bracket Match is identified by (Bracket, side, Round, position) instead of (Tournament, side,
--     Round, position), where the Bracket is the Stage that starts it, so two Brackets of one Tournament
--     can have Matches at the same side, Round and position. Round robin Matches keep (Pool, Round,
--     position) and have no Bracket.
--   * Custom Round names are keyed by Bracket as well as side and Round: they move to the Bracket's first
--     Stage.
--
-- Every existing Tournament has at most one Bracket (the elimination Stages), so every existing Bracket
-- Match and custom Round name is backfilled to the Tournament's first elimination Stage and nothing
-- changes for them.
--
-- Expand only. The release before this one keeps serving while this runs, and can be rolled back to:
--   * nothing it reads is dropped (`Tournament.roundNames` stays, and the app keeps writing it);
--   * it inserts Bracket Matches without a `bracketId`, so a BEFORE INSERT trigger fills it from the
--     Tournament's first elimination Stage, which is its one Bracket. The column is nullable (a round robin
--     Match has none) rather than NOT NULL with a default, because the right value depends on the row.
--     The contract migration drops the trigger when nothing inserts Matches without a Bracket any more;
--   * the old unique index on (tournamentId, side, round, position) is replaced, not kept, because it is
--     what forbids two Brackets. The old release never names it (no upsert or ON CONFLICT), and the new
--     one, filled by the trigger, still rejects a duplicate Match in its one Bracket.
--
-- `Tournament.format` is still written, as the first Bracket's Format or Single Elimination when there's
-- none (§9). Tournaments that are round robin only carry ROUND_ROBIN today, which the release before the
-- round robin one can't read, so they're moved to Single Elimination here.

-- ─── Match.bracketId ──────────────────────────────────────────────────────────

ALTER TABLE "Match" ADD COLUMN "bracketId" TEXT;

UPDATE "Match" SET "bracketId" = (
  SELECT s."id" FROM "Stage" s
  WHERE s."tournamentId" = "Match"."tournamentId" AND s."format" <> 'ROUND_ROBIN'
  ORDER BY s."position" LIMIT 1
) WHERE "side" <> 'ROUND_ROBIN';

ALTER TABLE "Match" ADD CONSTRAINT "Match_bracketId_fkey"
  FOREIGN KEY ("bracketId") REFERENCES "Stage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A Bracket Match has a Bracket, a round robin Match has none.
ALTER TABLE "Match" ADD CONSTRAINT "Match_bracket_by_side"
  CHECK (("side" = 'ROUND_ROBIN') = ("bracketId" IS NULL));

-- For the release before this one, which doesn't know the column (see above).
CREATE FUNCTION "Match_default_bracket"() RETURNS trigger AS $$
BEGIN
  IF NEW."bracketId" IS NULL AND NEW."side" <> 'ROUND_ROBIN' THEN
    SELECT s."id" INTO NEW."bracketId" FROM "Stage" s
      WHERE s."tournamentId" = NEW."tournamentId" AND s."format" <> 'ROUND_ROBIN'
      ORDER BY s."position" LIMIT 1;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "Match_default_bracket" BEFORE INSERT ON "Match"
  FOR EACH ROW EXECUTE FUNCTION "Match_default_bracket"();

-- ─── Match identity ───────────────────────────────────────────────────────────

-- The partial index of 20261214000200 on (tournamentId, side, round, position) goes: it's the one thing
-- that stops two Brackets having Matches in the same place. Round robin Matches have a null bracketId, and
-- nulls never clash, so the new one needs no WHERE clause.
DROP INDEX "Match_tournamentId_side_round_position_key";
CREATE UNIQUE INDEX "Match_bracketId_side_round_position_key"
  ON "Match"("bracketId", "side", "round", "position");
-- The old unique index also served every lookup of a Tournament's Matches.
CREATE INDEX "Match_tournamentId_idx" ON "Match"("tournamentId");

-- ─── Custom Round names ───────────────────────────────────────────────────────

ALTER TABLE "Stage" ADD COLUMN "roundNames" JSONB;

UPDATE "Stage" SET "roundNames" = "Tournament"."roundNames"
  FROM "Tournament"
  WHERE "Tournament"."id" = "Stage"."tournamentId"
    AND "Tournament"."roundNames" IS NOT NULL
    AND "Stage"."format" <> 'ROUND_ROBIN'
    AND "Stage"."position" = (
      SELECT MIN(first."position") FROM "Stage" first
      WHERE first."tournamentId" = "Stage"."tournamentId" AND first."format" <> 'ROUND_ROBIN'
    );

-- ─── Tournament.format ────────────────────────────────────────────────────────

UPDATE "Tournament" SET "format" = 'SINGLE_ELIMINATION' WHERE "format" = 'ROUND_ROBIN';
