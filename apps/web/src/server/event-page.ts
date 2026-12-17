import type { EventStaffRole, TournamentStatus } from "@tournamentarc/db";
import {
  eventPageInput,
  eventStatus,
  formatDateOnly,
  type EventPageInput,
  type Schedule,
  type EventStatus,
  type StageFormat,
  type TournamentFormat,
} from "@tournamentarc/shared";
import { liveImageId } from "./event-images";
import { loadDescriptionImages } from "./description-images";
import type { DescriptionImages } from "@/components/markdown/markdown-content";
import { eventPlayers, type EventPlayer } from "./event-players";
import { eventVisibleTo } from "./event-visibility";
import { NotFoundError } from "./errors";
import { parseInput, type Db } from "./operation";
import { scheduleOf } from "./schedule";
import { tournamentFormat, tournamentFormatChain } from "./tournament-format";
import { progressOf, progressSelect } from "./tournament-progress";

// The Event page read (docs/specs/events.md §6.2): what `/e/{event}` draws from. The page is live: it
// reads this again whenever one of its Tournaments publishes a live-update event.

/** A Published Tournament of the Event, as its card needs it so far. */
export interface EventPageTournament {
  tournamentId: string;
  name: string;
  /** Its URL is `/e/{event}/{slug}`. */
  slug: string;
  title: string;
  format: TournamentFormat;
  /** Its Format chain (stage-sequences spec §2.1). */
  formatChain: StageFormat[];
  status: TournamentStatus;
  participantCount: number;
  /** When it's scheduled to start, in the Event's time zone, while it's still in Draft. `null` otherwise. */
  schedule: Schedule | null;
  /**
   * Whether it takes registrations while the Event's registration is open (registration spec §3.2): it's
   * in Draft and its check-in isn't open. Opening check-in closes registration for it.
   */
  takesRegistrations: boolean;
  /** While it's Started, where it is: "Top 8 · 3 on now" (spec §6.2). `null` otherwise, or before a Match can be played. */
  progress: string | null;
  /** Once it's Completed, its top 8 Placements (spec §6.2, §7), best first. Empty until then. */
  top8: EventTournamentPlacement[];
}

/** One Participant's Placement in a Completed Tournament, for its card. Ties share a number. */
export interface EventTournamentPlacement {
  participantId: string;
  entryName: string;
  number: number;
}

/** The highest Placement a card lists. */
export const TOP_PLACEMENTS = 8;

export interface EventPage {
  eventId: string;
  name: string;
  slug: string;
  /** `YYYY-MM-DD`: dates only, no times. */
  startDate: string;
  endDate: string | null;
  /** The venue's IANA time zone, or `null` for an Event that hasn't had one set yet. */
  timeZone: string | null;
  location: string;
  description: string | null;
  /** The sizes of the images in `description`, for `MarkdownContent`. */
  descriptionImages: DescriptionImages;
  published: boolean;
  /**
   * Players can register for the Event's Published Tournaments still in Draft (registration spec
   * §3.2). Only ever while Published. Those Tournaments are the ones in `tournaments` with `takesRegistrations`.
   */
  registrationOpen: boolean;
  /** What check-in starts as on a new Tournament in the Event. */
  checkInEnabledDefault: boolean;
  /** The most of the Event's Tournaments one Player can be entered in (registration spec §3.3), or `null` for no limit. */
  maxTournamentsPerPlayer: number | null;
  /** Branding (spec §2.2): `#rrggbb`, or `null` for the default look. */
  mainColor: string | null;
  accentColor: string | null;
  /** The banner and logo (spec §2.2, ADR-0006): Image ids for `/img/<id>/<size>`, or `null`. Never a removed or taken-down Image. */
  bannerImageId: string | null;
  logoImageId: string | null;
  /** Worked out from its Tournaments, never stored (spec §2.4). */
  status: EventStatus;
  /** The viewer's Event role, or `null` (signed out, not Event staff, or only staff of a Tournament in it). */
  viewerRole: EventStaffRole | null;
  /**
   * How many of the Event's Tournaments aren't Published, so Event staff can be told why they take no registrations
   * (registration spec §3.2). `0` for everyone who isn't Event staff: it isn't theirs to see.
   */
  unpublishedTournamentCount: number;
  /** The Published Tournaments in the Event, oldest first. On an Unpublished Event, someone who is staff of only some of its Tournaments gets just those. */
  tournaments: EventPageTournament[];
  /** One per Registration, by name, with the Tournaments shown above that they entered (spec §6.2 item 3). */
  players: EventPlayer[];
}

/**
 * Public. The Event page read, by Event slug, for `viewerId` (`null` when signed out).
 *
 * Throws NotFoundError when no Event has the slug, or when it's Unpublished and the viewer isn't
 * staff of the Event or of one of its Tournaments: the same error either way, so an Unpublished
 * Event's existence never leaks. Takes no lock.
 */
