import type { Prisma } from "@tournamentarc/db";
import {
  eventStatus,
  formatDateOnly,
  type EnteredItem,
  type EventListItem,
  type HomeEntry,
  type MyEntry,
  type EntryRowData,
  type MyEntries,
  type MyEventItem,
  type MyTournamentItem,
  type TournamentListItem,
} from "@tournamentarc/shared";
import { myEntriesInput, type MyEntriesInput } from "@tournamentarc/shared";
import { countEntriesInEvent, limitReachedMessage } from "./event-registrations";
import { effectiveRoleOfRow, effectiveRoleSelect } from "./effective-role";
import { parseInput, type Db } from "./operation";
import { scheduleOf } from "./schedule";
import { takesRegistrations } from "./registration-state";
import { tournamentFormat, tournamentFormatChain } from "./tournament-format";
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
 * Started Tournaments are always listed (in progress). So is a Draft one with no start time. A Draft one
 * with a start time is listed until that start time is more than 14 days past, so one nobody started
 * leaves Home as a Completed one does (it stays in My Tournaments, which lists everything).
 * An Event is listed while any of its Published Tournaments is, so one whose only Published Tournaments
 * are such stale Drafts leaves Home too.
 */
export const RECENT_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

/** What both lists need from each Tournament row. */
const listSelect = {
  id: true,
  name: true,
  slug: true,
  createdAt: true,
  published: true,
  // When it's scheduled to start, and its own time zone (a Tournament in an Event uses the Event's).
  startsAt: true,
  timeZone: true,
  title: { select: { id: true, name: true } },
  // `progressSelect` brings the Stages (Stage 1 starts the Tournament, so its startedAt is when the
  // Tournament started), the Participant count and the Matches that are on now.
  ...progressSelect,
} satisfies Prisma.TournamentSelect;

type ListRow = Prisma.TournamentGetPayload<{ select: typeof listSelect }>;

/** What a card needs of its Event: its slug, and the time zone its Tournaments start in. */
interface EventRef {
  slug: string;
  timeZone: string | null;
}

function toListItem(row: ListRow, event: EventRef | null): TournamentListItem {
  return {
    tournamentId: row.id,
    name: row.name,
    slug: row.slug,
    eventSlug: event?.slug ?? null,
    title: { titleId: row.title.id, name: row.title.name },
    format: tournamentFormat(row.stages),
    formatChain: tournamentFormatChain(row.stages),
    status: row.status,
    participantCount: row._count.participants,
    progress: progressOf(row),
    // Once it has started, `startedAt` is what pages show, so its start time is dropped.
    schedule: row.status === "DRAFT" ? scheduleOf({ ...row, event }) : null,
  };
}

/**
 * When it started; for a Published Draft Tournament with a start time, that start time (which has
 * passed, or it would be upcoming); for any other Draft Tournament, when it was created.
 */
const sortTime = (row: ListRow): number =>
  (
    row.stages.find((s) => s.position === 1)?.startedAt ??
    (row.published && row.status === "DRAFT" ? row.startsAt : null) ??
    row.createdAt
  ).getTime();

/**
 * When a Published Tournament that hasn't started is scheduled to, or `null` if it has no start time,
 * has started, or its start time has passed (`startsAt <= now`). These sort first, soonest first
 * (ui-core spec §4); once the start time has passed, the Tournament sorts among the rest by it.
 */
const upcomingStart = (row: ListRow, now: Date): number | null =>
  row.published && row.status === "DRAFT" && row.startsAt && row.startsAt > now
    ? row.startsAt.getTime()
    : null;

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

/**
 * Upcoming Tournaments (a start time still ahead) come first, soonest first. The rest follow, newest
 * first, then by id.
 */
function homeOrder<T extends { time: number; id: string; upcoming?: number | null }>(a: T, b: T): number {
  const [upA, upB] = [a.upcoming ?? null, b.upcoming ?? null];
  if (upA !== null && upB !== null) return upA - upB || byId(a.id, b.id);
  if (upA !== null) return -1;
  if (upB !== null) return 1;
  return b.time - a.time || byId(a.id, b.id);
}

