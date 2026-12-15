import { z } from "zod";
import type { Schedule } from "./schedule";
import type { EventStatus, eventStaffRole } from "./events";
import type { role, StageFormat, TournamentFormat } from "./setup";

// Inputs to the public reads (docs/specs/tournament-core.md §3.3). They need no Staff role.

const id = z.string().min(1);

/** A Tournament's Placements. */
export const tournamentPlacementsInput = z.object({ tournamentId: id });
export type TournamentPlacementsInput = z.input<typeof tournamentPlacementsInput>;

/** One Player's Placements across every Tournament they've entered. */
export const playerPlacementsInput = z.object({ playerId: id });
export type PlayerPlacementsInput = z.input<typeof playerPlacementsInput>;

/**
 * The Tournament page, by the Tournament's slug, and by its Event's slug (`/e/{event}/{tournament}`)
 * when it's in one. Any string: a slug no Tournament has (or one the viewer can't see) is simply not
 * found, and a Tournament in an Event isn't found without its `eventSlug`, or the other way round.
 */
export const tournamentPageInput = z.object({
  slug: z.string().min(1),
  eventSlug: z.string().min(1).nullish(),
});
export type TournamentPageInput = z.input<typeof tournamentPageInput>;

/** A Tournament's status, as the lists show it. Kept by the core (tournament-core spec §2). */
export type TournamentListStatus = "DRAFT" | "STARTED" | "COMPLETED";

/** One Tournament in the home list (ui-core spec §4). */
export interface TournamentListItem {
  tournamentId: string;
  name: string;
  /** Its URL is `/t/{slug}`, or `/e/{eventSlug}/{slug}` in an Event. */
  slug: string;
  /** The slug of the Event it's in, or `null` for a standalone Tournament. */
  eventSlug: string | null;
  title: { titleId: string; name: string };
  format: TournamentFormat;
  /** Its Format chain (stage-sequences spec §2.1), which the list shows. */
  formatChain: StageFormat[];
  status: TournamentListStatus;
  participantCount: number;
  /** While it's Started, where it is: "Top 8 · 3 on now". `null` otherwise. */
  progress: string | null;
  /** Its scheduled start, while it hasn't started and has one. */
  schedule: Schedule | null;
}

/**
 * A Published Event on Home (events spec §6.4): one card, with its Published Tournaments nested.
 * Those Tournaments aren't listed again on their own.
 */
export interface EventListItem {
  eventId: string;
  name: string;
  /** Its URL is `/e/{slug}`. */
  slug: string;
  /** `YYYY-MM-DD`. */
  startDate: string;
  endDate: string | null;
  location: string;
  /** Worked out from all its Tournaments (events spec §2.4). */
  status: EventStatus;
  /** Its Published Tournaments, oldest first. */
  tournaments: TournamentListItem[];
}

/** An entry on Home: a standalone Tournament or an Event card, in one list (events spec §6.4). */
export type HomeEntry = ({ kind: "tournament" } & TournamentListItem) | ({ kind: "event" } & EventListItem);

/** One Tournament in "My Tournaments": any the signed-in User is staff on, Published or not. */
export interface MyTournamentItem extends TournamentListItem {
  published: boolean;
  /** The User's Staff role in it. */
  role: z.infer<typeof role>;
  /** The name of the Event it's in, or `null` for a standalone Tournament. */
  eventName: string | null;
}

/** An Event the User has an Event role in, as one card in "My Tournaments" (events spec §6.4). */
export interface MyEventItem {
  eventId: string;
  name: string;
  slug: string;
  startDate: string;
  endDate: string | null;
  status: EventStatus;
  published: boolean;
  /** The User's Event role. */
  role: z.infer<typeof eventStaffRole>;
  /** All its Tournaments, Published or not (an Event's staff are staff of every one), oldest first. */
  tournaments: (TournamentListItem & { published: boolean })[];
}

/**
 * One row of the Entered section of "My Tournaments" (registration spec §7): a Participant of the
 * User's Player in a Tournament that hasn't Completed, grouped by Event where there is one.
 */
export interface EnteredItem extends TournamentListItem {
  /** The name of the Event it's in, or `null` for a standalone Tournament (`eventSlug` is its slug). */
  eventName: string | null;
  participantId: string;
  entryName: string;
  /** Whether the Tournament is still Published: an Unpublished one isn't a page the User can open. */
  published: boolean;
  /** Check-in is open, so the Player can check themselves in (registration spec §6.2). */
  checkInOpen: boolean;
  /** The Player has checked in. */
  checkedIn: boolean;
}

/** What the Register section of an Event page needs about the signed-in User (registration spec §4.2). */
export interface MyEventRegistration {
  /** The Player's name, or for a User with no Player yet the name their Player will get. */
  playerName: string;
  /** Their entries in the Event's Tournaments, by Tournament id. */
  entries: { tournamentId: string; participantId: string; entryName: string }[];
}

/** What the Register control on a Tournament page needs about the signed-in User. */
export interface MyRegistration {
  /** The Player's name, or for a User with no Player yet the name their Player will get. */
  playerName: string;
  /** Their entry in this Tournament, or `null` if they haven't entered. */
  entry: { participantId: string; entryName: string; checkInOpen: boolean; checkedIn: boolean } | null;
}

/** An entry in "My Tournaments": an Event card, or a Tournament the User is staff of on its own. */
export type MyEntry = ({ kind: "event" } & MyEventItem) | ({ kind: "tournament" } & MyTournamentItem);
