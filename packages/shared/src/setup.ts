import { z } from "zod";
import { DESCRIPTION_MAX_LENGTH } from "./events";
import { scheduleInput } from "./schedule";
import { hasFewEnoughImages, TOO_MANY_DESCRIPTION_IMAGES } from "./images";
import { slug } from "./slugs";

// Inputs to the setup operations (docs/specs/tournament-core.md §3.1). Shared so forms can validate
// with the same rules the server enforces.

const id = z.string().min(1);
const name = z.string().trim().min(1).max(100);
/** Markdown. Empty after trimming means no description. */
const description = z
  .string()
  .trim()
  .max(DESCRIPTION_MAX_LENGTH)
  .refine(hasFewEnoughImages, TOO_MANY_DESCRIPTION_IMAGES);

/**
 * The five Formats a Tournament has (docs/specs/round-robin.md §2.1): what Create and Edit settings take,
 * and what its header and Home show. The last two are shape 2, a round robin Stage followed by a Bracket.
 */
export const format = z.enum([
  "SINGLE_ELIMINATION",
  "DOUBLE_ELIMINATION",
  "ROUND_ROBIN",
  "ROUND_ROBIN_SINGLE_ELIMINATION",
  "ROUND_ROBIN_DOUBLE_ELIMINATION",
]);
export type TournamentFormat = z.infer<typeof format>;
/** Every Format a single Stage can have (docs/specs/round-robin.md §2.1). */
export const stageFormat = z.enum(["SINGLE_ELIMINATION", "DOUBLE_ELIMINATION", "ROUND_ROBIN"]);
export type StageFormat = z.infer<typeof stageFormat>;

/** The names shown for each Format (spec §2.1). */
export const FORMAT_NAMES: Record<TournamentFormat, string> = {
  SINGLE_ELIMINATION: "Single Elimination",
  DOUBLE_ELIMINATION: "Double Elimination",
  ROUND_ROBIN: "Round robin",
  ROUND_ROBIN_SINGLE_ELIMINATION: "Round robin → Single Elimination",
  ROUND_ROBIN_DOUBLE_ELIMINATION: "Round robin → Double Elimination",
};

/** The Format of the Bracket in a Tournament Format, or `null` when it has none (round robin only). */
export function bracketFormatOf(choice: TournamentFormat): Exclude<StageFormat, "ROUND_ROBIN"> | null {
  if (choice === "ROUND_ROBIN") return null;
  return choice.endsWith("DOUBLE_ELIMINATION") ? "DOUBLE_ELIMINATION" : "SINGLE_ELIMINATION";
}

/** Whether a Tournament Format starts with a round robin Stage. */
export const hasRoundRobin = (choice: TournamentFormat): boolean => choice.startsWith("ROUND_ROBIN");

/**
 * Whether changing a Tournament's Format keeps its Stages: only the Bracket's Format changes (Single ↔
 * Double Elimination, with or without a round robin Stage before it). Any other change rebuilds them as
 * the new Format's defaults (round-robin spec §3.1).
 */
export function keepsStages(from: TournamentFormat, to: TournamentFormat): boolean {
  return hasRoundRobin(from) === hasRoundRobin(to) && (from === "ROUND_ROBIN") === (to === "ROUND_ROBIN");
}

/** The Tournament Format its Stages' Formats (in play order) make up. */
export function formatOfStages(stages: readonly { format: StageFormat }[]): TournamentFormat {
  const first = stages[0];
  const last = stages.at(-1);
  if (!first || !last) throw new Error("A Tournament always has at least one Stage");
  if (first.format !== "ROUND_ROBIN") return last.format;
  if (stages.length === 1) return "ROUND_ROBIN";
  return last.format === "DOUBLE_ELIMINATION"
    ? "ROUND_ROBIN_DOUBLE_ELIMINATION"
    : "ROUND_ROBIN_SINGLE_ELIMINATION";
}

