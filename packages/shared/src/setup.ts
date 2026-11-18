import { z } from "zod";

// Inputs to the setup operations (docs/specs/tournament-core.md §3.1). Shared so forms can validate
// with the same rules the server enforces.

const id = z.string().min(1);
const name = z.string().trim().min(1).max(100);

export const format = z.enum(["SINGLE_ELIMINATION", "DOUBLE_ELIMINATION"]);
export const role = z.enum(["ADMIN", "ORGANIZER"]);

export const createTournamentInput = z.object({
  name,
  titleId: id,
  format,
  grandFinalsReset: z.boolean().default(true),
});
export type CreateTournamentInput = z.input<typeof createTournamentInput>;

/** Only the settings given are changed. */
export const editTournamentSettingsInput = z.object({
  tournamentId: id,
  name: name.optional(),
  titleId: id.optional(),
  format: format.optional(),
  grandFinalsReset: z.boolean().optional(),
});
export type EditTournamentSettingsInput = z.input<typeof editTournamentSettingsInput>;

export const addStaffInput = z.object({
  tournamentId: id,
  userId: id,
  role,
});
export type AddStaffInput = z.input<typeof addStaffInput>;

export const removeStaffInput = z.object({
  tournamentId: id,
  userId: id,
});
export type RemoveStaffInput = z.input<typeof removeStaffInput>;

/** Either picks an existing Player or types a name, which creates a new Player. */
export const addParticipantInput = z.object({
  tournamentId: id,
  player: z.union([z.strictObject({ playerId: id }), z.strictObject({ name })]),
  entryName: name,
});
export type AddParticipantInput = z.input<typeof addParticipantInput>;

export const editParticipantInput = z.object({
  tournamentId: id,
  participantId: id,
  entryName: name,
});
export type EditParticipantInput = z.input<typeof editParticipantInput>;

export const removeParticipantInput = z.object({
  tournamentId: id,
  participantId: id,
});
export type RemoveParticipantInput = z.input<typeof removeParticipantInput>;
