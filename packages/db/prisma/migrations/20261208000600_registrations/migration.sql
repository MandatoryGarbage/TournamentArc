-- Registrations (docs/specs/events.md §5): one per Player per Event, kept in step by the app with the
-- Participants of the Event's Tournaments. The Tournaments a Registration covers aren't stored; they're
-- the Player's Participants in the Event's non-deleted Tournaments.
--
-- Additive only (ADR-0004): a new table nothing already deployed reads or writes, so it's safe to run
-- against the code already deployed.

-- CreateTable
CREATE TABLE "Registration" (
    "id" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Registration_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Registration_eventId_idx" ON "Registration"("eventId");

-- CreateIndex
CREATE UNIQUE INDEX "Registration_playerId_eventId_key" ON "Registration"("playerId", "eventId");

-- AddForeignKey
ALTER TABLE "Registration" ADD CONSTRAINT "Registration_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Registration" ADD CONSTRAINT "Registration_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: Tournaments can already be in Events (moved in or created there since the Tournaments in an
-- Event migration), and every Participant in one of them needs a Registration. One per Player per Event,
-- from Participants of non-deleted Tournaments of non-deleted Events. Ids are random UUIDs rather than
-- cuids; nothing depends on the format.
INSERT INTO "Registration" ("id", "playerId", "eventId")
SELECT gen_random_uuid()::text, p."playerId", t."eventId"
FROM "Participant" p
JOIN "Tournament" t ON t."id" = p."tournamentId"
JOIN "Event" e ON e."id" = t."eventId"
WHERE t."deletedAt" IS NULL AND e."deletedAt" IS NULL
GROUP BY p."playerId", t."eventId";