/** The name of each Stage Format (docs/specs/stage-sequences.md §8). */
export const STAGE_FORMAT_NAMES: Record<StageFormat, string> = {
  ROUND_ROBIN: "Round robin",
  SINGLE_ELIMINATION: "Single Elimination",
  DOUBLE_ELIMINATION: "Double Elimination",
};

/**
 * The Format chain (spec §2.1): each round robin Stage and each Bracket, in order. A run of consecutive
 * elimination Stages with the same Format is one Bracket, so it counts once.
 */
export function formatChainOf(stages: readonly { format: StageFormat }[]): StageFormat[] {
  const chain: StageFormat[] = [];
  for (const stage of stages) {
    if (stage.format !== "ROUND_ROBIN" && chain.at(-1) === stage.format) continue;
    chain.push(stage.format);
  }
  return chain;
}

/** A Format chain as it is shown: "Round robin → Double Elimination". */
export function formatChainName(chain: readonly StageFormat[]): string {
  return chain.map((format) => STAGE_FORMAT_NAMES[format]).join(" → ");
}

/** The Format chain of each of the five presets (the Format a Tournament is created with). */
export const PRESET_CHAINS: Record<TournamentFormat, StageFormat[]> = {
  SINGLE_ELIMINATION: ["SINGLE_ELIMINATION"],
  DOUBLE_ELIMINATION: ["DOUBLE_ELIMINATION"],
  ROUND_ROBIN: ["ROUND_ROBIN"],
  ROUND_ROBIN_SINGLE_ELIMINATION: ["ROUND_ROBIN", "SINGLE_ELIMINATION"],
  ROUND_ROBIN_DOUBLE_ELIMINATION: ["ROUND_ROBIN", "DOUBLE_ELIMINATION"],
};

/** The preset a Format chain is, or `null` when it is none of the five (shown as "Custom: …"). */
export function presetOfChain(chain: readonly StageFormat[]): TournamentFormat | null {
  const found = Object.entries(PRESET_CHAINS).find(
    ([, preset]) => preset.length === chain.length && preset.every((format, i) => format === chain[i]),
  );
  return found ? (found[0] as TournamentFormat) : null;
}

/** The Tie-breakers Admins choose and order (Seed is implied last): the Stage's list as the database stores it. */
export const tieBreaker = z.enum(["HEAD_TO_HEAD", "GAME_DIFFERENCE", "GAMES_WON"]);
export type TieBreakerChoice = z.infer<typeof tieBreaker>;
export const role = z.enum(["ADMIN", "ORGANIZER"]);

/** The "Name Rounds from" setting (CONTEXT.md, Round). */
export const nameRoundsFrom = z.enum(["TOP_8", "TOP_16", "TOP_32", "OFF"]);
export type NameRoundsFrom = z.infer<typeof nameRoundsFrom>;

/** The setting as the bracket engine's `RoundNaming.nameRoundsFrom` takes it: 8, 16, 32, or 0 for Off. */
export function roundNamingThreshold(setting: NameRoundsFrom): number {
  return { TOP_8: 8, TOP_16: 16, TOP_32: 32, OFF: 0 }[setting];
}

/** A custom Round name (CONTEXT.md, Round). Empty after trimming means "use the generated name". */
export const ROUND_NAME_MAX_LENGTH = 40;
export const customRoundName = z.string().trim().max(ROUND_NAME_MAX_LENGTH);

/** Custom Round names by `roundKey` ("winners:3"). Only Rounds with a name are present. */
export const roundNames = z.record(z.string().regex(/^(winners|losers|grandFinals):\d+$/), customRoundName);
export type RoundNames = Record<string, string>;

