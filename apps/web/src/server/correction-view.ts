import type { Match } from "@tournamentarc/db";
import { correctionPreviewInput, type CorrectionPreviewInput } from "@tournamentarc/shared";
import { correctionPreview } from "./corrections";
import { parseInput, type Db } from "./operation";

// The correction preview as the Match panel shows it (UI spec §6.5): the Matches a winner-changing
// correction would clear, each with where it sits, who plays in it and its current result.

/** One Match in the correction preview, in words. `version` is what a confirmation sends back. */
export interface CorrectionPreviewMatch {
  matchId: string;
  version: number;
  /** "Alice vs Bob", with "TBD" for a side not decided yet. */
  title: string;
  /** "Top 8 · Round 2" */
  where: string;
  /** "Alice 3–1 Bob, Alice wins", "Bob DQ'd, Alice wins". */
  result: string;
}

export interface CorrectionPreviewView {
  /** Every later Match a winner-changing correction clears, in Bracket order. */
  clears: CorrectionPreviewMatch[];
  /** Those of `clears` in a later Stage that has already started: a winner change is refused while there are any. */
  blockedBy: CorrectionPreviewMatch[];
}

/** "Round 2", "Losers Round 3", "Grand Finals": where the Match sits in its Bracket. */
export function roundLabel(m: Pick<Match, "side" | "round">): string {
  if (m.side === "GRAND_FINALS") return "Grand Finals";
  return `${m.side === "LOSERS" ? "Losers Round" : "Round"} ${m.round}`;
}

/** Organizer (or Admin), read-only: correctionPreview, with names and results in words. */
export async function correctionPreviewView(
  db: Db,
  actingUserId: string,
  input: CorrectionPreviewInput,
): Promise<CorrectionPreviewView> {
  const { tournamentId } = parseInput(correctionPreviewInput, input);
  const { clears, blockedBy } = await correctionPreview(db, actingUserId, input);
  const rows = [...new Map([...clears, ...blockedBy].map((m) => [m.id, m])).values()];
  const [participants, pools] = await Promise.all([
    db.participant.findMany({ where: { tournamentId }, select: { id: true, entryName: true } }),
    db.pool.findMany({
      where: { id: { in: rows.map((m) => m.poolId) } },
      include: { stage: { select: { name: true } } },
    }),
  ]);
  const name = (id: string | null) => participants.find((p) => p.id === id)?.entryName ?? null;
  const poolOf = new Map(pools.map((p) => [p.id, p]));

  const describe = (m: Match): CorrectionPreviewMatch => {
    const a = name(m.participantAId) ?? "TBD";
    const b = name(m.participantBId) ?? "TBD";
    const pool = poolOf.get(m.poolId)!;
    const stage = pool.stage.name;
    const where = [stage, pool.label, roundLabel(m)].filter(Boolean).join(" · ");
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
  return { clears: clears.map(describe), blockedBy: blockedBy.map(describe) };
}
