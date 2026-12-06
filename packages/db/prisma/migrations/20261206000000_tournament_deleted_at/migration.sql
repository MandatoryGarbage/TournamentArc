-- Deleting an Unpublished Tournament (ui-core spec §5.2): a soft delete. The row and its slug stay, and
-- the app treats a Tournament with a `deletedAt` as not existing. Adds a nullable column only, so it
-- is safe to run against the live code (ADR-0004). Existing Tournaments aren't deleted.

-- AlterTable
ALTER TABLE "Tournament" ADD COLUMN     "deletedAt" TIMESTAMP(3);
