import type { StageCheck } from "@tournamentarc/bracket-engine";
import type { Tournament } from "@tournamentarc/db";
import {
  createTournamentInput,
  editTournamentSettingsInput,
  type CreateTournamentInput,
  type EditTournamentSettingsInput,
} from "@tournamentarc/shared";
import { NotFoundError } from "./errors";
import { lockTournament, parseInput, requireDraft, type Db, type Tx } from "./operation";
import { checkStoredStages } from "./stage-checks";

/** Any User can create a Tournament. The creator becomes its first Admin. */
export async function createTournament(
  db: Db,
  actingUserId: string,
  input: CreateTournamentInput,
): Promise<Tournament> {
  const { name, titleId, format, grandFinalsReset } = parseInput(createTournamentInput, input);

  return db.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: actingUserId }, select: { id: true } });
    if (!user) throw new NotFoundError("User", actingUserId);
    await requireTitle(tx, titleId);

    return tx.tournament.create({
      data: {
        name,
        titleId,
        format,
        grandFinalsReset,
        roles: { create: { userId: actingUserId, role: "ADMIN" } },
      },
    });
  });
}

export interface EditTournamentSettingsResult {
  tournament: Tournament;
  /**
   * The Stage checks (spec §4.1) rerun for the new Format, or `null` if the Format didn't change or
   * there are no Stages yet. The edit is saved either way: problems are shown to the Admin, who fixes
   * the Stages before starting, as with any other change in Draft. Start Stage blocks on them.
   */
  stageCheck: StageCheck | null;
}

/** Admin only, and only while the Tournament is in Draft. */
export async function editTournamentSettings(
  db: Db,
  actingUserId: string,
  input: EditTournamentSettingsInput,
): Promise<EditTournamentSettingsResult> {
  const { tournamentId, ...settings } = parseInput(editTournamentSettingsInput, input);

  return db.$transaction(async (tx) => {
    requireDraft(await lockTournament(tx, tournamentId, actingUserId, "ADMIN"));
    if (settings.titleId) await requireTitle(tx, settings.titleId);

    const before = await tx.tournament.findUniqueOrThrow({ where: { id: tournamentId } });
    const tournament = await tx.tournament.update({ where: { id: tournamentId }, data: settings });
    const stageCheck =
      tournament.format !== before.format
        ? await checkStoredStages(tx, tournamentId, tournament.format)
        : null;
    return { tournament, stageCheck };
  });
}

async function requireTitle(tx: Tx, titleId: string): Promise<void> {
  const title = await tx.title.findUnique({ where: { id: titleId }, select: { id: true } });
  if (!title) throw new NotFoundError("Title", titleId);
}
