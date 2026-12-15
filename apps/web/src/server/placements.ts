import {
  roundRobinBracketPlacements,
  tournamentPlacements,
  tournamentProgress,
  type MatchState,
} from "@tournamentarc/bracket-engine";
import type { Placement } from "@tournamentarc/db";
import type { TournamentFormat } from "@tournamentarc/shared";
import {
  playerPlacementsInput,
  tournamentPlacementsInput,
  type PlayerPlacementsInput,
  type TournamentPlacementsInput,
} from "@tournamentarc/shared";
import type { LoadedBracket } from "./bracket-state";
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

/**
 * Replaces the Tournament's stored Placements with the engine's, for `matches` (every Match of the
 * Tournament, as they now are). While the Tournament isn't complete it stores none. Running it again
 * on the same Matches gives the same rows, so it's safe to call after any write that might complete
 * the Tournament, or reopen one that was complete (a correction or a DQ undone, spec §4.4–4.5).
 *
 * Participants who never played a Match get no Placement, so get no row. Each row keeps whether a
 * DQ decided it, so rankings can leave those out.
 *
 * Call it in the transaction that writes the Matches, after lockTournament.
 */
export async function storePlacements(
  tx: Tx,
  bracket: LoadedBracket,
  matches: readonly MatchState[],
): Promise<Placement[]> {
  await tx.placement.deleteMany({ where: { participant: { tournamentId: bracket.tournamentId } } });
  if (!tournamentProgress(bracket.running, matches).completed) return [];

  // With Pools before the Bracket, Qualifiers get theirs from the Bracket and everyone else shares one by
  // Finish (round-robin spec §5), in Tournament Seeds; otherwise the Bracket's Seeds are the Tournament's.
  const { pools } = bracket;
  const placed = pools
    ? roundRobinBracketPlacements(pools.roundRobin.stage, pools.roundRobin.matches, bracket.running, matches)
    : tournamentPlacements(bracket.running, matches);
  const seeds = pools ? pools.roundRobin.seeds : bracket.seeds;
  const data = placed.flatMap((p) =>
    p.placement === null
      ? []
      : [{ participantId: seeds.participantIdOf(p.seed), number: p.placement, byDq: p.byDq }],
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
