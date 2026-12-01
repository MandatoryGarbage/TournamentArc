-- Staff Invites (ui-core spec §5.7): a link an Admin creates to make someone an Admin or Organizer
-- of one Tournament. It works once, expires after 7 days, and can be revoked. Only a SHA-256 hash of
-- the link's token is stored.

-- CreateTable
CREATE TABLE "StaffInvite" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedById" TEXT,
    "usedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,

    CONSTRAINT "StaffInvite_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StaffInvite_tokenHash_key" ON "StaffInvite"("tokenHash");

-- CreateIndex
CREATE INDEX "StaffInvite_tournamentId_idx" ON "StaffInvite"("tournamentId");

-- CreateIndex
CREATE INDEX "StaffInvite_createdById_idx" ON "StaffInvite"("createdById");

-- CreateIndex
CREATE INDEX "StaffInvite_usedById_idx" ON "StaffInvite"("usedById");

-- CreateIndex
CREATE INDEX "StaffInvite_revokedById_idx" ON "StaffInvite"("revokedById");

-- AddForeignKey
ALTER TABLE "StaffInvite" ADD CONSTRAINT "StaffInvite_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffInvite" ADD CONSTRAINT "StaffInvite_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffInvite" ADD CONSTRAINT "StaffInvite_usedById_fkey" FOREIGN KEY ("usedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffInvite" ADD CONSTRAINT "StaffInvite_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- An invite is used or revoked, never both.
ALTER TABLE "StaffInvite" ADD CONSTRAINT "StaffInvite_used_or_revoked" CHECK ("usedAt" IS NULL OR "revokedAt" IS NULL);