export async function eventPage(db: Db, viewerId: string | null, input: EventPageInput): Promise<EventPage> {
  const { slug } = parseInput(eventPageInput, input);

  const event = await db.event.findFirst({
    where: { AND: [{ slug }, eventVisibleTo(viewerId)] },
    include: {
      bannerImage: { select: { id: true, removedAt: true } },
      logoImage: { select: { id: true, removedAt: true } },
      roles: viewerId === null ? false : { where: { userId: viewerId }, select: { role: true } },
      // Status counts every Tournament in the Event, Published or not (spec §2.4).
      tournaments: {
        where: { deletedAt: null },
        select: {
          id: true,
          name: true,
          slug: true,
          published: true,
          startsAt: true,
          timeZone: true,
          checkInEnabled: true,
          checkInOpen: true,
          title: { select: { name: true } },
          ...progressSelect,
          // Only a Completed Tournament has stored Placements.
          participants: {
            where: { placement: { number: { lte: TOP_PLACEMENTS } } },
            select: { id: true, entryName: true, seed: true, placement: { select: { number: true } } },
          },
          roles: viewerId === null ? false : { where: { userId: viewerId }, select: { role: true } },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      },
    },
  });
  if (!event) throw new NotFoundError("Event", slug);

  // On an Unpublished Event, someone who's staff of only some of its Tournaments sees only those
  // (spec §4). They aren't Event staff, so the rest of the Event isn't theirs to see.
  const ownTournamentsOnly = !event.published && viewerId !== null && event.roles?.length === 0;
  const shown = ownTournamentsOnly
    ? event.tournaments.filter((t) => (t.roles?.length ?? 0) > 0)
    : event.tournaments.filter((t) => t.published);

  const players = await eventPlayers(db, event.id, { id: { in: shown.map((t) => t.id) } });

  return {
    eventId: event.id,
    name: event.name,
    slug: event.slug,
    startDate: formatDateOnly(event.startDate),
    endDate: event.endDate && formatDateOnly(event.endDate),
    timeZone: event.timeZone,
    location: event.location,
    description: event.description,
    descriptionImages: await loadDescriptionImages(db, event.description),
    published: event.published,
    registrationOpen: event.published && event.registrationOpen,
    checkInEnabledDefault: event.checkInEnabledDefault,
    maxTournamentsPerPlayer: event.maxTournamentsPerPlayer,
    mainColor: event.mainColor,
    accentColor: event.accentColor,
    bannerImageId: liveImageId(event.bannerImage),
    logoImageId: liveImageId(event.logoImage),
    status: eventStatus((ownTournamentsOnly ? shown : event.tournaments).map((t) => t.status)),
    viewerRole: event.roles?.[0]?.role ?? null,
    tournaments: shown.map((t) => ({
      tournamentId: t.id,
      name: t.name,
      slug: t.slug,
      title: t.title.name,
      format: tournamentFormat(t.stages),
      formatChain: tournamentFormatChain(t.stages),
      status: t.status,
      participantCount: t._count.participants,
      schedule: t.status === "DRAFT" ? scheduleOf({ ...t, event }) : null,
      takesRegistrations: t.status === "DRAFT" && !(t.checkInEnabled && t.checkInOpen),
      progress: progressOf(t),
      top8:
        t.status === "COMPLETED"
          ? t.participants
              .toSorted(
                (a, b) =>
                  a.placement!.number - b.placement!.number ||
                  (a.seed ?? Infinity) - (b.seed ?? Infinity) ||
                  a.id.localeCompare(b.id),
              )
              .map((p) => ({ participantId: p.id, entryName: p.entryName, number: p.placement!.number }))
          : [],
    })),
    unpublishedTournamentCount:
      (event.roles?.length ?? 0) > 0 ? event.tournaments.filter((t) => !t.published).length : 0,
    players,
  };
}

/**
 * The Event page read for a page request, which may or may not be signed in. Reads as a signed-out
 * visitor first, and only asks who's signed in when that finds nothing: a Published Event's page
 * never looks at the session (so it renders the same for everyone), and an Unpublished one is still
 * shown to its staff. Throws NotFoundError, like `eventPage`.
 *
 * `viewerRole` is only filled in for an Unpublished Event (the only time it asks).
 */
export async function eventPageForVisitor(
  db: Db,
  currentUserId: () => Promise<string | null>,
  input: EventPageInput,
): Promise<EventPage> {
  try {
    return await eventPage(db, null, input);
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
    const viewerId = await currentUserId();
    if (viewerId === null) throw error;
    return eventPage(db, viewerId, input);
  }
}

/**
 * What only Event staff see of an Event, for a page read without the session: the User's role in it
 * (`null` if they aren't its Admin or Organizer, or it doesn't exist), and how many of its Tournaments aren't
 * Published, which is `0` for everyone else.
 */
export async function eventStaffView(
  db: Db,
  eventId: string,
  userId: string,
): Promise<{ role: EventStaffRole | null; unpublishedTournamentCount: number }> {
  const event = await db.event.findFirst({
    where: { id: eventId, deletedAt: null },
    select: {
      roles: { where: { userId }, select: { role: true } },
      tournaments: { where: { deletedAt: null, published: false }, select: { id: true } },
    },
  });
  const role = event?.roles[0]?.role ?? null;
  return { role, unpublishedTournamentCount: role === null ? 0 : (event?.tournaments.length ?? 0) };
}
