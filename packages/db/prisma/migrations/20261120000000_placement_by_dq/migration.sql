-- A Placement records whether a DQ decided it (spec §4.6), so rankings can leave it out.
-- No operation stored Placements before this migration, so the table is empty and the column needs
-- no default.

-- AlterTable
ALTER TABLE "Placement" ADD COLUMN     "byDq" BOOLEAN NOT NULL;
