import { roundName, type BracketSide as EngineSide } from "@tournamentarc/bracket-engine";
import { bracketSnapshotInput, type BracketSnapshotInput } from "@tournamentarc/shared";
import { snapshotRoundKey, type BracketSnapshot } from "@/lib/offline/types";
import { loadBracket } from "./bracket-state";
import { loadRoundRobin, roundRobinKey } from "./round-robin-state";
import { toLiveMatch } from "./live-updates";
import { effectiveRoleOf } from "./effective-role";
import { parseInput, requireStaffRole, type Db, type Tx } from "./operation";
import type { SeededParticipant } from "./stage-checks";
import { roundNaming } from "./round-names";

const storedSide = { winners: "WINNERS", losers: "LOSERS", grandFinals: "GRAND_FINALS" } as const;

// The Bracket snapshot (ui-core spec §6.9, ADR-0003): everything the browser needs to run the
// bracket engine on a started Tournament while offline.

/** One snapshot, so the Matches, Seeds and Stages agree. It takes no Tournament lock: a read shouldn't wait on reports. */
const snapshot = { isolationLevel: "RepeatableRead" } as const;

/**
 * Organizer (or Admin), read-only (ForbiddenError for anyone else, and for a missing Tournament). The Tournament's full Bracket as stored: every Match in Bracket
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
    // Either Staff role will do: an Admin also counts as an Organizer.
    requireStaffRole(await effectiveRoleOf(tx, tournamentId, actingUserId), "ORGANIZER");

    const bracket = await loadBracket(tx, tournamentId);
    if (bracket.status === "roundRobin") return roundRobinSnapshot(tx, tournamentId, bracket.participants);
    // Blocked Stages only happen in Draft, and a Draft Tournament has no Matches.
    if (bracket.status !== "ok") return null;
    if (bracket.rows.size === 0) {
      // Pools before the Bracket, every Pool complete but the Bracket not started: the Pools are all there is to correct.
      if (!bracket.pools) return null;
      const seeded = await tx.participant.findMany({
        where: { tournamentId, seed: { not: null } },
        select: { id: true, entryName: true, seed: true },
        orderBy: { seed: "asc" },
      });
      return roundRobinSnapshot(
        tx,
        tournamentId,
        seeded.map((p) => ({ participantId: p.id, entryName: p.entryName, seed: p.seed!, seeded: true })),
      );
    }

    // A Bracket with a vacant Bracket Seed has Matches against a Bye that no row holds, so the browser can't run
    // the engine on the rows alone: those Tournaments report online only, as before the snapshot loads.
    if (bracket.phantom.size > 0) return null;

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
      roundRobin: null,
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

/**
 * The snapshot of a round robin Tournament (round-robin spec §4.6): its Matches by Pool, Round and
 * position, the Stage's Pools, rules and DQs, and no Bracket layout, since round robin Matches never
 * chain. `null` before the Stage has started.
 */
async function roundRobinSnapshot(
  tx: Tx,
  tournamentId: string,
  participants: SeededParticipant[],
): Promise<BracketSnapshot | null> {
  const loaded = await loadRoundRobin(tx, tournamentId);
  if (!loaded || loaded.rows.size === 0) return null;

  const stages = await tx.stage.findMany({
    where: { tournamentId },
    orderBy: { position: "asc" },
    select: { id: true, status: true, pools: { select: { id: true }, orderBy: { number: "asc" } } },
  });
  const pools = await tx.pool.findMany({
    where: { stage: { tournamentId } },
    select: { id: true, number: true, label: true, stageId: true, stage: { select: { name: true } } },
  });
  return {
    tournamentId,
    running: null,
    roundRobin: { stage: loaded.stage },
    // In schedule order: Pool, then Round, then position.
    matches: loaded.matches.map((m) => toLiveMatch(loaded.rows.get(roundRobinKey(m.position))!)),
    seeds: Object.fromEntries(participants.filter((p) => p.seeded).map((p) => [p.participantId, p.seed])),
    stages: stages.map((s, i) => ({
      id: s.id,
      number: i + 1,
      status: s.status,
      poolIds: s.pools.map((p) => p.id),
    })),
    participants: participants
      .filter((p) => p.seeded)
      .map((p) => ({ id: p.participantId, entryName: p.entryName, seed: p.seed })),
    pools: pools.map(({ stage, ...p }) => ({ ...p, stageName: stage.name })),
    // A round robin Round is just numbered: the queue and panel fall back to "Round N".
    roundNames: {},
  };
}
