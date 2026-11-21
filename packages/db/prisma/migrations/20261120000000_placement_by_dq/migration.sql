-- A Placement records whether a DQ decided it (spec §4.6), so rankings can leave it out.
-- No operation stored Placements before this migration, so the table should be empty. Any rows
-- written by hand get false, and the default is dropped so every write has to say.

-- AlterTable
ALTER TABLE "Placement" ADD COLUMN     "byDq" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Placement" ALTER COLUMN "byDq" DROP DEFAULT;
