import type { Prisma } from "@tournamentarc/db";
import {
  eventStatus,
  formatDateOnly,
  type EnteredItem,
  type EventListItem,
  type HomeEntry,
  type MyEntry,
  type MyEventRegistration,
  type MyRegistration,
  type MyEventItem,
  type MyTournamentItem,
  type TournamentListItem,
} from "@tournamentarc/shared";
import { effectiveRoleOfRow, effectiveRoleSelect } from "./effective-role";
import type { Db } from "./operation";
import { progressOf, progressSelect } from "./tournament-progress";

// The home page's lists (ui-core spec §4, §10; events spec §6.4): the public list of Published
// Tournaments and Events, and a signed-in User's "My Tournaments". No search in v1.
//
// A Published Event is one entry with its Published Tournaments nested, and its Tournaments aren't
// listed again on their own. Events and standalone Tournaments share one order.

/**
 * How long a Completed Tournament stays in the home list: it's "recent" while any of its Matches
 * changed (was reported, corrected or DQ'd) in the last 14 days. The last Match to change is when
 * the Tournament completed, unless a correction came later, which keeps it listed a little longer.
 * Draft and Started Tournaments are always listed: Draft ones are coming up, Started ones in progress.
 * An Event is listed while any of its Published Tournaments is.
 */
export const RECENT_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

/** What both lists need from each Tournament row. */
const listSelect = {
  id: true,
  name: true,
  slug: true,
  createdAt: true,
  title: { select: { id: true, name: true } },
  // `progressSelect` brings the Stages (Stage 1 starts the Tournament, so its startedAt is when the
  // Tournament started), the Participant count and the Matches that are on now.
  ...progressSelect,
} satisfies Prisma.TournamentSelect;

type ListRow = Prisma.TournamentGetPayload<{ select: typeof listSelect }>;

function toListItem(row: ListRow, eventSlug: string | null): TournamentListItem {
  return {
    tournamentId: row.id,
    name: row.name,
    slug: row.slug,
    eventSlug,
    title: { titleId: row.title.id, name: row.title.name },
    format: row.format,
    status: row.status,
    participantCount: row._count.participants,
    progress: progressOf(row),
  };
}

/** When it started, or for a Draft Tournament when it was created. */
const sortTime = (row: ListRow): number =>
  (row.stages.find((s) => s.position === 1)?.startedAt ?? row.createdAt).getTime();

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Oldest first, for the Tournaments inside an Event's card. */
const oldestFirst = (a: ListRow, b: ListRow): number =>
  a.createdAt.getTime() - b.createdAt.getTime() || byId(a.id, b.id);

/**
 * When an Event sorts at: when its first Tournament started, or its start date while no Tournament
 * has (events spec §6.4). A date has no time, so it counts from the start of that day (UTC).
 */
function eventSortTime(startDate: Date, tournaments: ListRow[]): number {
  const started = tournaments.flatMap((t) => t.stages.find((s) => s.position === 1)?.startedAt ?? []);
  return started.length > 0 ? Math.min(...started.map((d) => d.getTime())) : startDate.getTime();
}

/** Newest first, then by id. */
function newestFirst<T extends { time: number; id: string }>(a: T, b: T): number {
  return b.time - a.time || byId(a.id, b.id);
}

/**
 * Public. The home list: Published Tournaments that are coming up (Draft), in progress (Started) or
 * recent (Completed, see RECENT_DAYS), and Published Events with such a Tournament, newest first by
 * when they started, Draft ones (and Upcoming Events, by their start date) by when they were
 * created. An Event is one entry with its Published Tournaments nested (all of them, whatever
 * their status), and those aren't listed on their own. Unpublished Tournaments and Events are never
 * in it, even for their staff: they have My Tournaments. `now` is for tests.
 */
export async function homeList(db: Db, now: Date = new Date()): Promise<HomeEntry[]> {
  const recentSince = new Date(now.getTime() - RECENT_DAYS * DAY_MS);
  const homeWorthy: Prisma.TournamentWhereInput = {
    OR: [
      { status: { in: ["DRAFT", "STARTED"] } },
      { status: "COMPLETED", matches: { some: { updatedAt: { gte: recentSince } } } },
    ],
  };

  const [standalone, events] = await Promise.all([
    db.tournament.findMany({
      // Standalone and Published: everyone's view.
      where: { AND: [{ deletedAt: null, published: true, eventId: null }, homeWorthy] },
      select: listSelect,
    }),
    db.event.findMany({
      where: {
        deletedAt: null,
        published: true,
        tournaments: { some: { AND: [{ deletedAt: null, published: true }, homeWorthy] } },
      },
      select: {
        id: true,
        name: true,
        slug: true,
        startDate: true,
        endDate: true,
        location: true,
        // Every Tournament counts towards the Event's status; only Published ones are shown (§2.4).
        tournaments: { where: { deletedAt: null }, select: { ...listSelect, published: true } },
      },
    }),
  ]);

  const entries = [
    ...standalone.map((row) => ({
      time: sortTime(row),
      id: row.id,
      entry: { kind: "tournament", ...toListItem(row, null) } as HomeEntry,
    })),
    ...events.map((event) => {
      const shown = event.tournaments.filter((t) => t.published).sort(oldestFirst);
      const item: EventListItem = {
        eventId: event.id,
        name: event.name,
        slug: event.slug,
        startDate: formatDateOnly(event.startDate),
        endDate: event.endDate && formatDateOnly(event.endDate),
        location: event.location,
        status: eventStatus(event.tournaments.map((t) => t.status)),
        tournaments: shown.map((t) => toListItem(t, event.slug)),
      };
      return {
        time: eventSortTime(event.startDate, shown),
        id: event.id,
        entry: { kind: "event", ...item } as HomeEntry,
      };
    }),
  ];
  return entries.sort(newestFirst).map((e) => e.entry);
}

