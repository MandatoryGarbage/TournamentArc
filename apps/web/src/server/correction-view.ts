import type { Match } from "@tournamentarc/db";
import { correctionPreviewInput, type CorrectionPreviewInput } from "@tournamentarc/shared";
import { correctionPreview } from "./corrections";
import { parseInput, type Db } from "./operation";
import { roundNamer, roundNaming } from "./round-names";

// The correction preview as the Match panel shows it (UI spec §6.5): the Matches a winner-changing
// correction would clear, each with where it sits, who plays in it and its current result.

/** One Match in the correction preview, in words. `version` is what a confirmation sends back. */
export interface CorrectionPreviewMatch {
  matchId: string;
  version: number;
  /** "Alice vs Bob", with "TBD" for a side not decided yet. */
  title: string;
  /** "Top 8 · Winners Semis" */
  where: string;
  /** "Alice 3–1 Bob, Alice wins", "Bob DQ'd, Alice wins". */
  result: string;
}

/** One line of a Pool's Standings in the correction preview. */
export interface StandingsLineView {
  participantId: string;
  entryName: string;
  /** From 1. */
  position: number;
  /** "2–1": Matches won and lost. */
  record: string;
  /** "+3": Games won minus Games lost. */
  gameDifference: string;
  /** Whether the Participant is DQ'd from the Tournament. */
  dq: boolean;
  /** Their position on the other side of the correction: after it for a "before" line, before it for an "after" line. */
  otherPosition: number;
}

/** What a round robin correction does to its Pool (round-robin spec §4.5). */
export interface StandingsChangeView {
  /** "Pools · Pool 1" */
  where: string;
  before: StandingsLineView[];
  after: StandingsLineView[];
  /** Whether any Participant's position changes. */
  changesFinish: boolean;
  /** Qualifiers by Entry Name before and after, when a Bracket follows and the Pool is complete. */
  qualifiers: { before: string[]; after: string[]; changed: boolean } | null;
  /** The next Stage has started and this would change a Finish: the correction is refused. */
  blocked: boolean;
}

export interface CorrectionPreviewView {
  /** Every later Match a winner-changing correction clears, in Bracket order. */
  clears: CorrectionPreviewMatch[];
  /** Those of `clears` in a later Stage that has already started: a winner change is refused while there are any. */
  blockedBy: CorrectionPreviewMatch[];
  /** A round robin Match: the Pool's Standings before and after the corrected result. `null` otherwise, or when none was asked about. */
  standings: StandingsChangeView | null;
  /** The reason the corrected result is refused across a hand-over, or `null`: the next Stage has started and it would change who qualifies or an Entry Seed. */
  handOver: string | null;
}

/** Organizer (or Admin), read-only: correctionPreview, with names and results in words. */
export async function correctionPreviewView(
  db: Db,
  actingUserId: string,
  input: CorrectionPreviewInput,
): Promise<CorrectionPreviewView> {
  const { tournamentId } = parseInput(correctionPreviewInput, input);
  const { match, clears, blockedBy, roundRobin, handOver } = await correctionPreview(db, actingUserId, input);
  const rows = [...new Map([...clears, ...blockedBy].map((m) => [m.id, m])).values()];
  const [participants, pools, naming] = await Promise.all([
    db.participant.findMany({ where: { tournamentId }, select: { id: true, entryName: true } }),
    db.pool.findMany({
      where: { id: { in: [...new Set([match.poolId, ...rows.map((m) => m.poolId)])] } },
      include: { stage: { select: { name: true } } },
    }),
    roundNaming(db, tournamentId),
  ]);
  const roundName = roundNamer(naming);
  const name = (id: string | null) => participants.find((p) => p.id === id)?.entryName ?? null;
  const poolOf = new Map(pools.map((p) => [p.id, p]));

  const describe = (m: Match): CorrectionPreviewMatch => {
    const a = name(m.participantAId) ?? "TBD";
    const b = name(m.participantBId) ?? "TBD";
    const pool = poolOf.get(m.poolId)!;
    const stage = pool.stage.name;
    const where = [stage, pool.label, roundName(m)].filter(Boolean).join(" · ");
    const winner = name(m.winnerId) ?? "the winner";
    let result = "Not played yet";
    if (m.status === "COMPLETED") {
      result =
        m.outcome === "DQ"
          ? `${name(m.dqParticipantId) ?? "A Participant"} DQ'd, ${winner} wins`
          : `${a} ${m.scoreA}–${m.scoreB} ${b}, ${winner} wins`;
    } else if (m.status === "IN_PROGRESS") result = "In Progress";
    else if (m.status === "READY") result = "Ready";
    return { matchId: m.id, version: m.version, title: `${a} vs ${b}`, where, result };
  };
  const standings =
    roundRobin &&
    (() => {
      const pool = poolOf.get(roundRobin.poolId) ?? null;
      const entry = (id: string) => name(id) ?? "A Participant";
      const where = pool ? [pool.stage.name, pool.label ?? `Pool ${pool.number}`].join(" · ") : "Pool";
      const positionOf = (lines: typeof roundRobin.before) =>
        new Map(lines.map((l) => [l.participantId, l.position]));
      const was = positionOf(roundRobin.before);
      const now = positionOf(roundRobin.after);
      const lines = (list: typeof roundRobin.before, other: Map<string, number>): StandingsLineView[] =>
        list.map((l) => {
          const diff = l.gamesWon - l.gamesLost;
          return {
            participantId: l.participantId,
            entryName: entry(l.participantId),
            position: l.position,
            record: `${l.matchesWon}–${l.matchesLost}`,
            gameDifference: diff > 0 ? `+${diff}` : `${diff}`,
            dq: l.dqFromTournament,
            otherPosition: other.get(l.participantId) ?? l.position,
          };
        });
      const q = roundRobin.qualifiers;
      return {
        where,
        before: lines(roundRobin.before, now),
        after: lines(roundRobin.after, was),
        changesFinish: roundRobin.changesFinish,
        qualifiers: q && {
          before: q.before.map(entry),
          after: q.after.map(entry),
          changed: q.before.join() !== q.after.join(),
        },
        blocked: roundRobin.blocked,
      };
    })();
  return {
    clears: clears.map(describe),
    blockedBy: blockedBy.map(describe),
    standings: standings ?? null,
    handOver,
  };
}