/**
 * Public. The home list: Published Tournaments that are coming up (Draft), in progress (Started) or
 * recent (Completed, see RECENT_DAYS), and Published Events with such a Tournament. Standalone
 * Tournaments that haven't started and whose start time is still ahead come first, soonest first. The
 * rest are newest first by when they started, Draft ones whose start time has passed by that, other Draft
 * ones (and Upcoming Events, by their start date) by when they were created. A Draft one more than
 * RECENT_DAYS past its start time isn't listed. An Event is one entry with its Published Tournaments nested (all of them, whatever
 * their status), and those aren't listed on their own. Unpublished Tournaments and Events are never
 * in it, even for their staff: they have My Tournaments. `now` is for tests.
 */
export async function homeList(db: Db, now: Date = new Date()): Promise<HomeEntry[]> {
  const recentSince = new Date(now.getTime() - RECENT_DAYS * DAY_MS);
  const homeWorthy: Prisma.TournamentWhereInput = {
    OR: [
      { status: "STARTED" },
      { status: "DRAFT", OR: [{ startsAt: null }, { startsAt: { gte: recentSince } }] },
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
        timeZone: true,
        location: true,
        // Every Tournament counts towards the Event's status; only Published ones are shown (§2.4).
        tournaments: { where: { deletedAt: null }, select: { ...listSelect, published: true } },
      },
    }),
  ]);

  const entries = [
    ...standalone.map((row) => ({
      time: sortTime(row),
      upcoming: upcomingStart(row, now),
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
        tournaments: shown.map((t) => toListItem(t, event)),
      };
      return {
        time: eventSortTime(event.startDate, shown),
        id: event.id,
        entry: { kind: "event", ...item } as HomeEntry,
      };
    }),
  ];
  return entries.sort(homeOrder).map((e) => e.entry);
}

/**
 * Signed-in only. "My Tournaments", in the same order as the home list: an Event card for each
 * Event `userId` has an Event role in (with all its Tournaments nested, Published or not), and each
 * Tournament they're staff of by a Tournament role only, on its own with its Event's name. A
 * Tournament they hold a role in and also reach through an Event role is only in the Event's card.
 */
export async function myTournaments(db: Db, userId: string, now: Date = new Date()): Promise<MyEntry[]> {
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
        timeZone: true,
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
        event: {
          select: { slug: true, name: true, timeZone: true, ...effectiveRoleSelect(userId).event.select },
        },
      },
    }),
  ]);

  const entries = [
    ...tournaments.map((row) => {
      const item: MyTournamentItem = {
        ...toListItem(row, row.event),
        published: row.published,
        role: effectiveRoleOfRow(row)!,
        eventName: row.event?.name ?? null,
      };
      return {
        time: sortTime(row),
        upcoming: upcomingStart(row, now),
        id: row.id,
        entry: { kind: "tournament", ...item } as MyEntry,
      };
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
        tournaments: all.map((t) => ({ ...toListItem(t, event), published: t.published })),
      };
      return {
        time: eventSortTime(event.startDate, all),
        id: event.id,
        entry: { kind: "event", ...item } as MyEntry,
      };
    }),
  ];
  return entries.sort(homeOrder).map((e) => e.entry);
}

/**
 * Signed-in only. The Entered section of "My Tournaments" (registration spec §7): every Participant
 * of the User's Player in a Tournament that hasn't Completed, standalone or in an Event (the view
 * groups them by Event), in the same order as the other lists.
 */
