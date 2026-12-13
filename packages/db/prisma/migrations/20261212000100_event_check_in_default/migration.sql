-- An Event can set the check-in option new Tournaments in it start with (docs/specs/events.md §2.1).
--
-- Additive only (ADR-0004): a new column with a default, which the code already deployed never reads
-- or writes. Existing Events get false, so nothing about them changes.

-- AlterTable
ALTER TABLE "Event" ADD COLUMN "checkInEnabledDefault" BOOLEAN NOT NULL DEFAULT false;
