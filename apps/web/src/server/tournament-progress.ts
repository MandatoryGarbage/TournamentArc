import { bracketSize, roundName, type BracketSide, type RoundNaming } from "@tournamentarc/bracket-engine";
import type { Prisma } from "@tournamentarc/db";
import { activeRoundNames, roundNamingThreshold } from "@tournamentarc/shared";
import { bracketsOf, type BracketMatchSide } from "./tournament-format";

// "Where a running Tournament is" (docs/specs/events.md §6.2, stage-sequences spec §8), as its card on
// the Event page and on Home says it, by the form of the Stage it's in: the Round being played and how
// many Matches are on now ("Winners Top 8 · 3 on now") for a Bracket, or how many Matches are played
// ("Pools · 7 of 21 played · 2 on now") for a round robin Stage. Read from the Matches that can be
// played (Ready or In Progress) and the round robin Matches played, so it needs no bracket engine run.

/** What to select on a Tournament to work out its progress with `progressOf`. */
export const progressSelect = {
  nameRoundsFrom: true,
  status: true,
  _count: { select: { participants: true } },
  stages: {
    select: {
      id: true,
      position: true,
      name: true,
      startedAt: true,
      format: true,
      cut: true,
      roundNames: true,
    },
    orderBy: { position: "asc" },
  },
  matches: {
    where: {
      OR: [{ status: { in: ["READY", "IN_PROGRESS"] } }, { side: "ROUND_ROBIN", status: "COMPLETED" }],
    },
    select: {
      side: true,
      round: true,
      status: true,
      bracketId: true,
      pool: { select: { stage: { select: { position: true } } } },
    },
  },
} satisfies Prisma.TournamentSelect;

export type ProgressRow = Prisma.TournamentGetPayload<{ select: typeof progressSelect }>;

const engineSide: Record<BracketMatchSide, BracketSide> = {
  WINNERS: "winners",
  LOSERS: "losers",
  GRAND_FINALS: "grandFinals",
};

/** Losers over Winners when they tie on Round; Grand Finals beats both. */
const sideRank: Record<BracketMatchSide, number> = { WINNERS: 0, LOSERS: 1, GRAND_FINALS: 2 };

/**
 * Where a running round robin Stage is (user decision 2026-12-14, round-robin spec §1 row 20): "Pools · 7
 * of 21 played · 2 on now", or just "Pools · 7 of 21 played" while nothing is on now, as a Bracket
 * Round is shown without "on now". Every Match exists from the start and none is ever Pending, so the
 * Matches left to play and the ones played make up the total.
 */
function roundRobinProgress(row: ProgressRow, position: number): string {
  const inStage = row.matches.filter((m) => m.side === "ROUND_ROBIN" && m.pool.stage.position === position);
  const played = inStage.filter((m) => m.status === "COMPLETED").length;
  const onNow = inStage.filter((m) => m.status === "IN_PROGRESS").length;
  const stage = row.stages.find((s) => s.position === position);
  const where = `${stage?.name ?? "Round robin"} · ${played} of ${inStage.length} played`;
  return onNow > 0 ? `${where} · ${onNow} on now` : where;
}

/**
 * Where a Started Tournament is, by the Stage it's in: "Top 8 · 3 on now", or just the Round while
 * nothing is on now, for a Bracket, and "Pools · 7 of 21 played · 2 on now" for a round robin Stage. A
 * Tournament with several Stages starts a Bracket's with the Stage's name ("Top Cut · Semis"). `null`
 * unless the Tournament is Started, or when nothing can be played yet.
 *
 * The Stage shown is the latest that has Matches on now, else the latest with Matches waiting to be
 * called. In a Bracket several Rounds can be live at once: the one shown is the most advanced that has
 * Matches on now, else the most advanced with Matches waiting: Grand Finals, then the highest Round,
 * Losers over Winners when they tie.
 */
export function progressOf(row: ProgressRow): string | null {
  if (row.status !== "STARTED") return null;
  const open = row.matches.filter((m) => m.status === "READY" || m.status === "IN_PROGRESS");
  const live = open.filter((m) => m.status === "IN_PROGRESS");
  const pool = live.length > 0 ? live : open;
  if (pool.length === 0) return null;
  const position = Math.max(...pool.map((m) => m.pool.stage.position));
  const inStage = pool.filter((m) => m.pool.stage.position === position);
  if (inStage[0]!.side === "ROUND_ROBIN") return roundRobinProgress(row, position);

  const bracket = inStage.flatMap((m) => (m.side === "ROUND_ROBIN" ? [] : [{ ...m, side: m.side }]));
  const onNow = bracket.filter((m) => m.status === "IN_PROGRESS");
  const candidates = onNow.length > 0 ? onNow : bracket;
  const key = (m: (typeof candidates)[number]) => [
    m.side === "GRAND_FINALS" ? 1 : 0,
    m.round,
    sideRank[m.side],
  ];
  const current = candidates.reduce((best, m) => {
    const a = key(m);
    const b = key(best);
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! > b[i]! ? m : best;
    return best;
  });

  // Each Bracket names its Rounds from its own Format and size.
  const stageRow = row.stages.find((s) => s.position === position)!;
  const brackets = bracketsOf(row.stages, row._count.participants);
  const mine = brackets.find((b) => b.stages.some((s) => s.id === stageRow.id)) ?? brackets[0]!;
  const format = mine.format === "SINGLE_ELIMINATION" ? "singleElimination" : "doubleElimination";
  const size = bracketSize(Math.max(2, mine.entering));
  const naming: RoundNaming = {
    format,
    size,
    nameRoundsFrom: roundNamingThreshold(row.nameRoundsFrom),
    custom: activeRoundNames(mine.first.roundNames, format, size),
  };
  const round = roundName(naming, { side: engineSide[current.side], round: current.round });
  const where = row.stages.length > 1 ? `${stageRow.name} · ${round}` : round;
  return onNow.length > 0 ? `${where} · ${onNow.length} on now` : where;
}
