import type { Tournament } from "@tournamentarc/db";
import {
  moveTournamentIntoEventInput,
  moveTournamentOutOfEventInput,
  type MoveTournamentIntoEventInput,
  type MoveTournamentOutOfEventInput,
} from "@tournamentarc/shared";
import { eventRoleOf, lockEvent } from "./event-operation";
import { syncRegistrationsOfTournament } from "./event-registrations";
import { RuleViolationError, SlugTakenError } from "./errors";
import { lockTournament, parseInput, type Db, type Tx } from "./operation";
import { isReservedTournamentSlug, slugScope, suggestTournamentSlug } from "./slugs";

// Moving Tournaments in and out of an Event (docs/specs/events.md §2.5). Creating one in an Event is
// `createTournament` with an `eventId`, and deleting one is `deleteTournament`: the Event Admins count
// as its Admins (effective-role.ts).
//
// Both moves only work on an Unpublished Tournament, so no shared link ever changes. They lock the
// Tournament first and then the Event, the order every operation that touches both uses.

/**
 * Moves a standalone, Unpublished Tournament into an Event. The acting User has to be an Event Admin
 * of the Event and an Admin of the Tournament (EventForbiddenError, ForbiddenError otherwise). The
 * Tournament keeps its own Admins and Organizers.
 *
 * It keeps its slug in the Event, unless that's taken there or reserved: then it's refused with
 * SlugTakenError (with a suggestion), and the move is asked again with a new `slug`. A Tournament
 * that's already in an Event is refused with RuleViolationError TOURNAMENT_NOT_STANDALONE, and a
 * Published one with TOURNAMENT_PUBLISHED.
 */
export async function moveTournamentIntoEvent(
  db: Db,
  actingUserId: string,
  input: MoveTournamentIntoEventInput,
): Promise<Tournament> {
  const { tournamentId, eventId, slug } = parseInput(moveTournamentIntoEventInput, input);

  return db.$transaction(async (tx) => {
    // A standalone Tournament has only its own Admins, so this is "an Admin of that Tournament".
    await lockTournament(tx, tournamentId, actingUserId, "ADMIN");
    await lockEvent(tx, eventId, actingUserId, "EVENT_ADMIN");
    const current = await tx.tournament.findUniqueOrThrow({ where: { id: tournamentId } });
    if (current.eventId !== null) {
      throw new RuleViolationError(
        "TOURNAMENT_NOT_STANDALONE",
        "Only a standalone Tournament can be moved into an Event. Move it out of its Event first",
      );
    }
    requireUnpublished(current, "moved");

    const wanted = slug ?? current.slug;
    await requireSlugFreeIn(tx, wanted, eventId, tournamentId);
    const moved = await tx.tournament.update({
      where: { id: tournamentId },
      data: { eventId, slug: wanted },
    });
    // Each Participant's Player gets a Registration, or this Tournament added to theirs (spec §5.3).
    await syncRegistrationsOfTournament(tx, eventId, tournamentId);
    return moved;
  });
}

/**
 * Moves an Unpublished Tournament out of its Event, to be standalone. The acting User has to be an
 * Event Admin of that Event. A Tournament without an Admin of its own needs one afterwards: it's
 * `adminUserId`, an Event Admin of the Event, or else the acting User. (A Tournament that has Admins
 * keeps them, and `adminUserId` is ignored.) An Event Admin who's an Organizer of it is made its Admin.
 *
 * It keeps its slug, unless that's taken among standalone Tournaments: then it's refused with
 * SlugTakenError, and the move is asked again with a new `slug`. A Tournament that isn't in an Event
 * is refused with RuleViolationError TOURNAMENT_NOT_IN_EVENT, a Published one with TOURNAMENT_PUBLISHED,
 * and an `adminUserId` who isn't an Event Admin of the Event with NOT_AN_EVENT_ADMIN.
 */
export async function moveTournamentOutOfEvent(
  db: Db,
  actingUserId: string,
  input: MoveTournamentOutOfEventInput,
): Promise<Tournament> {
  const { tournamentId, slug, adminUserId } = parseInput(moveTournamentOutOfEventInput, input);

  return db.$transaction(async (tx) => {
    // An Event Admin counts as an Admin of the Tournament, which is how they get past this lock.
    await lockTournament(tx, tournamentId, actingUserId, "ADMIN");
    const current = await tx.tournament.findUniqueOrThrow({ where: { id: tournamentId } });
    if (current.eventId === null) {
      throw new RuleViolationError(
        "TOURNAMENT_NOT_IN_EVENT",
        "Only a Tournament in an Event can be moved out of it",
      );
    }
    await lockEvent(tx, current.eventId, actingUserId, "EVENT_ADMIN");
    requireUnpublished(current, "moved");

    const wanted = slug ?? current.slug;
    await requireSlugFreeIn(tx, wanted, null, tournamentId);

    const admins = await tx.tournamentRole.count({ where: { tournamentId, role: "ADMIN" } });
    if (admins === 0) {
      const staysOn = adminUserId ?? actingUserId;
      if ((await eventRoleOf(tx, current.eventId, staysOn)) !== "EVENT_ADMIN") {
        throw new RuleViolationError(
          "NOT_AN_EVENT_ADMIN",
          "The Admin who stays on has to be an Event Admin of the Event",
        );
      }
      await tx.tournamentRole.upsert({
        where: { tournamentId_userId: { tournamentId, userId: staysOn } },
        create: { tournamentId, userId: staysOn, role: "ADMIN" },
        update: { role: "ADMIN" },
      });
    }
    const moved = await tx.tournament.update({
      where: { id: tournamentId },
      data: { eventId: null, slug: wanted },
    });
    // It leaves every Registration of the Event, and its Participants stay as they are (spec §5.3).
    await syncRegistrationsOfTournament(tx, current.eventId, tournamentId);
    return moved;
  });
}

function requireUnpublished(tournament: Pick<Tournament, "published">, verb: string): void {
  if (tournament.published) {
    throw new RuleViolationError(
      "TOURNAMENT_PUBLISHED",
      `Only an Unpublished Tournament can be ${verb}. Unpublish it first, so shared links don't break`,
    );
  }
}

/** The slug has to be free in the Event (or among standalone Tournaments), and not one an Event reserves. */
async function requireSlugFreeIn(
  tx: Tx,
  slug: string,
  eventId: string | null,
  tournamentId: string,
): Promise<void> {
  const holder = await tx.tournament.findFirst({
    where: { ...slugScope(eventId), slug, id: { not: tournamentId } },
    select: { id: true },
  });
  const reserved = isReservedTournamentSlug(eventId, slug);
  if (holder || reserved) {
    throw new SlugTakenError(
      slug,
      await suggestTournamentSlug(tx, slug, tournamentId, eventId),
      "Tournament",
      reserved,
    );
  }
}
