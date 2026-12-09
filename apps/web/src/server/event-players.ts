import type { Prisma } from "@tournamentarc/db";
import { eventPlayersSectionInput, type EventPlayersSectionInput } from "@tournamentarc/shared";
import { eventRoleOf, requireEventRole } from "./event-operation";
import { parseInput, type Db } from "./operation";

// The Players of an Event (docs/specs/events.md §5, §6.2 item 3, §6.3, §7): one row per Registration,
// with the Tournaments that Player entered and their Placement in each once it's known. Used by the
// Event page (Published Tournaments only) and the Event dashboard (all of them, for staff).

/** One Tournament a Player entered, as their row lists it. */
export interface EventPlayerEntry {
  tournamentId: string;
  tournamentName: string;
  /** Its URL is `/e/{event}/{slug}`. */
  slug: string;
  published: boolean;
  /** The name the Player entered it under, which may differ from the Player's name. */
  entryName: string;
  /** Their Placement, or `null` until the Tournament is Completed (and if they never played a Match). */
  placement: number | null;
}

/**
 * One Registration: a Player and the Tournaments of the Event they entered, in the Tournaments' order.
 *
 * Only Entry Names are shown, never the Player's own name: a self-registered Player is named after the
 * User's Discord display name, which they may not want shown next to a tag they entered under.
 */
export interface EventPlayer {
  playerId: string;
  /** What the row is labelled with: the Entry Name of the Player's first entry listed. */
  label: string;
  /** Whether the Player is linked to a User (an Admin-typed Player isn't). Only for staff. */
  hasAccount?: boolean;
  entries: EventPlayerEntry[];
}

/**
 * The Event's Registrations as rows, by label (see EventPlayer). Only the Event's non-deleted
 * Tournaments matching `tournaments` count (the page passes just the Published ones), and a
 * Registration with none of them left is left out. Placements are only given for Completed Tournaments.
 * `staff` adds `hasAccount`. Takes no lock, and no permission check: callers decide who may see which
 * Tournaments.
 */
export async function eventPlayers(
  db: Db,
  eventId: string,
  tournaments: Prisma.TournamentWhereInput = {},
  { staff = false }: { staff?: boolean } = {},
): Promise<EventPlayer[]> {
  const registrations = await db.registration.findMany({
    where: { eventId },
    select: {
      player: {
        select: {
          id: true,
          userId: true,
          participants: {
            where: { tournament: { AND: [{ eventId, deletedAt: null }, tournaments] } },
            select: {
              entryName: true,
              placement: { select: { number: true } },
              tournament: {
                select: { id: true, name: true, slug: true, published: true, status: true, createdAt: true },
              },
            },
          },
        },
      },
    },
  });

  return registrations
    .flatMap(({ player }): EventPlayer[] => {
      const entries = player.participants
        .toSorted(
          (a, b) =>
            a.tournament.createdAt.getTime() - b.tournament.createdAt.getTime() ||
            a.tournament.id.localeCompare(b.tournament.id),
        )
        .map(({ tournament: t, entryName, placement }): EventPlayerEntry => ({
          tournamentId: t.id,
          tournamentName: t.name,
          slug: t.slug,
          published: t.published,
          entryName,
          placement: t.status === "COMPLETED" ? (placement?.number ?? null) : null,
        }));
      const [first] = entries;
      if (!first) return [];
      return [
        {
          playerId: player.id,
          label: first.entryName,
          ...(staff && { hasAccount: player.userId !== null }),
          entries,
        },
      ];
    })
    .sort((a, b) => a.label.localeCompare(b.label) || a.playerId.localeCompare(b.playerId));
}

/**
 * Event Admins and Event Organizers (EventForbiddenError otherwise), read-only: the dashboard's Players
 * section. Every Tournament of the Event counts, Published or not.
 */
export async function eventPlayersSection(
  db: Db,
  actingUserId: string,
  input: EventPlayersSectionInput,
): Promise<{ eventId: string; players: EventPlayer[] }> {
  const { eventId } = parseInput(eventPlayersSectionInput, input);
  requireEventRole(await eventRoleOf(db, eventId, actingUserId), "EVENT_ORGANIZER");
  return { eventId, players: await eventPlayers(db, eventId, {}, { staff: true }) };
}
