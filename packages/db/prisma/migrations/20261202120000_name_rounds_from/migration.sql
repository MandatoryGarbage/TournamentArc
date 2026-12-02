-- The "Name Rounds from" setting (CONTEXT.md, Round): from which Round on Rounds are named
-- ("Winners Semis", "Losers Top 8") instead of numbered. Display only. Every Tournament, existing
-- ones included, starts at Top 8.

-- CreateEnum
CREATE TYPE "NameRoundsFrom" AS ENUM ('TOP_8', 'TOP_16', 'TOP_32', 'OFF');

-- AlterTable
ALTER TABLE "Tournament" ADD COLUMN     "nameRoundsFrom" "NameRoundsFrom" NOT NULL DEFAULT 'TOP_8';