/**
 * Signed-in only. "My Tournaments", in the same order as the home list: an Event card for each
 * Event `userId` has an Event role in (with all its Tournaments nested, Published or not), and each
 * Tournament they're staff of by a Tournament role only, on its own with its Event's name. A
 * Tournament they hold a role in and also reach through an Event role is only in the Event's card.
 */
export async function myTournaments(db: Db, userId: string): Promise<MyEntry[]> {
  const eventRole = { deletedAt: null, roles: { some: { userId } } } satisfies Prisma.EventWhereInput;
  const [events, tournaments] = await Promise.all([
    db.event.findMany({
      where: eventRole,
      select: {
        id: true,
        name: true,
        slug: true,
        startDate: true,
        endDate: true,
        published: true,
        roles: { where: { userId }, select: { role: true } },
        tournaments: { where: { deletedAt: null }, select: { ...listSelect, published: true } },
      },
    }),
    db.tournament.findMany({
      where: { deletedAt: null, roles: { some: { userId } }, NOT: { event: eventRole } },
      select: {
        ...listSelect,
        published: true,
        ...effectiveRoleSelect(userId),
        event: { select: { slug: true, name: true, ...effectiveRoleSelect(userId).event.select } },
      },
    }),
  ]);

  const entries = [
    ...tournaments.map((row) => {
      const item: MyTournamentItem = {
        ...toListItem(row, row.event?.slug ?? null),
        published: row.published,
        role: effectiveRoleOfRow(row)!,
        eventName: row.event?.name ?? null,
      };
      return { time: sortTime(row), id: row.id, entry: { kind: "tournament", ...item } as MyEntry };
    }),
    ...events.map((event) => {
      const all = event.tournaments.sort(oldestFirst);
      const item: MyEventItem = {
        eventId: event.id,
        name: event.name,
        slug: event.slug,
        startDate: formatDateOnly(event.startDate),
        endDate: event.endDate && formatDateOnly(event.endDate),
        status: eventStatus(all.map((t) => t.status)),
        published: event.published,
        role: event.roles[0]!.role,
        tournaments: all.map((t) => ({ ...toListItem(t, event.slug), published: t.published })),
      };
      return {
        time: eventSortTime(event.startDate, all),
        id: event.id,
        entry: { kind: "event", ...item } as MyEntry,
      };
    }),
  ];
  return entries.sort(newestFirst).map((e) => e.entry);
}

/**
 * Signed-in only. The Entered section of "My Tournaments" (registration spec §7): every Participant
 * of the User's Player in a Tournament that hasn't Completed, standalone or in an Event (the view
 * groups them by Event), in the same order as the other lists.
 */
export async function enteredTournaments(db: Db, userId: string): Promise<EnteredItem[]> {
  const rows = await db.participant.findMany({
    where: {
      player: { userId },
      tournament: { deletedAt: null, status: { not: "COMPLETED" } },
    },
    select: {
      id: true,
      entryName: true,
      checkedInAt: true,
      tournament: {
        select: {
          ...listSelect,
          published: true,
          checkInEnabled: true,
          checkInOpen: true,
          event: { select: { slug: true, name: true } },
        },
      },
    },
  });
  return rows
    .map((row) => ({
      time: sortTime(row.tournament),
      id: row.tournament.id,
      item: {
        ...toListItem(row.tournament, row.tournament.event?.slug ?? null),
        eventName: row.tournament.event?.name ?? null,
        participantId: row.id,
        entryName: row.entryName,
        published: row.tournament.published,
        checkInOpen: row.tournament.checkInEnabled && row.tournament.checkInOpen,
        checkedIn: row.checkedInAt !== null,
      } satisfies EnteredItem,
    }))
    .sort(newestFirst)
    .map((e) => e.item);
}

/**
 * Signed-in only, read-only. What the Register section of an Event's page shows for this User: the
 * name their entries would default to, and the Event's Tournaments they've entered.
 */
export async function myEventRegistration(
  db: Db,
  userId: string,
  eventId: string,
): Promise<MyEventRegistration> {
  const [user, player] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { name: true } }),
    db.player.findUnique({
      where: { userId },
      select: {
        name: true,
        participants: {
          where: { tournament: { eventId, deletedAt: null } },
          select: { id: true, entryName: true, tournamentId: true },
        },
      },
    }),
  ]);
  return {
    playerName: player?.name ?? user?.name ?? "",
    entries: (player?.participants ?? []).map((p) => ({
      tournamentId: p.tournamentId,
      participantId: p.id,
      entryName: p.entryName,
    })),
  };
}

/**
 * Signed-in only, read-only. What the Register control on a standalone Tournament's page shows for
 * this User: the name their entry would default to, and their entry if they have one.
 */
export async function myRegistration(db: Db, userId: string, tournamentId: string): Promise<MyRegistration> {
  const [user, player, tournament] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { name: true } }),
    db.player.findUnique({
      where: { userId },
      select: {
        name: true,
        participants: { where: { tournamentId }, select: { id: true, entryName: true, checkedInAt: true } },
      },
    }),
    db.tournament.findUnique({
      where: { id: tournamentId },
      select: { checkInEnabled: true, checkInOpen: true },
    }),
  ]);
  const entry = player?.participants[0];
  return {
    playerName: player?.name ?? user?.name ?? "",
    entry: entry
      ? {
          participantId: entry.id,
          entryName: entry.entryName,
          checkInOpen: !!tournament?.checkInEnabled && !!tournament.checkInOpen,
          checkedIn: entry.checkedInAt !== null,
        }
      : null,
  };
}
