import type { StageCheck } from "@tournamentarc/bracket-engine";
import type { Tournament } from "@tournamentarc/db";
import {
  createTournamentInput,
  editTournamentSettingsInput,
  publishTournamentInput,
  unpublishTournamentInput,
  type CreateTournamentInput,
  type EditTournamentSettingsInput,
  type PublishTournamentInput,
  type UnpublishTournamentInput,
} from "@tournamentarc/shared";
import { NotFoundError } from "./errors";
import { lockTournament, parseInput, requireDraft, type Db, type Tx } from "./operation";
import { checkFormatChange } from "./stage-checks";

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
   * there are no Stages yet. Holds warnings for the Admin, and any blocked problems the Stages
   * already had before the change.
   */
  stageCheck: StageCheck | null;
}

/**
 * Admin only, and only while the Tournament is in Draft. A Format change is rejected with
 * StagesBlockedError if it would block the defined Stages, for example a Double Elimination Cut
 * of Top 48 under Single Elimination.
 */
export async function editTournamentSettings(
  db: Db,
  actingUserId: string,
  input: EditTournamentSettingsInput,
): Promise<EditTournamentSettingsResult> {
  const { tournamentId, ...settings } = parseInput(editTournamentSettingsInput, input);

  return db.$transaction(async (tx) => {
    requireDraft(await lockTournament(tx, tournamentId, actingUserId, "ADMIN"));
    if (settings.titleId) await requireTitle(tx, settings.titleId);

    const { format } = await tx.tournament.findUniqueOrThrow({
      where: { id: tournamentId },
      select: { format: true },
    });
    const stageCheck =
      settings.format && settings.format !== format
        ? await checkFormatChange(tx, tournamentId, settings.format)
        : null;

    const tournament = await tx.tournament.update({ where: { id: tournamentId }, data: settings });
    return { tournament, stageCheck };
  });
}

/**
 * Admin only (ui-core spec §5.3). Makes the Tournament visible to everyone. Publishing a Tournament
 * that's already Published changes nothing. Allowed at any time, though once Stage 1 has started
 * the Tournament is always Published already.
 */
export async function publishTournament(
  db: Db,
  actingUserId: string,
  input: PublishTournamentInput,
): Promise<Tournament> {
  const { tournamentId } = parseInput(publishTournamentInput, input);

  return db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ADMIN");
    return tx.tournament.update({ where: { id: tournamentId }, data: { published: true } });
  });
}

/**
 * Admin only, and only while the Tournament is in Draft (ui-core spec §5.3): once Stage 1 has
 * started it stays Published. Hides it from everyone but its staff again. Unpublishing a
 * Tournament that's already Unpublished changes nothing.
 */
export async function unpublishTournament(
  db: Db,
  actingUserId: string,
  input: UnpublishTournamentInput,
): Promise<Tournament> {
  const { tournamentId } = parseInput(unpublishTournamentInput, input);

  return db.$transaction(async (tx) => {
    requireDraft(await lockTournament(tx, tournamentId, actingUserId, "ADMIN"));
    return tx.tournament.update({ where: { id: tournamentId }, data: { published: false } });
  });
}

async function requireTitle(tx: Tx, titleId: string): Promise<void> {
  const title = await tx.title.findUnique({ where: { id: titleId }, select: { id: true } });
  if (!title) throw new NotFoundError("Title", titleId);
}
