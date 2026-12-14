import {
  roundRobinRounds,
  snakePools,
  tournamentLayout,
  type ScheduledRound,
  type PoolLayout,
  type StageLayout,
  type StageProblem,
  type TournamentLayout,
} from "@tournamentarc/bracket-engine";
import { previewBracketInput, type PreviewBracketInput } from "@tournamentarc/shared";
import { lockTournament, parseInput, type Db } from "./operation";
import { checkStored, storedStages, toEngineFormat, type SeededParticipant } from "./stage-checks";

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

/** A round robin Pool as it will be played: who's in it, and its Rounds (round-robin spec §2.3, §6). */
export interface RoundRobinPoolPreview {
  poolId: string;
  /** From 1. */
  number: number;
  /** The Participants snaked into it, top Seed first. */
  participants: SeededParticipant[];
  /** Its Rounds, each Match with the higher Seed first, and who sits out an odd Pool's Round. */
  rounds: (Omit<ScheduledRound, "matches" | "sitsOut"> & {
    matches: { position: number; a: SeededParticipant; b: SeededParticipant }[];
    sitsOut: SeededParticipant | null;
  })[];
}

export type BracketPreview =
  | {
      /** Stage 1 is a round robin Stage: its Pools and schedule. Its Bracket, if any, comes with #272. */
      status: "roundRobin";
      stageId: string;
      stageName: string;
      pools: RoundRobinPoolPreview[];
      participants: SeededParticipant[];
      /** The round robin Stage checks (spec §3.3). Blocked ones leave `pools` empty. */
      blocked: StageProblem[];
      warnings: StageProblem[];
    }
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
 * a Seed yet are placed after every seeded one and marked unseeded.
 */
export async function previewBracket(
  db: Db,
  actingUserId: string,
  input: PreviewBracketInput,
): Promise<BracketPreview> {
  const { tournamentId } = parseInput(previewBracketInput, input);

  return db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ADMIN");

    const storedAll = await storedStages(tx, tournamentId);
    const { format, input: stored, participants, stages: stageRows } = storedAll;
    if (storedAll.roundRobin) {
      const check = checkStored(storedAll);
      const row = stageRows[0]!;
      const bySeed = new Map(participants.map((p) => [p.seed, p]));
      const poolCount = storedAll.definitions[0]!.pools;
      // Pools of fewer than 3 or more than 8 can't be played: the checks say so instead.
      const pools =
        check.blocked.length > 0 || participants.length === 0
          ? []
          : snakePools(
              participants.map((p) => p.seed),
              poolCount,
            ).map((seeds, i): RoundRobinPoolPreview => ({
              poolId: row.poolIds[i]!,
              number: i + 1,
              participants: seeds.map((seed) => bySeed.get(seed)!),
              rounds: roundRobinRounds(seeds).map((r) => ({
                round: r.round,
                matches: r.matches.map((m) => ({
                  position: m.position,
                  a: bySeed.get(m.participantA)!,
                  b: bySeed.get(m.participantB)!,
                })),
                sitsOut: r.sitsOut === null ? null : bySeed.get(r.sitsOut)!,
              })),
            }));
      return {
        status: "roundRobin",
        stageId: row.id,
        stageName: row.name,
        pools,
        participants,
        blocked: check.blocked,
        warnings: check.warnings,
      };
    }
    if (!format) throw new Error(`Tournament ${tournamentId} has no Stages`);

    const result = tournamentLayout({ ...stored, format: toEngineFormat(format) });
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
          if (i > 0) return { ...pool, poolId: row.poolIds[p]!, participantsInPool: null, byes: null };
          const slots = layout.bracket.slots.slice(pool.slots.start, pool.slots.end);
          const inPool = slots
            .flatMap((seed) => (seed === null ? [] : [bySeed.get(seed)!]))
            .sort((a, b) => a.seed - b.seed);
          return {
            ...pool,
            poolId: row.poolIds[p]!,
            participantsInPool: inPool,
            byes: slots.length - inPool.length,
          };
        }),
      };
    });

    return { status: "ok", layout, stages, participants, warnings: result.warnings };
  });
}
