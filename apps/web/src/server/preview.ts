import {
  projectRoundRobinBracket,
  projectSequence,
  roundRobinRounds,
  sequenceLayout,
  snakePools,
  tournamentLayout,
  type ScheduledRound,
  type PoolLayout,
  type StageLayout,
  type StageProblem,
  type TournamentLayout,
} from "@tournamentarc/bracket-engine";
import { previewBracketInput, type PreviewBracketInput } from "@tournamentarc/shared";
import { lockTournament, parseInput, type Db, type Tx } from "./operation";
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

/** A round robin Stage or a Bracket of a previewed sequence. */
export type PreviewSegment =
  | {
      kind: "roundRobin";
      stageId: string;
      stageName: string;
      /** Its Pools, with the Participants projected into them after the first segment. */
      pools: RoundRobinPoolPreview[];
      projected: boolean;
    }
  | {
      kind: "bracket";
      layout: TournamentLayout;
      stages: StagePreview[];
      /** By the Seed the layout uses: the Entry Seed after a hand-over. */
      participants: SeededParticipant[];
      projected: boolean;
    };

export type BracketPreview =
  | {
      /** Stage 1 is a round robin Stage: its Pools and schedule, and the Bracket after them if there is one. */
      status: "roundRobin";
      stageId: string;
      stageName: string;
      pools: RoundRobinPoolPreview[];
      participants: SeededParticipant[];
      /**
       * Pools before a Bracket: the Bracket laid out for the Cut, with the Qualifiers projected from the
       * Pools (the higher Seed wins every Match, round-robin spec §6). `participants` are Entry Seeds
       * (`seed`) with the Participant projected into each, and `stages` are the Bracket's own Stages.
       * `null` for a round robin-only Tournament, or while the checks block the Pools or the Bracket.
       */
      bracket?: {
        layout: TournamentLayout;
        stages: StagePreview[];
        participants: SeededParticipant[];
        reset: boolean;
      } | null;
      /** The round robin Stage checks (spec §3.3). Blocked ones leave `pools` empty. */
      blocked: StageProblem[];
      warnings: StageProblem[];
    }
  | {
      /**
       * Any other sequence of Stages (stage-sequences spec): each round robin Stage and each Bracket in
       * order, every one after the first with the Participants projected into it (the higher Seed wins
       * every Match, spec §7).
       */
      status: "sequence";
      segments: PreviewSegment[];
      participants: SeededParticipant[];
      reset: boolean;
      /** The projected Tournament winner. */
      winner: SeededParticipant;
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
    // Anything but the earlier shapes (one Bracket, or one round robin Stage and one Bracket) is previewed as a sequence.
    const earlierShape = stored.stages.length > 0 || storedAll.definitions.length === 1;
    if (storedAll.definitions.length > 0 && !earlierShape)
      return previewSequence(tx, tournamentId, storedAll);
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
        bracket: await projectedBracket(tx, tournamentId, storedAll),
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
    const stages = previewStages(layout, stageRows, bySeed);

    return { status: "ok", layout, stages, participants, warnings: result.warnings };
  });
}

