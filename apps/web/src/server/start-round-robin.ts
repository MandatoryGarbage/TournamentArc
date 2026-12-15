import { startRoundRobinStage, type RoundRobinMatchState } from "@tournamentarc/bracket-engine";
import type { Match, Prisma } from "@tournamentarc/db";
import type { Tx } from "./operation";
import { resultColumns, type LoadedRoundRobin } from "./round-robin-state";

// Starting a round robin Stage (docs/specs/round-robin.md §4.1): every Match of every Pool is created
// at once, all Ready, except those of a Participant already DQ'd from the Tournament, which complete
// as DQ losses (docs/specs/stage-sequences.md §5).

/**
 * Every Match of the round robin Stage `loaded` (not started yet), as it'd be stored: nothing is written
 * (createRoundRobinMatches does that). The caller has checked the Stage is in Draft and, for Stage 1,
 * the Participants, checks and warnings.
 */
export function planRoundRobinMatches(loaded: LoadedRoundRobin): {
  data: Prisma.MatchCreateManyInput[];
  /** Every Match is already Completed (everyone left in a Pool was DQ'd), so the Stage is too. */
  complete: boolean;
  /** The engine's Match states as the Stage starts. */
  states: RoundRobinMatchState[];
} {
  const progression = startRoundRobinStage(loaded.stage, []);
  if (progression.status === "rejected") {
    throw new Error(`The engine refused to start ${loaded.stageRow.name}: ${progression.message}`);
  }
  const now = new Date();
  const data = progression.matches.map((m): Prisma.MatchCreateManyInput => {
    const poolId = loaded.poolIds[m.position.pool - 1];
    if (!poolId) throw new Error(`${loaded.stageRow.name} has no stored Pool ${m.position.pool}`);
    return {
      tournamentId: loaded.tournamentId,
      poolId,
      side: "ROUND_ROBIN",
      round: m.position.round,
      position: m.position.position,
      participantAId: loaded.seeds.participantIdOf(m.participantA),
      participantBId: loaded.seeds.participantIdOf(m.participantB),
      firstTo: m.firstTo,
      ...resultColumns(m, loaded.seeds),
      reportedAt: m.status === "completed" ? now : null,
    };
  });
  return { data, complete: data.every((m) => m.status === "COMPLETED"), states: progression.matches };
}

/**
 * Stores the Matches planRoundRobinMatches gave, and returns them in schedule order (Pool, then
 * Round, then position). The caller has locked the Tournament and updates the Stage and Tournament.
 */
export async function createRoundRobinMatches(
  tx: Tx,
  stageId: string,
  data: Prisma.MatchCreateManyInput[],
): Promise<Match[]> {
  const rows = await tx.match.createManyAndReturn({ data });
  const pools = await tx.pool.findMany({ where: { stageId }, select: { id: true, number: true } });
  const poolNumber = new Map(pools.map((p) => [p.id, p.number]));
  return rows.sort(
    (a, b) =>
      poolNumber.get(a.poolId)! - poolNumber.get(b.poolId)! || a.round - b.round || a.position - b.position,
  );
}
