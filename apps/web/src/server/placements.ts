import {
  resolveSequence,
  sequencePlacements,
  type SegmentMatches,
  type SequenceRun,
} from "@tournamentarc/bracket-engine";
import type { Placement } from "@tournamentarc/db";
import type { TournamentFormat } from "@tournamentarc/shared";
import {
  playerPlacementsInput,
  tournamentPlacementsInput,
  type PlayerPlacementsInput,
  type TournamentPlacementsInput,
} from "@tournamentarc/shared";
import { withSegmentMatches, type LoadedSequence } from "./sequence-state";
import { NotFoundError } from "./errors";
import { parseInput, type Db, type Tx } from "./operation";
import { tournamentFormat } from "./tournament-format";

// Placements (spec §3.3, §4.6). The engine derives them from Match results. They're stored once the
// Tournament completes, so the per-Player read (the base for future rankings) doesn't recompute
// every Tournament's Bracket.

/**
 * The reads run in one repeatable-read transaction, so a Tournament's status and its Placements come
 * from one snapshot even if Prisma splits the query, and a correction can't change them in between.
 */
const snapshot = { isolationLevel: "RepeatableRead" } as const;

/** Whether the last Stage of the run is Completed: the Tournament is. */
export function runComplete(run: SequenceRun): boolean {
  const last = resolveSequence(run).at(-1);
  return last?.status === "known" && last.complete;
}

/**
 * Keeps the Tournament's stored Placements in step with its Matches (spec §3.3, stage-sequences §6):
 * `matches` is one segment's Match states after a write (`segment` is its index). They're stored once
 * the Tournament completes, deleted when a correction reopens it, and recomputed when a correction
 * leaves it complete, so this is the one place they're written. Running it again on the same Matches
 * gives the same rows. While the Tournament isn't complete (before or after) it does nothing.
 *
 * Participants who never played a Match get no Placement, so get no row. Each row keeps whether a
 * DQ decided it, so rankings can leave those out.
 *
 * Call it in the transaction that writes the Matches, after lockTournament.
 */
export async function syncPlacements(
  tx: Tx,
  sequence: LoadedSequence,
  segment: number,
  matches: SegmentMatches,
): Promise<Placement[]> {
  const after = withSegmentMatches(sequence.run, segment, matches);
  const completeAfter = runComplete(after);
  if (!completeAfter && !runComplete(sequence.run)) return [];
  await tx.placement.deleteMany({ where: { participant: { tournamentId: sequence.tournamentId } } });
  if (!completeAfter) return [];
  const data = sequencePlacements(after).flatMap((p) =>
    p.placement === null
      ? []
      : [
          {
            participantId: sequence.tournamentSeeds.participantIdOf(p.seed),
            number: p.placement,
            byDq: p.byDq,
          },
        ],
  );
  return tx.placement.createManyAndReturn({ data });
}

/** One Participant's Placement in a Tournament. */
export interface TournamentPlacement {
  participantId: string;
  playerId: string;
  entryName: string;
  /** 1 for the winner. Everyone knocked out in the same Round shares one. */
  number: number;
  /** Whether a DQ decided it. Rankings can leave these out. */
  byDq: boolean;
}

/**
 * Public. A Tournament's Placements, by Placement and then Seed. Empty until the Tournament is
 * completed. Participants who never played a Match get no Placement, so aren't listed.
 */
export async function placementsForTournament(
  db: Db,
  input: TournamentPlacementsInput,
): Promise<TournamentPlacement[]> {
  const { tournamentId } = parseInput(tournamentPlacementsInput, input);

  const tournament = await db.$transaction(
    (tx) =>
      tx.tournament.findFirst({
        where: { id: tournamentId, deletedAt: null },
        select: {
          status: true,
          participants: {
            where: { placement: { isNot: null } },
            select: { id: true, playerId: true, entryName: true, placement: true },
            orderBy: [{ placement: { number: "asc" } }, { seed: "asc" }],
          },
        },
      }),
    snapshot,
  );
  if (!tournament) throw new NotFoundError("Tournament", tournamentId);
  if (tournament.status !== "COMPLETED") return [];

  return tournament.participants.map((p) => ({
    participantId: p.id,
    playerId: p.playerId,
    entryName: p.entryName,
    number: p.placement!.number,
    byDq: p.placement!.byDq,
  }));
}

/** One of a Player's Placements, with the Tournament it's from. */
export interface PlayerPlacement {
  tournamentId: string;
  tournamentName: string;
  titleId: string;
  titleName: string;
  format: TournamentFormat;
  /** How many Participants the Tournament had, so a Placement can be read against its size. */
  participantCount: number;
  participantId: string;
  /** The name the Player entered this Tournament under. */
  entryName: string;
  number: number;
  /** Whether a DQ decided it. Rankings can leave these out. */
  byDq: boolean;
}

/**
 * Public. A Player's Placements across every completed Tournament they entered, oldest Tournament
 * first. Tournaments still running, and ones where the Player never played a Match, aren't listed.
 */
export async function placementsForPlayer(db: Db, input: PlayerPlacementsInput): Promise<PlayerPlacement[]> {
  const { playerId } = parseInput(playerPlacementsInput, input);

  const player = await db.$transaction(
    (tx) =>
      tx.player.findUnique({
        where: { id: playerId },
        select: {
          participants: {
            where: { placement: { isNot: null }, tournament: { status: "COMPLETED" } },
            select: {
              id: true,
              entryName: true,
              placement: true,
              tournament: {
                select: {
                  id: true,
                  name: true,
                  stages: { select: { format: true }, orderBy: { position: "asc" } },
                  title: { select: { id: true, name: true } },
                  _count: { select: { participants: true } },
                },
              },
            },
            orderBy: [{ tournament: { createdAt: "asc" } }, { tournamentId: "asc" }],
          },
        },
      }),
    snapshot,
  );
  if (!player) throw new NotFoundError("Player", playerId);

  return player.participants.map(({ tournament, placement, ...p }) => ({
    tournamentId: tournament.id,
    tournamentName: tournament.name,
    titleId: tournament.title.id,
    titleName: tournament.title.name,
    format: tournamentFormat(tournament.stages),
    participantCount: tournament._count.participants,
    participantId: p.id,
    entryName: p.entryName,
    number: placement!.number,
    byDq: placement!.byDq,
  }));
}
