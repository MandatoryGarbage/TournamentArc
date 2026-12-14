import { snakePools, startRoundRobinStage, type StageProblem } from "@tournamentarc/bracket-engine";
import type { Match, Prisma } from "@tournamentarc/db";
import { seedMap } from "./bracket-state";
import { RuleViolationError, StagesBlockedError, StageWarningsNotAcceptedError } from "./errors";
import type { Tx } from "./operation";
import type { StoredStages } from "./stage-checks";
import { toEngineTieBreakers } from "./tournament-format";

// Starting Stage 1 when it's a round robin Stage (docs/specs/round-robin.md §4.1): every Match of
// every Pool is created at once, all Ready. Running them is #269.

/** Why a Tournament with a round robin Stage can't start yet, or `null` when it can. Shape 2 needs its Bracket built from the Qualifiers (#272). */
export function roundRobinStartBlock(stored: Pick<StoredStages, "format">): string | null {
  return stored.format === null
    ? null
    : "Starting a round robin Stage with a Bracket after it isn't available yet: the Bracket is built from the Qualifiers in a later release. Use the round robin-only Format to run Pools now.";
}

/**
 * Creates every Match of the round robin Stage `stageId`, all Ready, and returns them in schedule
 * order (Pool, then Round, then position). The caller has locked the Tournament, checked the Stage is
 * in Draft and updates it and the Tournament.
 *
 * Every Participant needs a Seed first (PARTICIPANTS_UNSEEDED). The round robin checks (spec §3.3) have
 * to pass for the actual Participants: blocked problems are StagesBlockedError, and warnings are
 * StageWarningsNotAcceptedError unless `acceptWarnings`. Returns the warnings accepted.
 */
export async function createRoundRobinMatches(
  tx: Tx,
  tournamentId: string,
  stageId: string,
  load: {
    blocked: readonly StageProblem[];
    warnings: readonly StageProblem[];
    participants: StoredStages["participants"];
    stored: StoredStages;
  },
  acceptWarnings: boolean,
): Promise<{ matches: Match[]; acceptedWarnings: StageProblem[] }> {
  const block = roundRobinStartBlock(load.stored);
  if (block) throw new RuleViolationError("BRACKET_AFTER_ROUND_ROBIN_NOT_BUILT", block);

  const unseeded = load.participants.filter((p) => !p.seeded);
  if (unseeded.length > 0) {
    throw new RuleViolationError(
      "PARTICIPANTS_UNSEEDED",
      `Every Participant needs a Seed before the first Stage starts: ${unseeded.map((p) => p.entryName).join(", ")} ${unseeded.length === 1 ? "has" : "have"} none`,
    );
  }
  if (load.blocked.length > 0) throw new StagesBlockedError(load.blocked, load.warnings);
  if (load.warnings.length > 0 && !acceptWarnings) throw new StageWarningsNotAcceptedError(load.warnings);

  const stage = await tx.stage.findUniqueOrThrow({
    where: { id: stageId },
    include: { pools: { orderBy: { number: "asc" } } },
  });
  const seeds = seedMap(load.participants);
  const pools = snakePools(
    load.participants.map((p) => p.seed),
    stage.poolCount,
  );
  const progression = startRoundRobinStage(
    {
      pools,
      firstTo: stage.defaultFirstTo,
      tieBreakers: toEngineTieBreakers(stage.tieBreakers),
      qualifiersPerPool: stage.qualifiersPerPool,
      // Nobody is DQ'd from a Tournament that hasn't started.
      dqFromTournament: [],
    },
    [],
  );
  if (progression.status === "rejected") {
    throw new Error(`The engine refused to start ${stage.name}: ${progression.message}`);
  }

  const data: Prisma.MatchCreateManyInput[] = progression.matches.map((m) => {
    const pool = stage.pools[m.position.pool - 1];
    if (!pool) throw new Error(`${stage.name} has no stored Pool ${m.position.pool}`);
    return {
      tournamentId,
      poolId: pool.id,
      side: "ROUND_ROBIN",
      round: m.position.round,
      position: m.position.position,
      participantAId: seeds.participantIdOf(m.participantA),
      participantBId: seeds.participantIdOf(m.participantB),
      status: "READY",
      firstTo: m.firstTo,
    };
  });
  const rows = await tx.match.createManyAndReturn({ data });
  const poolNumber = new Map(stage.pools.map((p) => [p.id, p.number]));
  rows.sort(
    (a, b) =>
      poolNumber.get(a.poolId)! - poolNumber.get(b.poolId)! || a.round - b.round || a.position - b.position,
  );
  return { matches: rows, acceptedWarnings: [...load.warnings] };
}