/** The layout's Stages as the preview shows them, with the Participants (by the Seed the layout uses) in each first-Stage Pool. */
function previewStages(
  layout: TournamentLayout,
  stageRows: { id: string; name: string; poolIds: string[] }[],
  bySeed: ReadonlyMap<number, SeededParticipant>,
): StagePreview[] {
  return layout.stages.map((stage, i): StagePreview => {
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
}

/**
 * The Bracket after round robin Pools for the Participants entered so far (round-robin spec §6): laid
 * out for the Cut, with the Qualifiers projected from the Pools as if the higher Seed won every Match and
 * placed by Entry Seed. `null` while the Stages or Pools are blocked.
 */
async function projectedBracket(
  tx: Tx,
  tournamentId: string,
  stored: Awaited<ReturnType<typeof storedStages>>,
): Promise<Extract<BracketPreview, { status: "roundRobin" }>["bracket"]> {
  const rr = stored.definitions[0];
  const cut = stored.stages[0]!.row.cut;
  if (stored.input.stages.length === 0 || !stored.format || rr?.format !== "roundRobin") return null;
  if (cut === null || cut < 2) return null;
  const bracketInput = {
    seeds: Array.from({ length: cut }, (_, i) => i + 1),
    stages: stored.input.stages,
  };
  if (stored.participants.length === 0 || checkStored(stored).blocked.length > 0) return null;
  const layout = tournamentLayout({ ...bracketInput, format: toEngineFormat(stored.format) });
  if (layout.status !== "ok") return null;
  const { grandFinalsReset } = await tx.tournament.findUniqueOrThrow({
    where: { id: tournamentId },
    select: { grandFinalsReset: true },
  });
  const projection = projectRoundRobinBracket(
    {
      pools: snakePools(
        stored.participants.map((p) => p.seed),
        rr.pools,
      ),
      firstTo: rr.firstTo,
      tieBreakers: rr.tieBreakers,
      qualifiersPerPool: rr.qualifiersPerPool,
      dqFromTournament: [],
    },
    [],
    { layout: layout.layout, reset: grandFinalsReset },
  );
  const bySeed = new Map(stored.participants.map((p) => [p.seed, p]));
  const placed = projection.seeding.order.flatMap((seed, i) =>
    seed === null ? [] : [{ ...bySeed.get(seed)!, seed: i + 1 }],
  );
  return {
    layout: layout.layout,
    stages: previewStages(layout.layout, stored.stages.slice(1), new Map(placed.map((p) => [p.seed, p]))),
    participants: placed,
    reset: grandFinalsReset,
  };
}

/**
 * A sequence of Stages as it will be played (stage-sequences spec §7), each Stage after the first with
 * the Participants projected into it: round robin Stages as Pools with their Rounds, Brackets laid out
 * for the Participants they get, by Entry Seed. Blocked while the checks block the Stages.
 */
async function previewSequence(
  tx: Tx,
  tournamentId: string,
  stored: Awaited<ReturnType<typeof storedStages>>,
): Promise<BracketPreview> {
  const { participants } = stored;
  const check = checkStored(stored);
  const result = sequenceLayout({ seeds: participants.map((p) => p.seed), stages: stored.definitions });
  if (check.blocked.length > 0 || result.status !== "ok") {
    return { status: "blocked", blocked: check.blocked, warnings: check.warnings, participants };
  }
  const { grandFinalsReset } = await tx.tournament.findUniqueOrThrow({
    where: { id: tournamentId },
    select: { grandFinalsReset: true },
  });
  const projection = projectSequence({
    layout: result.layout,
    matches: [],
    reset: grandFinalsReset,
    dqFromTournament: [],
  });
  const bySeed = new Map(participants.map((p) => [p.seed, p]));
  const segments = projection.segments.map(({ segment }, i): PreviewSegment => {
    const placed = (local: number): SeededParticipant => ({
      ...bySeed.get(segment.toSeed.get(local)!)!,
      seed: local,
    });
    const stageRows = segment.layout.stages.map((n) => stored.stages[n - 1]!);
    if (segment.layout.kind === "roundRobin") {
      const row = stageRows[0]!;
      const pools = (segment.roundRobin!.pools as number[][]).map((seeds, p): RoundRobinPoolPreview => ({
        poolId: row.poolIds[p]!,
        number: p + 1,
        participants: seeds.map(placed),
        rounds: roundRobinRounds(seeds).map((r) => ({
          round: r.round,
          matches: r.matches.map((m) => ({
            position: m.position,
            a: placed(m.participantA),
            b: placed(m.participantB),
          })),
          sitsOut: r.sitsOut === null ? null : placed(r.sitsOut),
        })),
      }));
      return { kind: "roundRobin", stageId: row.id, stageName: row.name, pools, projected: i > 0 };
    }
    const all = [...segment.toSeed.keys()].map(placed);
    return {
      kind: "bracket",
      layout: segment.layout.layout,
      stages: previewStages(segment.layout.layout, stageRows, new Map(all.map((p) => [p.seed, p]))),
      participants: all.sort((a, b) => a.seed - b.seed),
      projected: i > 0,
    };
  });
  return {
    status: "sequence",
    segments,
    participants,
    reset: grandFinalsReset,
    winner: bySeed.get(projection.winner)!,
    warnings: check.warnings,
  };
}
