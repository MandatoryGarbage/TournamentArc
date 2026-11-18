-- A First To override is now entered once as Top N (for example, Top 3 is First To 3) instead of
-- per (side, Round). The bracket-engine works out which Rounds it covers on both sides.

-- Overrides stored by (side, Round) can't be turned into a Top N, so they are dropped.
DELETE FROM "FirstToOverride";

-- AlterTable
ALTER TABLE "FirstToOverride" DROP CONSTRAINT "FirstToOverride_pkey",
DROP COLUMN "round",
DROP COLUMN "side",
ADD COLUMN     "top" INTEGER NOT NULL,
ADD CONSTRAINT "FirstToOverride_pkey" PRIMARY KEY ("stageId", "top");

-- ─── CHECK constraints (hand-written: Prisma can't express these) ─────────────
-- "FirstToOverride_round_positive" went with the "round" column.
ALTER TABLE "FirstToOverride" ADD CONSTRAINT "FirstToOverride_top_positive" CHECK ("top" >= 1);