export const createTournamentInput = z.object({
  name,
  /** Defaults to a free slug suggested from the name. */
  slug: slug.optional(),
  titleId: id,
  format,
  grandFinalsReset: z.boolean().default(true),
  description: description.optional(),
  /** An optional start date and time (ui-core spec §5.1). Needs its `timeZone`, unless it's in an Event. */
  schedule: scheduleInput.optional(),
  /**
   * Create it in this Event (docs/specs/events.md §2.5): Event Admin only. Left out, it's a standalone
   * Tournament and the creator becomes its Admin.
   */
  eventId: id.optional(),
  /**
   * Whether check-in is on from the start. Left out, a Tournament in an Event takes the Event's
   * default and a standalone one starts with it off. It starts closed either way.
   */
  checkInEnabled: z.boolean().optional(),
});
export type CreateTournamentInput = z.input<typeof createTournamentInput>;

/** Only the settings given are changed. */
export const editTournamentSettingsInput = z.object({
  tournamentId: id,
  name: name.optional(),
  /** Only while the Tournament is Unpublished. */
  slug: slug.optional(),
  titleId: id.optional(),
  format: format.optional(),
  grandFinalsReset: z.boolean().optional(),
  /** Markdown, display only, so it can be changed at any time. `null` or empty clears it. */
  description: description.nullable().optional(),
  /** Only while in Draft. `null` clears the start date and time. */
  schedule: scheduleInput.nullable().optional(),
  /** Display only, so it can be changed at any time, unlike the rest. */
  nameRoundsFrom: nameRoundsFrom.optional(),
  /** Replaces every custom Round name. Display only, so also changeable at any time. */
  roundNames: roundNames.optional(),
  /**
   * Replaces the custom Round names of the listed Brackets (stage-sequences spec §9), each named by its
   * first Stage's id. `roundNames` is the first Bracket's. Display only, so also changeable at any time.
   */
  bracketRoundNames: z
    .array(z.object({ bracketId: id, names: roundNames }))
    .max(50)
    .optional(),
});
export type EditTournamentSettingsInput = z.input<typeof editTournamentSettingsInput>;

export const publishTournamentInput = z.object({ tournamentId: id });
export type PublishTournamentInput = z.input<typeof publishTournamentInput>;

export const unpublishTournamentInput = z.object({ tournamentId: id });
export type UnpublishTournamentInput = z.input<typeof unpublishTournamentInput>;

export const deleteTournamentInput = z.object({ tournamentId: id });
export type DeleteTournamentInput = z.input<typeof deleteTournamentInput>;

export const resetTournamentInput = z.object({ tournamentId: id });
export type ResetTournamentInput = z.input<typeof resetTournamentInput>;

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

export const changeStaffRoleInput = z.object({
  tournamentId: id,
  userId: id,
  role,
});
export type ChangeStaffRoleInput = z.input<typeof changeStaffRoleInput>;

// Staff Invites (docs/specs/ui-core.md §5.7).

export const createStaffInviteInput = z.object({ tournamentId: id, role });
export type CreateStaffInviteInput = z.input<typeof createStaffInviteInput>;

export const revokeStaffInviteInput = z.object({ tournamentId: id, inviteId: id });
export type RevokeStaffInviteInput = z.input<typeof revokeStaffInviteInput>;

export const listPendingStaffInvitesInput = z.object({ tournamentId: id });
export type ListPendingStaffInvitesInput = z.input<typeof listPendingStaffInvitesInput>;

/** The token from the invite's link, `/invite/{token}`. */
export const acceptStaffInviteInput = z.object({ token: z.string().min(1).max(200) });
export type AcceptStaffInviteInput = z.input<typeof acceptStaffInviteInput>;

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

// Check-in (docs/specs/registration.md §6).

/** Turn check-in on or off for the Tournament. */
export const setCheckInEnabledInput = z.object({ tournamentId: id, enabled: z.boolean() });
export type SetCheckInEnabledInput = z.input<typeof setCheckInEnabledInput>;

/** Open, close, or remove those not checked in: all take only the Tournament. */
export const checkInStateInput = z.object({ tournamentId: id });
export type CheckInStateInput = z.input<typeof checkInStateInput>;

