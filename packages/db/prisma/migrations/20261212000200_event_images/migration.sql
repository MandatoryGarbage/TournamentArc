-- An Event can have a banner and a logo (docs/specs/events.md §2.2, ADR-0006).
--
-- Additive only (ADR-0004): two nullable columns the code already deployed never reads or writes.
-- ON DELETE SET NULL because the purge job deletes an Image row 7 days after it's removed.

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "bannerImageId" TEXT,
ADD COLUMN     "logoImageId" TEXT;

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_bannerImageId_fkey" FOREIGN KEY ("bannerImageId") REFERENCES "Image"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_logoImageId_fkey" FOREIGN KEY ("logoImageId") REFERENCES "Image"("id") ON DELETE SET NULL ON UPDATE CASCADE;
