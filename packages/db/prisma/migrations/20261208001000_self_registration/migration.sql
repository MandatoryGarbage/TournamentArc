-- Self-registration (docs/specs/registration.md §2, §3.1): whether a standalone Tournament is open for
-- Players to register themselves, and at most one Player per User.
--
-- Additive only (ADR-0004): a column with a default that code already deployed never reads, and a unique
-- index that existing data satisfies (nothing links a User to a Player yet, so no User has two).

-- AlterTable
ALTER TABLE "Tournament" ADD COLUMN "registrationOpen" BOOLEAN NOT NULL DEFAULT false;

-- DropIndex
DROP INDEX "Player_userId_idx";

-- CreateIndex
CREATE UNIQUE INDEX "Player_userId_key" ON "Player"("userId");
