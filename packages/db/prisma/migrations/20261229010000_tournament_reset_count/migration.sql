-- How many times a Tournament has been reset to Draft (#330). A device holding Queued reports from
-- before a reset sees a higher count than theirs and discards them.
ALTER TABLE "Tournament" ADD COLUMN "resetCount" INTEGER NOT NULL DEFAULT 0;
