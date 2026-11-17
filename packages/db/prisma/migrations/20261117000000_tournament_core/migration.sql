-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Format" AS ENUM ('SINGLE_ELIMINATION', 'DOUBLE_ELIMINATION');

-- CreateEnum
CREATE TYPE "TournamentStatus" AS ENUM ('DRAFT', 'STARTED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "StageStatus" AS ENUM ('DRAFT', 'STARTED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('ADMIN', 'ORGANIZER');

-- CreateEnum
CREATE TYPE "BracketSide" AS ENUM ('WINNERS', 'LOSERS', 'GRAND_FINALS');

-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('PENDING', 'READY', 'IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "MatchOutcome" AS ENUM ('PLAYED', 'DQ');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Player" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Player_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Title" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Title_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Tournament" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "titleId" TEXT NOT NULL,
    "format" "Format" NOT NULL,
    "grandFinalsReset" BOOLEAN NOT NULL DEFAULT true,
    "status" "TournamentStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Tournament_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentRole" (
    "tournamentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TournamentRole_pkey" PRIMARY KEY ("tournamentId","userId")
);

-- CreateTable
CREATE TABLE "Participant" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "entryName" TEXT NOT NULL,
    "seed" INTEGER,
    "tournamentDqAt" TIMESTAMP(3),
    "tournamentDqById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Participant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Stage" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "cut" INTEGER,
    "poolCount" INTEGER NOT NULL,
    "defaultFirstTo" INTEGER NOT NULL,
    "status" "StageStatus" NOT NULL DEFAULT 'DRAFT',
    "startedAt" TIMESTAMP(3),
    "startedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Stage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FirstToOverride" (
    "stageId" TEXT NOT NULL,
    "side" "BracketSide" NOT NULL,
    "round" INTEGER NOT NULL,
    "firstTo" INTEGER NOT NULL,

    CONSTRAINT "FirstToOverride_pkey" PRIMARY KEY ("stageId","side","round")
);

-- CreateTable
CREATE TABLE "Pool" (
    "id" TEXT NOT NULL,
    "stageId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "label" TEXT,

    CONSTRAINT "Pool_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Match" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "poolId" TEXT NOT NULL,
    "side" "BracketSide" NOT NULL,
    "round" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "participantAId" TEXT,
    "participantBId" TEXT,
    "status" "MatchStatus" NOT NULL DEFAULT 'PENDING',
    "firstTo" INTEGER NOT NULL,
    "winnerId" TEXT,
    "outcome" "MatchOutcome",
    "scoreA" INTEGER,
    "scoreB" INTEGER,
    "dqParticipantId" TEXT,
    "reportedById" TEXT,
    "reportedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Match_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Placement" (
    "participantId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,

    CONSTRAINT "Placement_pkey" PRIMARY KEY ("participantId")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "Player_name_idx" ON "Player"("name");

-- CreateIndex
CREATE INDEX "Player_userId_idx" ON "Player"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Title_name_key" ON "Title"("name");

-- CreateIndex
CREATE INDEX "Tournament_titleId_idx" ON "Tournament"("titleId");

-- CreateIndex
CREATE INDEX "TournamentRole_userId_idx" ON "TournamentRole"("userId");

-- CreateIndex
CREATE INDEX "Participant_playerId_idx" ON "Participant"("playerId");

-- CreateIndex
CREATE INDEX "Participant_tournamentDqById_idx" ON "Participant"("tournamentDqById");

-- CreateIndex
CREATE UNIQUE INDEX "Participant_tournamentId_playerId_key" ON "Participant"("tournamentId", "playerId");

-- CreateIndex
CREATE UNIQUE INDEX "Participant_tournamentId_seed_key" ON "Participant"("tournamentId", "seed");

-- CreateIndex
CREATE INDEX "Stage_startedById_idx" ON "Stage"("startedById");

-- CreateIndex
CREATE UNIQUE INDEX "Stage_tournamentId_position_key" ON "Stage"("tournamentId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "Pool_stageId_number_key" ON "Pool"("stageId", "number");

-- CreateIndex
CREATE INDEX "Match_poolId_status_idx" ON "Match"("poolId", "status");

-- CreateIndex
CREATE INDEX "Match_participantAId_idx" ON "Match"("participantAId");

-- CreateIndex
CREATE INDEX "Match_participantBId_idx" ON "Match"("participantBId");

-- CreateIndex
CREATE INDEX "Match_winnerId_idx" ON "Match"("winnerId");

-- CreateIndex
CREATE INDEX "Match_dqParticipantId_idx" ON "Match"("dqParticipantId");

-- CreateIndex
CREATE INDEX "Match_reportedById_idx" ON "Match"("reportedById");

-- CreateIndex
CREATE UNIQUE INDEX "Match_tournamentId_side_round_position_key" ON "Match"("tournamentId", "side", "round", "position");

-- AddForeignKey
ALTER TABLE "Player" ADD CONSTRAINT "Player_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tournament" ADD CONSTRAINT "Tournament_titleId_fkey" FOREIGN KEY ("titleId") REFERENCES "Title"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentRole" ADD CONSTRAINT "TournamentRole_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentRole" ADD CONSTRAINT "TournamentRole_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Participant" ADD CONSTRAINT "Participant_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Participant" ADD CONSTRAINT "Participant_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Participant" ADD CONSTRAINT "Participant_tournamentDqById_fkey" FOREIGN KEY ("tournamentDqById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Stage" ADD CONSTRAINT "Stage_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Stage" ADD CONSTRAINT "Stage_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FirstToOverride" ADD CONSTRAINT "FirstToOverride_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "Stage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pool" ADD CONSTRAINT "Pool_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "Stage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_poolId_fkey" FOREIGN KEY ("poolId") REFERENCES "Pool"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_participantAId_fkey" FOREIGN KEY ("participantAId") REFERENCES "Participant"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_participantBId_fkey" FOREIGN KEY ("participantBId") REFERENCES "Participant"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_winnerId_fkey" FOREIGN KEY ("winnerId") REFERENCES "Participant"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_dqParticipantId_fkey" FOREIGN KEY ("dqParticipantId") REFERENCES "Participant"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_reportedById_fkey" FOREIGN KEY ("reportedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Placement" ADD CONSTRAINT "Placement_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "Participant"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ─── CHECK constraints (hand-written: Prisma can't express these) ─────────────
-- See docs/specs/tournament-core.md §2 and §4.3. Prisma ignores CHECK constraints when diffing,
-- so later migrations generated from schema.prisma leave them in place.

-- Participant
ALTER TABLE "Participant" ADD CONSTRAINT "Participant_seed_positive" CHECK ("seed" >= 1);

-- Stage
ALTER TABLE "Stage" ADD CONSTRAINT "Stage_position_positive" CHECK ("position" >= 1);
ALTER TABLE "Stage" ADD CONSTRAINT "Stage_cut_positive" CHECK ("cut" >= 1);
ALTER TABLE "Stage" ADD CONSTRAINT "Stage_poolCount_power_of_two"
  CHECK ("poolCount" >= 1 AND ("poolCount" & ("poolCount" - 1)) = 0);
-- Only the last Stage has no Cut, and it always has exactly 1 Pool (spec §4.1 rule 1).
ALTER TABLE "Stage" ADD CONSTRAINT "Stage_no_cut_means_one_pool" CHECK ("cut" IS NOT NULL OR "poolCount" = 1);
ALTER TABLE "Stage" ADD CONSTRAINT "Stage_defaultFirstTo_positive" CHECK ("defaultFirstTo" >= 1);
ALTER TABLE "Stage" ADD CONSTRAINT "Stage_startedAt_iff_started"
  CHECK (("status" = 'DRAFT') = ("startedAt" IS NULL));

-- FirstToOverride
ALTER TABLE "FirstToOverride" ADD CONSTRAINT "FirstToOverride_round_positive" CHECK ("round" >= 1);
ALTER TABLE "FirstToOverride" ADD CONSTRAINT "FirstToOverride_firstTo_positive" CHECK ("firstTo" >= 1);

-- Pool
ALTER TABLE "Pool" ADD CONSTRAINT "Pool_number_positive" CHECK ("number" >= 1);

-- Match: position and counters
ALTER TABLE "Match" ADD CONSTRAINT "Match_round_positive" CHECK ("round" >= 1);
ALTER TABLE "Match" ADD CONSTRAINT "Match_position_positive" CHECK ("position" >= 1);
ALTER TABLE "Match" ADD CONSTRAINT "Match_firstTo_positive" CHECK ("firstTo" >= 1);
ALTER TABLE "Match" ADD CONSTRAINT "Match_version_nonnegative" CHECK ("version" >= 0);

-- Match: Participants
ALTER TABLE "Match" ADD CONSTRAINT "Match_participants_distinct"
  CHECK ("participantAId" <> "participantBId");
-- Ready, In Progress and Completed all need both Participants known.
ALTER TABLE "Match" ADD CONSTRAINT "Match_participants_known"
  CHECK ("status" = 'PENDING' OR ("participantAId" IS NOT NULL AND "participantBId" IS NOT NULL));

-- Match: result present exactly when Completed
ALTER TABLE "Match" ADD CONSTRAINT "Match_result_iff_completed" CHECK (
  ("status" = 'COMPLETED'
    AND "winnerId" IS NOT NULL AND "outcome" IS NOT NULL AND "reportedAt" IS NOT NULL)
  OR
  ("status" <> 'COMPLETED'
    AND "winnerId" IS NULL AND "outcome" IS NULL
    AND "scoreA" IS NULL AND "scoreB" IS NULL AND "dqParticipantId" IS NULL
    AND "reportedById" IS NULL AND "reportedAt" IS NULL)
);

-- Match: the winner is one of the two Participants
ALTER TABLE "Match" ADD CONSTRAINT "Match_winner_is_participant"
  CHECK ("winnerId" IS NULL OR "winnerId" = "participantAId" OR "winnerId" = "participantBId");

-- Match: a Played result has a valid Score (winner has exactly First To Games, loser fewer) and no DQ;
-- a DQ result has no Score, and the DQ'd Participant is the loser.
ALTER TABLE "Match" ADD CONSTRAINT "Match_outcome_shape" CHECK (
  "outcome" IS NULL
  OR (
    "outcome" = 'PLAYED'
    AND "dqParticipantId" IS NULL
    AND "scoreA" IS NOT NULL AND "scoreB" IS NOT NULL AND "winnerId" IS NOT NULL
    AND "scoreA" >= 0 AND "scoreB" >= 0
    AND (
      ("winnerId" = "participantAId" AND "scoreA" = "firstTo" AND "scoreB" < "firstTo")
      OR ("winnerId" = "participantBId" AND "scoreB" = "firstTo" AND "scoreA" < "firstTo")
    )
  )
  OR (
    "outcome" = 'DQ'
    AND "scoreA" IS NULL AND "scoreB" IS NULL
    AND "dqParticipantId" IS NOT NULL AND "winnerId" IS NOT NULL
    AND "dqParticipantId" <> "winnerId"
    AND ("dqParticipantId" = "participantAId" OR "dqParticipantId" = "participantBId")
  )
);

-- Placement
ALTER TABLE "Placement" ADD CONSTRAINT "Placement_number_positive" CHECK ("number" >= 1);
