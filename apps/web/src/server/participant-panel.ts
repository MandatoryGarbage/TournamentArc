import type { Match } from "@tournamentarc/db";
import {
  participantPanelInput,
  type CheckInSummary,
  participantsListInput,
  type ParticipantPanelData,
  type ParticipantPanelInput,
  type ParticipantRow,
  type ParticipantsListInput,
  type UndoDqPreview,
  type UndoPreviewMatch,
} from "@tournamentarc/shared";
import { undoDqFromTournamentPreview } from "./dq-from-tournament";
import { effectiveRoleOfRow, effectiveRoleSelect } from "./effective-role";
import { NotFoundError } from "./errors";
import { parseInput, requireStaffRole, type Db, type Tx } from "./operation";
import { roundNamer, roundNaming } from "./round-names";
import { bracketSide } from "./tournament-format";

// The Participants page and Participant panel reads (UI spec §6.6). Organizer (or Admin) only.

const snapshot = { isolationLevel: "RepeatableRead" } as const;

async function requireStaff(tx: Tx, tournamentId: string, actingUserId: string) {
  const tournament = await tx.tournament.findFirst({
    where: { id: tournamentId, deletedAt: null },
    select: { status: true, ...effectiveRoleSelect(actingUserId) },
  });
  // No Tournament, or no role in it: ForbiddenError either way.
  requireStaffRole(effectiveRoleOfRow(tournament), "ORGANIZER");
  return tournament!;
}

/** Every Participant of the Tournament in Seed order (unseeded last), with whether they're DQ'd from it. */
export async function participantsList(
  db: Db,
  actingUserId: string,
  input: ParticipantsListInput,
): Promise<ParticipantRow[]> {
  return (await participantsScreen(db, actingUserId, input)).rows;
}

/**
 * The Participants page's read: the rows, and the check-in summary ("18 of 24 checked in", and whether
 * check-in is on or open) from the same snapshot.
 */
export async function participantsScreen(
  db: Db,
  actingUserId: string,
  input: ParticipantsListInput,
): Promise<{ rows: ParticipantRow[]; checkIn: CheckInSummary }> {
  const { tournamentId } = parseInput(participantsListInput, input);
  return db.$transaction(async (tx) => {
    await requireStaff(tx, tournamentId, actingUserId);
    const { checkInEnabled, checkInOpen } = await tx.tournament.findUniqueOrThrow({
      where: { id: tournamentId },
      select: { checkInEnabled: true, checkInOpen: true },
    });
    const participants = await tx.participant.findMany({ where: { tournamentId } });
    const rows = participants
      .sort(
        (a, b) =>
          (a.seed ?? Number.MAX_SAFE_INTEGER) - (b.seed ?? Number.MAX_SAFE_INTEGER) ||
          a.entryName.localeCompare(b.entryName),
      )
      .map((p) => ({
        participantId: p.id,
        entryName: p.entryName,
        seed: p.seed,
        dqFromTournament: p.tournamentDqAt !== null,
        checkedIn: p.checkedInAt !== null,
      }));
    return {
      rows,
      checkIn: {
        enabled: checkInEnabled,
        open: checkInOpen,
        checkedInCount: rows.filter((r) => r.checkedIn).length,
        participantCount: rows.length,
      },
    };
  }, snapshot);
}

/** One Participant as the panel shows them. A Participant of another Tournament is NotFoundError. */
export async function participantPanel(
  db: Db,
  actingUserId: string,
  input: ParticipantPanelInput,
): Promise<ParticipantPanelData> {
  const { tournamentId, participantId } = parseInput(participantPanelInput, input);
  return db.$transaction(async (tx) => {
    const tournament = await requireStaff(tx, tournamentId, actingUserId);
    const p = await tx.participant.findFirst({ where: { id: participantId, tournamentId } });
    if (!p) throw new NotFoundError("Participant", participantId);
    return {
      participantId: p.id,
      entryName: p.entryName,
      seed: p.seed,
      dqFromTournament: p.tournamentDqAt !== null,
      tournamentStatus: tournament.status,
      dqAt: p.tournamentDqAt?.toISOString() ?? null,
    };
  }, snapshot);
}

/**
 * What Undo DQ from the Tournament would clear, with the Matches named the way the panel lists them.
 * A read. NOT_DQ_FROM_TOURNAMENT unless the Participant is DQ'd from the Tournament.
 */
export async function undoDqPreview(
  db: Db,
  actingUserId: string,
  input: ParticipantPanelInput,
): Promise<UndoDqPreview> {
  const { tournamentId, participantId } = parseInput(participantPanelInput, input);
  const preview = await undoDqFromTournamentPreview(db, actingUserId, { tournamentId, participantId });
  const all = [...preview.matches, ...preview.clears, ...preview.blockedBy];
  const [participants, pools, naming] = await Promise.all([
    db.participant.findMany({ where: { tournamentId }, select: { id: true, entryName: true } }),
    db.pool.findMany({
      where: { id: { in: [...new Set(all.map((m) => m.poolId))] } },
      include: { stage: { select: { name: true } } },
    }),
    roundNaming(db, tournamentId),
  ]);
  const roundName = roundNamer(naming);
  const names = new Map(participants.map((p) => [p.id, p.entryName]));
  const poolById = new Map(pools.map((p) => [p.id, p]));

  const describe = (m: Match): UndoPreviewMatch => {
    const pool = poolById.get(m.poolId)!;
    const a = m.participantAId ? (names.get(m.participantAId) ?? null) : null;
    const b = m.participantBId ? (names.get(m.participantBId) ?? null) : null;
    return {
      matchId: m.id,
      version: m.version,
      stageName: pool.stage.name,
      poolLabel: pool.label,
      poolNumber: pool.number,
      side: bracketSide(m.side),
      round: m.round,
      roundName: roundName(m),
      participantA: a,
      participantB: b,
      result: resultText(m, a, b, names),
    };
  };
  return {
    matches: preview.matches.map(describe),
    clears: preview.clears.map(describe),
    blockedBy: preview.blockedBy.map(describe),
  };
}

function resultText(m: Match, a: string | null, b: string | null, names: Map<string, string>): string | null {
  if (m.status !== "COMPLETED" || !m.winnerId) return null;
  const winner = names.get(m.winnerId) ?? "the winner";
  if (m.outcome === "DQ") {
    const dqd = (m.dqParticipantId && names.get(m.dqParticipantId)) || "A Participant";
    return `${dqd} DQ'd, ${winner} wins`;
  }
  return `${a ?? "TBD"} ${m.scoreA}–${m.scoreB} ${b ?? "TBD"}, ${winner} wins`;
}
