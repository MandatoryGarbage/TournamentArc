import { bracketSize, roundName, type BracketSide, type RoundNaming } from "@tournamentarc/bracket-engine";
import type { Prisma, TournamentStatus } from "@tournamentarc/db";
import { activeRoundNames, roundNamingThreshold } from "@tournamentarc/shared";
import {
  bracketFormat,
  bracketParticipantCount,
  bracketRoundNames,
  type BracketMatchSide,
} from "./tournament-format";

// "Where a running Tournament is" (docs/specs/events.md §6.2), as its card on the Event page and on
// Home says it: the Round being played and how many Matches are on now, like "Winners Top 8 · 3 on
// now". Read from the Matches that can be played (Ready or In Progress), so it needs no bracket
// engine run.

/** What to select on a Tournament to work out its progress with `progressOf`. */
export const progressSelect = {
  nameRoundsFrom: true,
  status: true,
  _count: {
    select: {
      participants: true,
      // The round robin Matches played, for "7 of 21 played" (the rest are among `matches`: none is ever Pending).
      matches: { where: { side: "ROUND_ROBIN", status: "COMPLETED" } },
    },
  },
  stages: {
    select: { position: true, name: true, startedAt: true, format: true, cut: true, roundNames: true },
    orderBy: { position: "asc" },
  },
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
 * Matches left to play (`matches`) and the ones played (`_count.matches`) make up the total.
 */
function roundRobinProgress(row: ProgressRow, matches: ProgressRow["matches"]): string {
  const played = row._count.matches;
  const onNow = matches.filter((m) => m.status === "IN_PROGRESS").length;
  const stage = row.stages.find((s) => s.position === matches[0]!.pool.stage.position);
  const where = `${stage?.name ?? "Round robin"} · ${played} of ${played + matches.length} played`;
  return onNow > 0 ? `${where} · ${onNow} on now` : where;
}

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
  const roundRobin = row.matches.filter((m) => m.side === "ROUND_ROBIN");
  const bracket = row.matches.flatMap((m) => (m.side === "ROUND_ROBIN" ? [] : [{ ...m, side: m.side }]));
  // Round robin Matches have no Bracket Round to name: the Stage's name and how many are played.
  if (bracket.length === 0 && roundRobin.length > 0) return roundRobinProgress(row, roundRobin);
  const onNow = bracket.filter((m) => m.status === "IN_PROGRESS");
  const candidates = onNow.length > 0 ? onNow : bracket;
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

  const format =
    bracketFormat(row.stages) === "SINGLE_ELIMINATION" ? "singleElimination" : "doubleElimination";
  const size = bracketSize(Math.max(2, bracketParticipantCount(row.stages, row._count.participants)));
  const naming: RoundNaming = {
    format,
    size,
    nameRoundsFrom: roundNamingThreshold(row.nameRoundsFrom),
    custom: activeRoundNames(bracketRoundNames(row.stages), format, size),
  };
  const round = roundName(naming, { side: engineSide[current.side], round: current.round });
  const stage = row.stages.find((s) => s.position === current.pool.stage.position);
  const where = row.stages.length > 1 && stage ? `${stage.name} · ${round}` : round;
  return onNow.length > 0 ? `${where} · ${onNow.length} on now` : where;
}
