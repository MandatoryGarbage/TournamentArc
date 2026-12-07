import { bracketSize, roundName, type BracketSide, type RoundNaming } from "@tournamentarc/bracket-engine";
import type { BracketSide as StoredSide, Prisma, TournamentStatus } from "@tournamentarc/db";
import { activeRoundNames, roundNamingThreshold } from "@tournamentarc/shared";

// "Where a running Tournament is" (docs/specs/events.md §6.2), as its card on the Event page and on
// Home says it: the Round being played and how many Matches are on now, like "Winners Top 8 · 3 on
// now". Read from the Matches that can be played (Ready or In Progress), so it needs no bracket
// engine run.

/** What to select on a Tournament to work out its progress with `progressOf`. */
export const progressSelect = {
  format: true,
  nameRoundsFrom: true,
  roundNames: true,
  status: true,
  _count: { select: { participants: true } },
  stages: { select: { position: true, name: true, startedAt: true } },
  matches: {
    where: { status: { in: ["READY", "IN_PROGRESS"] } },
    select: {
      side: true,
      round: true,
      status: true,
      pool: { select: { stage: { select: { position: true } } } },
    },
  },
} satisfies Prisma.TournamentSelect;

export type ProgressRow = Prisma.TournamentGetPayload<{ select: typeof progressSelect }>;

const engineSide: Record<StoredSide, BracketSide> = {
  WINNERS: "winners",
  LOSERS: "losers",
  GRAND_FINALS: "grandFinals",
};

/** Losers over Winners when they tie on Round; Grand Finals beats both. */
const sideRank: Record<StoredSide, number> = { WINNERS: 0, LOSERS: 1, GRAND_FINALS: 2 };

/**
 * The Round a Started Tournament is in, and how many Matches are on now: "Top 8 · 3 on now",
 * or just the Round while nothing is on now. A Tournament with several Stages starts it with the
 * Stage's name ("Top Cut · Semis"). `null` unless the Tournament is Started, or when
 * nothing can be played yet.
 *
 * Several Rounds can be live at once. The one shown is the most advanced that has Matches on now,
 * else the most advanced with Matches waiting to be called: the latest Stage, then Grand Finals,
 * then the highest Round, Losers over Winners when they tie.
 */
export function progressOf(row: ProgressRow): string | null {
  if (row.status !== "STARTED") return null;
  const onNow = row.matches.filter((m) => m.status === "IN_PROGRESS");
  const candidates = onNow.length > 0 ? onNow : row.matches;
  if (candidates.length === 0) return null;

  const key = (m: (typeof candidates)[number]) => [
    m.pool.stage.position,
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

  const format = row.format === "SINGLE_ELIMINATION" ? "singleElimination" : "doubleElimination";
  const size = bracketSize(Math.max(2, row._count.participants));
  const naming: RoundNaming = {
    format,
    size,
    nameRoundsFrom: roundNamingThreshold(row.nameRoundsFrom),
    custom: activeRoundNames(row.roundNames, format, size),
  };
  const round = roundName(naming, { side: engineSide[current.side], round: current.round });
  const stage = row.stages.find((s) => s.position === current.pool.stage.position);
  const where = row.stages.length > 1 && stage ? `${stage.name} · ${round}` : round;
  return onNow.length > 0 ? `${where} · ${onNow.length} on now` : where;
}
