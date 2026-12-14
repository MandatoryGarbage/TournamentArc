import type { Match, Participant } from "@tournamentarc/db";
import {
  matchQueueInput,
  type MatchQueueInput,
  type MatchQueueParticipant,
  type MatchQueueRow,
} from "@tournamentarc/shared";
import { effectiveRoleOf } from "./effective-role";
import { parseInput, requireStaffRole, type Db } from "./operation";
import { roundNamer, roundNaming, type RoundNamer } from "./round-names";

// The Match queue (UI spec §6.1, CONTEXT.md): the Matches an Organizer can act on now.

/**
 * One snapshot, so the role check and the Matches agree even if Prisma splits the query. It takes no
 * Tournament lock: the queue is read often, and a read shouldn't wait on reports.
 */
const snapshot = { isolationLevel: "RepeatableRead" } as const;

/** Ready and In Progress, as the Match queue shows them: In Progress first. */
const groupOrder = { IN_PROGRESS: 0, READY: 1 } as const;

/**
 * Organizer (or Admin), read-only. The Match queue: every In Progress Match, then every Ready Match,
 * across the started Stages. Within each group, earliest Round first, then Winners Bracket before
 * Losers Bracket before Grand Finals, then by Pool and the Match's place in its Round. Pending and
 * Completed Matches are never in it.
 *
 * `poolId` narrows it to that Pool's Matches. A Pool that isn't in this Tournament has none.
 */
export async function matchQueue(
  db: Db,
  actingUserId: string,
  input: MatchQueueInput,
): Promise<MatchQueueRow[]> {
  const { tournamentId, poolId } = parseInput(matchQueueInput, input);

  const { matches, playing, naming } = await db.$transaction(async (tx) => {
    // Either Staff role will do: an Admin also counts as an Organizer.
    requireStaffRole(await effectiveRoleOf(tx, tournamentId, actingUserId), "ORGANIZER");

    const matches = await tx.match.findMany({
      where: {
        tournamentId,
        status: { in: ["READY", "IN_PROGRESS"] },
        ...(poolId && { poolId }),
        pool: { stage: { status: "STARTED" } },
      },
      // "join": one query, because sibling relations are otherwise loaded at once, which a transaction's one connection can't take.
      relationLoadStrategy: "join",
      include: { participantA: true, participantB: true, pool: { include: { stage: true } } },
      orderBy: [{ round: "asc" }, { side: "asc" }, { pool: { number: "asc" } }, { position: "asc" }],
    });
    // Who is playing right now, across every Pool: the Pool filter only narrows what's listed.
    const playing = await tx.match.findMany({
      where: { tournamentId, status: "IN_PROGRESS", pool: { stage: { status: "STARTED" } } },
      select: { id: true, participantAId: true, participantBId: true },
    });
    return { matches, playing, naming: await roundNaming(tx, tournamentId) };
  }, snapshot);

  // Array.prototype.sort is stable, so each group keeps the Round order from the query.
  const name = roundNamer(naming);
  return matches
    .map((m) => toRow(m, name, playing))
    .sort((a, b) => groupOrder[a.status] - groupOrder[b.status]);
}

function toRow(
  match: Match & {
    participantA: Participant | null;
    participantB: Participant | null;
    pool: { id: string; number: number; label: string | null; stage: { id: string; name: string } };
  },
  roundName: RoundNamer,
  playing: readonly { id: string; participantAId: string | null; participantBId: string | null }[],
): MatchQueueRow {
  if (match.status !== "READY" && match.status !== "IN_PROGRESS") {
    throw new Error(`Match ${match.id} is ${match.status}, so it isn't in the Match queue`);
  }
  return {
    matchId: match.id,
    version: match.version,
    status: match.status,
    // Calling is the last write an In Progress Match gets: any later one completes it, uncalls it or
    // clears it (a correction or an undone DQ), and so takes it out of In Progress. So while it's
    // In Progress, when it was last written is when it was called.
    calledAt: match.status === "IN_PROGRESS" ? match.updatedAt : null,
    stageId: match.pool.stage.id,
    stageName: match.pool.stage.name,
    poolId: match.pool.id,
    poolNumber: match.pool.number,
    poolLabel: match.pool.label,
    side: match.side,
    round: match.round,
    roundName: roundName(match),
    position: match.position,
    firstTo: match.firstTo,
    participantA: toParticipant(match, match.participantA),
    participantB: toParticipant(match, match.participantB),
    busyParticipantIds: busyParticipants(match, playing),
  };
}

/**
 * The Participants of a Ready round robin Match who are playing another Match, In Progress (round
 * robin spec §4.2). Nobody is marked in a Match that's itself In Progress, or outside a Pool.
 */
function busyParticipants(
  match: Match,
  playing: readonly { id: string; participantAId: string | null; participantBId: string | null }[],
): string[] {
  if (match.side !== "ROUND_ROBIN" || match.status !== "READY") return [];
  const busy = new Set(
    playing.flatMap((p) => (p.id === match.id ? [] : [p.participantAId, p.participantBId])),
  );
  return [match.participantAId, match.participantBId].filter(
    (id): id is string => id !== null && busy.has(id),
  );
}

function toParticipant(match: Match, participant: Participant | null): MatchQueueParticipant {
  // A Ready or In Progress Match has both Participants, and they were all seeded before Stage 1.
  if (!participant || participant.seed === null) {
    throw new Error(`Match ${match.id} is ${match.status} without two seeded Participants`);
  }
  return { participantId: participant.id, entryName: participant.entryName, seed: participant.seed };
}
