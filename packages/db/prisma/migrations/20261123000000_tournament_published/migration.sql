-- Whether a Tournament is Published (ui-core spec §5.3). New Tournaments start Unpublished.
-- A Tournament that has already started stays Published from then on, so existing ones out of
-- Draft start Published.

-- AlterTable
ALTER TABLE "Tournament" ADD COLUMN     "published" BOOLEAN NOT NULL DEFAULT false;

UPDATE "Tournament" SET "published" = true WHERE "status" <> 'DRAFT';
