-- An Event can limit how many of its Tournaments one Player can be entered in (docs/specs/registration.md §3.3).
--
-- Additive only (ADR-0004): a nullable column the code already deployed never reads or writes. Existing
-- Events get NULL, meaning no limit, so nothing about them changes.

-- AlterTable
ALTER TABLE "Event" ADD COLUMN "maxTournamentsPerPlayer" INTEGER;

-- A limit is a whole number of at least 1; NULL is no limit.
ALTER TABLE "Event" ADD CONSTRAINT "Event_max_tournaments_per_player_positive" CHECK ("maxTournamentsPerPlayer" IS NULL OR "maxTournamentsPerPlayer" >= 1);
