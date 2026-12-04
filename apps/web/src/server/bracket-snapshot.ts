import { roundName, type BracketSide as EngineSide } from "@tournamentarc/bracket-engine";
import { bracketSnapshotInput, type BracketSnapshotInput } from "@tournamentarc/shared";
import { snapshotRoundKey, type BracketSnapshot } from "@/lib/offline/types";
import { loadBracket } from "./bracket-state";
import { ForbiddenError, NotFoundError } from "./errors";
import { toLiveMatch } from "./live-updates";
import { parseInput, type Db } from "./operation";
import { roundNaming } from "./round-names";

const storedSide = { winners: "WINNERS", losers: "LOSERS", grandFinals: "GRAND_FINALS" } as const;

// The Bracket snapshot (ui-core spec §6.9, ADR-0003): everything the browser needs to run the
// bracket engine on a started Tournament while offline.

/** One snapshot, so the Matches, Seeds and Stages agree. It takes no Tournament lock: a read shouldn't wait on reports. */
const snapshot = { isolationLevel: "RepeatableRead" } as const;

/**
 * Organizer (or Admin), read-only. The Tournament's full Bracket as stored: every Match in Bracket
 * order, the layout the engine needs (`running`), each Participant's Seed, and the Stages with their
 * Pools. Returns `null` before Stage 1 has started, since no Match exists yet.
 *
 * It is plain JSON (ISO strings, no Dates or Maps), because it crosses a Server Action to the browser.
 */
export async function bracketSnapshot(
  db: Db,
  actingUserId: string,
  input: BracketSnapshotInput,
): Promise<BracketSnapshot | null> {
  const { tournamentId } = parseInput(bracketSnapshotInput, input);
  return db.$transaction(async (tx) => {
    const tournament = await tx.tournament.findUnique({
      where: { id: tournamentId },
      select: { roles: { where: { userId: actingUserId }, select: { role: true } } },
    });
    if (!tournament) throw new NotFoundError("Tournament", tournamentId);
    // Either Staff role will do: an Admin also counts as an Organizer.
    if (tournament.roles.length === 0) throw new ForbiddenError("ORGANIZER");

    const bracket = await loadBracket(tx, tournamentId);
    // Blocked Stages only happen in Draft, and a Draft Tournament has no Matches.
    if (bracket.status !== "ok" || bracket.rows.size === 0) return null;

    const stored = await tx.stage.findMany({
      where: { tournamentId },
      orderBy: { position: "asc" },
      select: { id: true, status: true },
    });
    const statusOf = new Map(stored.map((s) => [s.id, s.status]));
    const pools = await tx.pool.findMany({
      where: { stage: { tournamentId } },
      select: { id: true, number: true, label: true, stageId: true },
    });
    const stageName = new Map(bracket.stages.map((s) => [s.id, s.name]));
    const naming = await roundNaming(tx, tournamentId);

    // Every Round the layout has, so a Grand Finals Reset that doesn't exist yet is named too.
    const positions: { side: EngineSide; round: number }[] = bracket.running.layout.matches.map(
      (m) => m.position,
    );
    const reset = bracket.running.layout.grandFinalsReset;
    if (reset) positions.push(reset.position);
    const roundNames: Record<string, string> = {};
    for (const p of positions)
      roundNames[snapshotRoundKey(storedSide[p.side], p.round)] = roundName(naming, p);

    return {
      tournamentId,
      running: bracket.running,
      // `rows` is in the order loadBracket read them: Bracket order.
      matches: [...bracket.rows.values()].map(toLiveMatch),
      seeds: Object.fromEntries(
        bracket.participants.filter((p) => p.seeded).map((p) => [p.participantId, p.seed]),
      ),
      stages: bracket.stages.map((s, i) => ({
        id: s.id,
        number: i + 1,
        status: statusOf.get(s.id)!,
        poolIds: s.poolIds,
      })),
      participants: bracket.participants
        .filter((p) => p.seeded)
        .map((p) => ({ id: p.participantId, entryName: p.entryName, seed: p.seed })),
      pools: pools.map((p) => ({ ...p, stageName: stageName.get(p.stageId)! })),
      roundNames,
    };
  }, snapshot);
}