export async function enteredTournaments(
  db: Db,
  userId: string,
  now: Date = new Date(),
): Promise<EnteredItem[]> {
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
          registrationOpen: true,
          status: true,
          eventId: true,
          event: {
            select: { slug: true, name: true, timeZone: true, published: true, registrationOpen: true },
          },
        },
      },
    },
  });
  return rows
    .map((row) => ({
      time: sortTime(row.tournament),
      upcoming: upcomingStart(row.tournament, now),
      id: row.tournament.id,
      item: {
        ...toListItem(row.tournament, row.tournament.event),
        eventName: row.tournament.event?.name ?? null,
        participantId: row.id,
        entryName: row.entryName,
        published: row.tournament.published,
        checkInOpen: row.tournament.checkInEnabled && row.tournament.checkInOpen,
        checkedIn: row.checkedInAt !== null,
        registrationOpen: takesRegistrations(row.tournament, row.tournament.event),
        eventId: row.tournament.eventId,
      } satisfies EnteredItem,
    }))
    .sort(homeOrder)
    .map((e) => e.item);
}

export type EntriesScope = MyEntriesInput;

/**
 * Signed-in only, read-only. What the entry rows on a page show for this User (registration spec
 * §4, §5.2): a row for each Published Tournament in scope, with the Player's entry in it, and for
 * the Player's entries in unpublished ones too, so an entered row never disappears. An Event scope
 * gives every Tournament of the Event, a Tournament scope that Tournament alone (its Event
 * still decides what an Entry Name starts as). A Tournament nobody may see, or that doesn't exist,
 * simply has no row.
 */
export async function myEntries(db: Db, userId: string, input: EntriesScope): Promise<MyEntries> {
  const scope = parseInput(myEntriesInput, input);
  const only = "tournamentId" in scope ? scope.tournamentId : null;
  let eventId = "eventId" in scope ? scope.eventId : null;
  if (only !== null) {
    eventId =
      (await db.tournament.findFirst({ where: { id: only, deletedAt: null }, select: { eventId: true } }))
        ?.eventId ?? null;
  }
  const [user, player, tournaments, event] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { name: true } }),
    db.player.findUnique({ where: { userId }, select: { id: true, name: true } }),
    db.tournament.findMany({
      where: only === null ? { eventId, deletedAt: null } : { id: only, deletedAt: null },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        published: true,
        registrationOpen: true,
        checkInEnabled: true,
        checkInOpen: true,
        event: { select: { slug: true, published: true, registrationOpen: true } },
        participants: {
          where: { player: { userId } },
          select: {
            id: true,
            entryName: true,
            checkedInAt: true,
            createdAt: true,
            placement: { select: { number: true } },
          },
        },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    eventId === null
      ? null
      : db.event.findFirst({
          where: { id: eventId, deletedAt: null },
          select: { maxTournamentsPerPlayer: true },
        }),
  ]);
  // The same count the server enforces the maximum with, so the rows and the refusal agree.
  const max = event?.maxTournamentsPerPlayer ?? null;
  const limit =
    max !== null && eventId !== null
      ? { max, used: player ? await countEntriesInEvent(db, eventId, player.id) : 0 }
      : null;
  const atLimit = limit !== null && limit.used >= limit.max;
  const playerName = player?.name ?? user?.name ?? "";

  const rows: EntryRowData[] = tournaments
    .filter((t) => t.published || t.participants.length > 0)
    .map((t) => {
      const entry = t.participants[0];
      return {
        tournamentId: t.id,
        name: t.name,
        slug: t.slug,
        eventSlug: t.event?.slug ?? null,
        status: t.status,
        registrationOpen: takesRegistrations(t, t.event),
        checkInOpen: t.checkInEnabled && t.checkInOpen,
        unavailableReason: atLimit && !entry ? limitReachedMessage(limit.max) : null,
        entry: entry
          ? {
              participantId: entry.id,
              entryName: entry.entryName,
              checkedIn: entry.checkedInAt !== null,
              placement: entry.placement?.number ?? null,
            }
          : null,
      };
    });

  // Their latest Entry Name in the Event, or their Player's name (always, for a standalone Tournament).
  let defaultEntryName = playerName;
  if (eventId !== null && player) {
    const latest = await db.participant.findFirst({
      where: { playerId: player.id, tournament: { eventId, deletedAt: null } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { entryName: true },
    });
    if (latest) defaultEntryName = latest.entryName;
  }
  return { playerName, defaultEntryName, limit, rows };
}
