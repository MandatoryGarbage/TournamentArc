import type { TournamentStatus } from "@tournamentarc/db";
import type { TournamentFormat } from "@tournamentarc/shared";
import { eventTournamentsSectionInput, type EventTournamentsSectionInput } from "@tournamentarc/shared";
import { eventRoleOf, requireEventRole } from "./event-operation";
import { tournamentFormat } from "./tournament-format";
import { parseInput, type Db } from "./operation";

// The Tournaments section of the Event dashboard (docs/specs/events.md §6.3): what's in the Event.

/** One of the Event's Tournaments, as the dashboard lists it. */
export interface EventTournamentRow {
  tournamentId: string;
  name: string;
  /** Its URL is `/e/{event}/{slug}`, and its staff area `/e/{event}/{slug}/manage`. */
  slug: string;
  title: string;
  format: TournamentFormat;
  status: TournamentStatus;
  published: boolean;
  participantCount: number;
}

export interface EventTournamentsSection {
  eventId: string;
  /** Every Tournament in the Event, Published or not, oldest first. */
  tournaments: EventTournamentRow[];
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

  const tournaments = await db.tournament.findMany({
    where: { eventId, deletedAt: null },
    select: {
      id: true,
      name: true,
      slug: true,
      stages: { select: { format: true }, orderBy: { position: "asc" } },
      status: true,
      published: true,
      title: { select: { name: true } },
      _count: { select: { participants: true } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

  return {
    eventId,
    tournaments: tournaments.map((t) => ({
      tournamentId: t.id,
      name: t.name,
      slug: t.slug,
      title: t.title.name,
      format: tournamentFormat(t.stages),
      status: t.status,
      published: t.published,
      participantCount: t._count.participants,
    })),
  };
}