/** Check one Participant in, or undo it. */
export const checkInInput = z.object({ tournamentId: id, participantId: id });
export type CheckInInput = z.input<typeof checkInInput>;

// Self-registration (docs/specs/registration.md): what a Player does for themselves.

/** Admin only: opens or closes registration for a standalone Tournament. */
export const setRegistrationOpenInput = z.object({ tournamentId: id, open: z.boolean() });
export type SetRegistrationOpenInput = z.input<typeof setRegistrationOpenInput>;

/** The acting User registers for a standalone Tournament. Without an Entry Name, their Player's name is used. */
export const registerInput = z.object({ tournamentId: id, entryName: name.optional() });
export type RegisterInput = z.input<typeof registerInput>;

/** The acting User changes the Entry Name of their own entry. */
export const editEntryNameInput = z.object({ tournamentId: id, participantId: id, entryName: name });
export type EditEntryNameInput = z.input<typeof editEntryNameInput>;

/**
 * The acting User sets one Entry Name on every one of their entries in an Event that is still in
 * Draft ("Use this name for all my entries", registration spec §5.3).
 */
export const setAllEntryNamesInput = z.object({ eventId: id, entryName: name });
export type SetAllEntryNamesInput = z.input<typeof setAllEntryNamesInput>;

/** Where the entry rows are: an Event's page, or one Tournament's (registration spec §5.1). */
export const myEntriesInput = z.union([z.object({ eventId: id }), z.object({ tournamentId: id })]);
export type MyEntriesInput = z.input<typeof myEntriesInput>;

/** The acting User drops out of the Tournament they entered. */
export const dropEntryInput = z.object({ tournamentId: id, participantId: id });
export type DropEntryInput = z.input<typeof dropEntryInput>;

// Whole numbers only. Their ranges (powers of two, at least 1, a Cut the Bracket passes through…)
// are left to the bracket engine's Stage checks, so an Admin gets the engine's reasons. The cap
// keeps values well inside a database integer and the planning Bracket the checks lay out small.
const count = z.number().int().min(-100_000).max(100_000);

export const firstToOverrideInput = z.object({
  /** Applies to the Stage's Top `top` Matches. */
  top: count,
  firstTo: count,
});

export const stageDefinitionInput = z.object({
  name,
  /**
   * The Stage's Format (stage-sequences spec §4.1). Left out, it's the Format the Stage in that position has
   * now (round robin for a first round robin Stage, otherwise the Bracket's).
   */
  format: stageFormat.optional(),
  /** `null` on the last Stage only. A round robin Stage's Cut is worked out, so it's ignored there. */
  cut: count.nullable(),
  poolCount: count,
  defaultFirstTo: count,
  firstToOverrides: z.array(firstToOverrideInput).default([]),
  /** Round robin Stage only, when a Bracket follows: how many of each Pool's top Finishes qualify. */
  qualifiersPerPool: count.nullable().optional(),
  /** Round robin Stage only, in the Admin's order (Seed is implied last). Left out, it stays as it was. */
  tieBreakers: z.array(tieBreaker).max(3).optional(),
});

/** Replaces every Stage with this list, in play order. */
export const defineStagesInput = z.object({
  tournamentId: id,
  stages: z.array(stageDefinitionInput),
});
export type DefineStagesInput = z.input<typeof defineStagesInput>;

/** Every Participant in the Tournament, once each, top Seed first. */
export const setSeedsInput = z.object({
  tournamentId: id,
  participantIds: z
    .array(id)
    .refine((ids) => new Set(ids).size === ids.length, "A Participant can only be given one Seed"),
});
export type SetSeedsInput = z.input<typeof setSeedsInput>;

export const shuffleSeedsInput = z.object({ tournamentId: id });
export type ShuffleSeedsInput = z.input<typeof shuffleSeedsInput>;

/** The setup dashboard's read (docs/specs/ui-core.md §5.2). */
export const setupPageInput = z.object({ tournamentId: id });
export type SetupPageInput = z.input<typeof setupPageInput>;

