import {
  tournamentLayout,
  type PoolLayout,
  type StageLayout,
  type StageProblem,
  type TournamentLayout,
} from "@tournamentarc/bracket-engine";
import { previewBracketInput, type PreviewBracketInput } from "@tournamentarc/shared";
import { lockTournament, parseInput, type Db } from "./operation";
import { storedStages, toEngineFormat, type SeededParticipant } from "./stage-checks";

export interface PoolPreview extends PoolLayout {
  poolId: string;
  /**
   * First Stage only: the Participants who start in this Pool, top Seed first. `null` in later
   * Stages, whose Participants are the Qualifiers from the Stage before.
   */
  participantsInPool: SeededParticipant[] | null;
  /** First Stage only: how many of the Pool's Bracket slots are Byes. `null` in later Stages. */
  byes: number | null;
}

export interface StagePreview extends Omit<StageLayout, "pools"> {
  stageId: string;
  name: string;
  pools: PoolPreview[];
}

export type BracketPreview =
  | {
      status: "ok";
      /** The engine's layout. It names Participants by Seed: look them up in `participants`. */
      layout: TournamentLayout;
      stages: StagePreview[];
      /** Every Participant, top Seed first, including placeholder Seeds for unseeded ones. */
      participants: SeededParticipant[];
      /** Warnings from the Stage checks (spec §4.1 rule 6), which the Admin can accept. */
      warnings: StageProblem[];
    }
  | {
      /** The Stages can't be laid out yet. Nothing is laid out; `blocked` says why. */
      status: "blocked";
      blocked: StageProblem[];
      warnings: StageProblem[];
      participants: SeededParticipant[];
    };

/**
 * Admin only, read-only. Lays out the Bracket for the current Participants, Seeds, Stages and
 * Format (spec §3.1), including each first-Stage Pool's Participants and Byes. Participants without
 * a Seed yet are placed after every seeded one, in the order they were added, and marked unseeded.
 */
export async function previewBracket(
  db: Db,
  actingUserId: string,
  input: PreviewBracketInput,
): Promise<BracketPreview> {
  const { tournamentId } = parseInput(previewBracketInput, input);

  return db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ADMIN");

    const [{ input: stored, participants }, tournament, stageRows] = await Promise.all([
      storedStages(tx, tournamentId),
      tx.tournament.findUniqueOrThrow({ where: { id: tournamentId }, select: { format: true } }),
      tx.stage.findMany({
        where: { tournamentId },
        orderBy: { position: "asc" },
        select: { id: true, name: true, pools: { orderBy: { number: "asc" }, select: { id: true } } },
      }),
    ]);

    const result = tournamentLayout({ ...stored, format: toEngineFormat(tournament.format) });
    if (result.status === "blocked") {
      return { status: "blocked", blocked: result.blocked, warnings: result.warnings, participants };
    }

    const { layout } = result;
    const bySeed = new Map(participants.map((p) => [p.seed, p]));
    const stages = layout.stages.map((stage, i): StagePreview => {
      const row = stageRows[i]!;
      return {
        ...stage,
        stageId: row.id,
        name: row.name,
        pools: stage.pools.map((pool, p): PoolPreview => {
          if (i > 0) return { ...pool, poolId: row.pools[p]!.id, participantsInPool: null, byes: null };
          const slots = layout.bracket.slots.slice(pool.slots.start, pool.slots.end);
          const inPool = slots
            .flatMap((seed) => (seed === null ? [] : [bySeed.get(seed)!]))
            .sort((a, b) => a.seed - b.seed);
          return {
            ...pool,
            poolId: row.pools[p]!.id,
            participantsInPool: inPool,
            byes: slots.length - inPool.length,
          };
        }),
      };
    });

    return { status: "ok", layout, stages, participants, warnings: result.warnings };
  });
}
