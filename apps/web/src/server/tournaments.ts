import type { Tournament } from "@tournamentarc/db";
import {
  createTournamentInput,
  editTournamentSettingsInput,
  type CreateTournamentInput,
  type EditTournamentSettingsInput,
} from "@tournamentarc/shared";
import { NotFoundError } from "./errors";
import { lockTournament, parseInput, requireDraft, type Db, type Tx } from "./operation";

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

/** Admin only, and only while the Tournament is in Draft. */
export async function editTournamentSettings(
  db: Db,
  actingUserId: string,
  input: EditTournamentSettingsInput,
): Promise<Tournament> {
  const { tournamentId, ...settings } = parseInput(editTournamentSettingsInput, input);

  return db.$transaction(async (tx) => {
    requireDraft(await lockTournament(tx, tournamentId, actingUserId, "ADMIN"));
    if (settings.titleId) await requireTitle(tx, settings.titleId);

    return tx.tournament.update({ where: { id: tournamentId }, data: settings });
  });
}

async function requireTitle(tx: Tx, titleId: string): Promise<void> {
  const title = await tx.title.findUnique({ where: { id: titleId }, select: { id: true } });
  if (!title) throw new NotFoundError("Title", titleId);
}
