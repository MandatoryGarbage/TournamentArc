-- Tournaments in an Event (docs/specs/events.md §2.5, §6.1): a Tournament's slug is unique within its
-- Event, and among standalone Tournaments, instead of among all Tournaments.
--
-- Safe to run against the code already deployed (ADR-0004, expand then contract), because the old code
-- only ever sees standalone Tournaments (nothing can put one in an Event until the new code runs):
--   * the slug rule it relies on is unchanged for them. The unique index is replaced by a partial one
--     on standalone Tournaments, with the same name, in the same transaction, so there is no moment
--     without it, and the old code's check for a slug conflict still recognises it;
--   * Prisma never looks the index up by name, and `findUnique({ where: { slug } })` is a plain
--     `WHERE slug = ...` query, so it keeps working.
-- Every existing Tournament has a null `eventId`, so no existing slug has to change.

-- Standalone Tournaments: unique slug, as before.
DROP INDEX "Tournament_slug_key";
CREATE UNIQUE INDEX "Tournament_slug_key" ON "Tournament"("slug") WHERE "eventId" IS NULL;

-- Tournaments in an Event: unique within it. (Nulls are distinct to Postgres, so this says nothing
-- about standalone Tournaments, which the index above covers.)
CREATE UNIQUE INDEX "Tournament_eventId_slug_key" ON "Tournament"("eventId", "slug");
