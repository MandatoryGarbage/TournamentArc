import type { Format, TournamentStatus } from "@tournamentarc/db";
import { eventTournamentsSectionInput, type EventTournamentsSectionInput } from "@tournamentarc/shared";
import { eventRoleOf, requireEventRole } from "./event-operation";
import { parseInput, type Db } from "./operation";

// The Tournaments section of the Event dashboard (docs/specs/events.md §6.3): what's in the Event,
// what could be moved in, and who could stay on as Admin of one moved out.

/** One of the Event's Tournaments, as the dashboard lists it. */
export interface EventTournamentRow {
  tournamentId: string;
  name: string;
  /** Its URL is `/e/{event}/{slug}`, and its staff area `/e/{event}/{slug}/manage`. */
  slug: string;
  title: string;
  format: Format;
  status: TournamentStatus;
  published: boolean;
  participantCount: number;
  /** Whether it has an Admin of its own. If not, moving it out asks which Event Admin stays on. */
  hasOwnAdmin: boolean;
}

/** A standalone, Unpublished Tournament the acting User administers: one they could move in. */
export interface MovableTournament {
  tournamentId: string;
  name: string;
  slug: string;
}

export interface EventTournamentsSection {
  eventId: string;
  /** Every Tournament in the Event, Published or not, oldest first. */
  tournaments: EventTournamentRow[];
  movableIn: MovableTournament[];
  /** The Event's Admins, each once, for choosing who stays on as Admin of a Tournament moved out. `you` marks the acting User. */
  eventAdmins: { userId: string; name: string; you: boolean }[];
}

/**
 * Event Admin only (EventForbiddenError otherwise), read-only. Takes no lock.
 */
export async function eventTournamentsSection(
  db: Db,
  actingUserId: string,
  input: EventTournamentsSectionInput,
): Promise<EventTournamentsSection> {
  const { eventId } = parseInput(eventTournamentsSectionInput, input);
  requireEventRole(await eventRoleOf(db, eventId, actingUserId), "EVENT_ADMIN");

  const [tournaments, movable, admins] = await Promise.all([
    db.tournament.findMany({
      where: { eventId, deletedAt: null },
      select: {
        id: true,
        name: true,
        slug: true,
        format: true,
        status: true,
        published: true,
        title: { select: { name: true } },
        _count: { select: { participants: true } },
        roles: { where: { role: "ADMIN" }, select: { userId: true }, take: 1 },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    db.tournament.findMany({
      where: {
        eventId: null,
        deletedAt: null,
        published: false,
        roles: { some: { userId: actingUserId, role: "ADMIN" } },
      },
      select: { id: true, name: true, slug: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
    db.eventRole.findMany({
      where: { eventId, role: "EVENT_ADMIN" },
      select: { userId: true, user: { select: { name: true } } },
      orderBy: [{ createdAt: "asc" }, { userId: "asc" }],
    }),
  ]);

  return {
    eventId,
    tournaments: tournaments.map((t) => ({
      tournamentId: t.id,
      name: t.name,
      slug: t.slug,
      title: t.title.name,
      format: t.format,
      status: t.status,
      published: t.published,
      participantCount: t._count.participants,
      hasOwnAdmin: t.roles.length > 0,
    })),
    movableIn: movable.map((t) => ({ tournamentId: t.id, name: t.name, slug: t.slug })),
    eventAdmins: admins.map((a) => ({ userId: a.userId, name: a.user.name, you: a.userId === actingUserId })),
  };
}
