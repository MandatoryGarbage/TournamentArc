-- Take down (ADR-0005, Moderation): a site admin soft-deletes any Tournament or Event with `deletedAt`,
-- and these record who did it.
--
-- Additive only (ADR-0004): two nullable columns nothing already deployed reads or writes, so it's safe
-- to run against the code already deployed.

-- AlterTable
ALTER TABLE "Tournament" ADD COLUMN "takenDownById" TEXT;

-- AlterTable
ALTER TABLE "Event" ADD COLUMN "takenDownById" TEXT;
