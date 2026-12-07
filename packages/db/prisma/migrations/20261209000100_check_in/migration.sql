-- Check-in (docs/specs/registration.md §6): a per-Tournament option, opened and closed by hand, and on
-- each Participant when they checked in and who checked them in.
--
-- Additive only (ADR-0005): new columns with defaults (or nullable), which the code already deployed
-- never reads or writes, so it's safe to run against it.

-- AlterTable
ALTER TABLE "Tournament" ADD COLUMN "checkInEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "checkInOpen" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Participant" ADD COLUMN "checkedInAt" TIMESTAMP(3),
ADD COLUMN "checkedInById" TEXT;

-- CreateIndex
CREATE INDEX "Participant_checkedInById_idx" ON "Participant"("checkedInById");

-- AddForeignKey
ALTER TABLE "Participant" ADD CONSTRAINT "Participant_checkedInById_fkey" FOREIGN KEY ("checkedInById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
