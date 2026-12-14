-- Round robin data model, step 1 of 2 (docs/specs/round-robin.md §8): the new enum values and type.
--
-- Postgres can't use a value added with ALTER TYPE ... ADD VALUE in the same transaction that adds it,
-- and every migration runs in one transaction, so the constraints that mention 'ROUND_ROBIN' are in the
-- next migration, `20261214000200_round_robin_data_model`.

-- AlterEnum
ALTER TYPE "Format" ADD VALUE 'ROUND_ROBIN';

-- AlterEnum
ALTER TYPE "BracketSide" ADD VALUE 'ROUND_ROBIN';

-- CreateEnum
CREATE TYPE "TieBreaker" AS ENUM ('HEAD_TO_HEAD', 'GAME_DIFFERENCE', 'GAMES_WON');
