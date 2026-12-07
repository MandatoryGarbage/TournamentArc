-- Additive only (ADR-0004): one new table, with its indexes and foreign keys.

-- CreateTable
CREATE TABLE "EventStaffInvite" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "role" "EventStaffRole" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedById" TEXT,
    "usedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,

    CONSTRAINT "EventStaffInvite_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EventStaffInvite_tokenHash_key" ON "EventStaffInvite"("tokenHash");

-- CreateIndex
CREATE INDEX "EventStaffInvite_eventId_idx" ON "EventStaffInvite"("eventId");

-- CreateIndex
CREATE INDEX "EventStaffInvite_createdById_idx" ON "EventStaffInvite"("createdById");

-- CreateIndex
CREATE INDEX "EventStaffInvite_usedById_idx" ON "EventStaffInvite"("usedById");

-- CreateIndex
CREATE INDEX "EventStaffInvite_revokedById_idx" ON "EventStaffInvite"("revokedById");

-- AddForeignKey
ALTER TABLE "EventStaffInvite" ADD CONSTRAINT "EventStaffInvite_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventStaffInvite" ADD CONSTRAINT "EventStaffInvite_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventStaffInvite" ADD CONSTRAINT "EventStaffInvite_usedById_fkey" FOREIGN KEY ("usedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventStaffInvite" ADD CONSTRAINT "EventStaffInvite_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- An invite is used or revoked, never both.
ALTER TABLE "EventStaffInvite" ADD CONSTRAINT "EventStaffInvite_used_or_revoked" CHECK ("usedAt" IS NULL OR "revokedAt" IS NULL);
