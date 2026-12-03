-- Custom Round names (CONTEXT.md, Round): names an Admin gave Rounds by hand. Stored with the Format
-- and Bracket size they were written for, as { format, size, names }, and ignored once either changes.
-- Display only. Existing Tournaments have none.

-- AlterTable
ALTER TABLE "Tournament" ADD COLUMN     "roundNames" JSONB;
