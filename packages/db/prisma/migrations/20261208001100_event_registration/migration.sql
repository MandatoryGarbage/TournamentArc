-- Self-registration for Events (docs/specs/registration.md §3.2): whether the whole Event is open for
-- Players to register themselves.
--
-- Additive only (ADR-0004): a column with a default that code already deployed never reads.

-- AlterTable
ALTER TABLE "Event" ADD COLUMN "registrationOpen" BOOLEAN NOT NULL DEFAULT false;
