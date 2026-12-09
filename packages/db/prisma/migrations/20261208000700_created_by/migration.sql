-- Who created each Tournament and Event, for the daily creation limit (ADR-0005). Adds nullable columns
-- and indexes only, so it is safe to run against the live code (ADR-0004). Rows that predate it are
-- attributed to their first staff member: the first Admin of a standalone Tournament, the first Event
-- Admin of an Event and of the Tournaments in it. That's the creator in every row the app has written,
-- unless the first Admin has since left, which only makes the count of an older row slightly off.

-- AlterTable
ALTER TABLE "Tournament" ADD COLUMN     "createdById" TEXT;

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "createdById" TEXT;

UPDATE "Event" e SET "createdById" = (
  SELECT r."userId" FROM "EventRole" r
  WHERE r."eventId" = e."id" AND r."role" = 'EVENT_ADMIN'
  ORDER BY r."createdAt", r."userId" LIMIT 1
);

UPDATE "Tournament" t SET "createdById" = CASE
  WHEN t."eventId" IS NULL THEN (
    SELECT r."userId" FROM "TournamentRole" r
    WHERE r."tournamentId" = t."id" AND r."role" = 'ADMIN'
    ORDER BY r."createdAt", r."userId" LIMIT 1)
  ELSE (
    SELECT r."userId" FROM "EventRole" r
    WHERE r."eventId" = t."eventId" AND r."role" = 'EVENT_ADMIN'
    ORDER BY r."createdAt", r."userId" LIMIT 1)
END;

-- CreateIndex
CREATE INDEX "Tournament_createdById_createdAt_idx" ON "Tournament"("createdById", "createdAt");

-- CreateIndex
CREATE INDEX "Event_createdById_createdAt_idx" ON "Event"("createdById", "createdAt");

-- AddForeignKey
ALTER TABLE "Tournament" ADD CONSTRAINT "Tournament_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
