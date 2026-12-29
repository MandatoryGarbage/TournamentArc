import { roundName, type BracketSide as EngineSide } from "@tournamentarc/bracket-engine";
import { bracketSnapshotInput, type BracketSnapshotInput } from "@tournamentarc/shared";
import { snapshotRoundKey, type BracketSnapshot } from "@/lib/offline/types";
import type { SeedMap } from "./bracket-state";
import { roundRobinKey } from "./round-robin-state";
import {
  bracketSegment,
  currentSegmentIndex,
  inSegment,
  loadSequence,
  roundRobinSegment,
} from "./sequence-state";
import { toLiveMatch } from "./live-updates";
import { effectiveRoleOf } from "./effective-role";
import { parseInput, requireStaffRole, type Db } from "./operation";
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

    const { resetCount } = await tx.tournament.findUniqueOrThrow({
      where: { id: tournamentId },
      select: { resetCount: true },
    });
    const reset = resetCount > 0 ? { resetCount } : {};

    const seq = await loadSequence(tx, tournamentId);
    // Blocked Stages only happen in Draft, and a Draft Tournament has no Matches.
    if (seq.status !== "ok") return null;
    // The Stage that's running: its Matches are what the browser can chain through (ADR-0003). The
    // chain ends at the end of the current Stage, so an earlier Stage's Matches aren't in it.
    const index = currentSegmentIndex(seq);
    if (index < 0) return null;

    const stages = await tx.stage.findMany({
      where: { tournamentId },
      orderBy: { position: "asc" },
      select: { id: true, status: true, pools: { select: { id: true }, orderBy: { number: "asc" } } },
    });
    const pools = await tx.pool.findMany({
      where: { stage: { tournamentId } },
      select: { id: true, number: true, label: true, stageId: true, stage: { select: { name: true } } },
    });
    const poolsOut = pools.map(({ stage, ...p }) => ({ ...p, stageName: stage.name }));
    const members = (seeds: SeedMap, all: readonly SeededParticipant[]) =>
      all
        .filter((p) => p.seeded)
        .map((p) => ({ id: p.participantId, entryName: p.entryName, seed: seeds.seedOf(p.participantId) }));

    if (seq.layout.segments[index]!.kind === "roundRobin") {
      const loaded = roundRobinSegment(seq, index);
      if (loaded.rows.size === 0) return null;
      const inStage = seq.participants.filter((p) => inSegment(seq, index, p.participantId));
      const participants = members(loaded.seeds, inStage);
      return {
        tournamentId,
        ...reset,
        running: null,
        bracketId: null,
        roundRobin: { stage: loaded.stage },
        // In schedule order: Pool, then Round, then position.
        matches: loaded.matches.map((m) => toLiveMatch(loaded.rows.get(roundRobinKey(m.position))!)),
        seeds: Object.fromEntries(participants.map((p) => [p.id, p.seed])),
        vacant: [],
        stages: stages.map((st, i) => ({
          id: st.id,
          number: i + 1,
          status: st.status,
          poolIds: st.pools.map((p) => p.id),
        })),
        participants,
        pools: poolsOut,
        // A round robin Round is just numbered: the queue and panel fall back to "Round N".
        roundNames: {},
      };
    }

    const bracket = bracketSegment(seq, index);
    if (bracket.rows.size === 0) return null;
    const naming = (await roundNaming(tx, tournamentId)).get(bracket.bracketId)!;
    // Every Round the layout has, so a Grand Finals Reset that doesn't exist yet is named too.
    const positions: { side: EngineSide; round: number }[] = bracket.running.layout.matches.map(
      (m) => m.position,
    );
    const finalsReset = bracket.running.layout.grandFinalsReset;
    if (finalsReset) positions.push(finalsReset.position);
    const roundNames: Record<string, string> = {};
    for (const p of positions)
      roundNames[snapshotRoundKey(storedSide[p.side], p.round)] = roundName(naming, p);
    const statusOf = new Map(stages.map((st) => [st.id, st.status]));

    return {
      tournamentId,
      ...reset,
      running: bracket.running,
      bracketId: bracket.bracketId,
      roundRobin: null,
      // `rows` is in the order the Matches were read: Bracket order.
      matches: [...bracket.rows.values()].map(toLiveMatch),
      seeds: Object.fromEntries(
        bracket.participants.filter((p) => p.seeded).map((p) => [p.participantId, p.seed]),
      ),
      vacant: [...bracket.phantom],
      // The Bracket's own Stages, numbered as its engine numbers them.
      stages: bracket.stages.map((st, i) => ({
        id: st.id,
        number: i + 1,
        status: statusOf.get(st.id)!,
        poolIds: st.poolIds,
      })),
      participants: bracket.participants
        .filter((p) => p.seeded)
        .map((p) => ({ id: p.participantId, entryName: p.entryName, seed: p.seed })),
      pools: poolsOut,
      roundNames,
    };
  }, snapshot);
}