export const previewBracketInput = z.object({ tournamentId: id });
export type PreviewBracketInput = z.input<typeof previewBracketInput>;

/** Player type-ahead (docs/specs/ui-core.md §5.4): Players whose name matches `query`. */
export const searchPlayersInput = z.object({
  tournamentId: id,
  query: name,
  /** How many Players to return at most. */
  limit: z.number().int().min(1).max(20).default(10),
});
export type SearchPlayersInput = z.input<typeof searchPlayersInput>;

/** One Player offered by the type-ahead. */
export interface PlayerSearchResult {
  playerId: string;
  name: string;
  /** Whether this Player is already a Participant in the Tournament searched from. */
  isParticipant: boolean;
  /**
   * When the Tournament is in an Event: how many of that Event's Tournaments this Player is already
   * entered in, and the Event's maximum per Player (null for none). Both null for a standalone Tournament.
   * Add Participant warns when the Player is at or over the limit (registration spec §3.3).
   */
  eventEntryCount: number | null;
  eventLimit: number | null;
}

/**
 * Custom Round names as stored: tied to the Format and Bracket size they were written for, because
 * Round numbers mean something else once either changes. See `activeRoundNames`.
 */
export const storedRoundNames = z.object({
  format: z.enum(["singleElimination", "doubleElimination"]),
  size: z.number().int(),
  names: roundNames,
});
export type StoredRoundNames = z.infer<typeof storedRoundNames>;

/** Drops names that are empty, so "reset to default" is just clearing the field. */
export function withoutBlankNames(names: RoundNames): RoundNames {
  return Object.fromEntries(Object.entries(names).filter(([, name]) => name.trim() !== ""));
}

/**
 * The custom names in force: those stored for this Format and Bracket size. A resize (Participants
 * join or leave) or a Format change clears them, so no stale name lands on a different Round.
 */
export function activeRoundNames(
  stored: unknown,
  format: StoredRoundNames["format"],
  size: number,
): RoundNames {
  const parsed = storedRoundNames.safeParse(stored);
  if (!parsed.success || parsed.data.format !== format || parsed.data.size !== size) return {};
  return parsed.data.names;
}

/** Event Admin only: opens or closes registration for the whole Event (registration spec §3.2). */
export const setEventRegistrationOpenInput = z.object({ eventId: id, open: z.boolean() });
export type SetEventRegistrationOpenInput = z.input<typeof setEventRegistrationOpenInput>;

/**
 * Sets the Event's maximum Tournaments per Player (registration spec §3.3): a whole number of at least 1,
 * or `null` for no limit. Lowering it removes nobody.
 */
export const setMaxTournamentsPerPlayerInput = z.object({
  eventId: id,
  max: z
    .number()
    .int("The limit must be a whole number")
    .min(1, "The limit must be at least 1")
    .max(1000, "The limit can't be more than 1000")
    .nullable(),
});
export type SetMaxTournamentsPerPlayerInput = z.input<typeof setMaxTournamentsPerPlayerInput>;

/**
 * The acting User registers for the ticked Tournaments of an Event, each with an optional Entry Name
 * (their Player's name without one). At least one, at most REGISTER_FOR_EVENT_MAX_ENTRIES, and no
 * Tournament twice.
 */
export const REGISTER_FOR_EVENT_MAX_ENTRIES = 50;
export const registerForEventInput = z.object({
  eventId: id,
  entries: z
    .array(z.object({ tournamentId: id, entryName: name.optional() }))
    .min(1)
    // Far more than any Event has: each entry locks a row, so a request can't ask for thousands.
    .max(REGISTER_FOR_EVENT_MAX_ENTRIES)
    .refine((entries) => new Set(entries.map((e) => e.tournamentId)).size === entries.length, {
      message: "Each Tournament can only be ticked once",
    }),
});
export type RegisterForEventInput = z.input<typeof registerForEventInput>;
