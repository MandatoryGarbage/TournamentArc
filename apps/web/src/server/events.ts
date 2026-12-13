import { Prisma, type Event } from "@tournamentarc/db";
import {
  createEventInput,
  dateOnly,
  deleteEventInput,
  editEventInput,
  formatDateOnly,
  publishEventInput,
  unpublishEventInput,
  type CreateEventInput,
  type DeleteEventInput,
  type EditEventInput,
  type PublishEventInput,
  type UnpublishEventInput,
} from "@tournamentarc/shared";
import { requireUnderCreationLimit } from "./creation-limit";
import { lockEvent, lockEventWithTournaments } from "./event-operation";
import { suggestEventSlug } from "./event-slugs";
import { InvalidInputError, NotFoundError, RuleViolationError, SlugTakenError } from "./errors";
import { parseInput, type Db, type Tx } from "./operation";
import { requireScheduledTournamentsWithin } from "./schedule";

// The Event operations (docs/specs/events.md §2.5). Who may do what, and the rules, are on each one.

/**
 * Any User can create an Event. The creator becomes its first Event Admin, stored as an EventRole.
 * It starts Unpublished, with the slug given, or else one suggested from its name
 * (suggestEventSlug). A slug another Event has is refused with SlugTakenError.
 *
 * It counts toward the creator's daily limit of Tournaments and Events (requireUnderCreationLimit):
 * past it, RuleViolationError CREATION_LIMIT_REACHED. `limit` is for tests.
 */
export async function createEvent(
  db: Db,
  actingUserId: string,
  input: CreateEventInput,
  limit?: number,
): Promise<Event> {
  const { name, slug, startDate, endDate, location, timeZone, description, checkInEnabledDefault } =
    parseInput(createEventInput, input);

  // A suggested slug can be taken between suggesting and saving it: then suggest again.
  return retryOnSlugConflict(db, slug, async () =>
    db.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: actingUserId }, select: { id: true } });
      if (!user) throw new NotFoundError("User", actingUserId);
      await requireUnderCreationLimit(tx, actingUserId, limit);
      if (slug) await requireFreeSlug(tx, slug);

      return tx.event.create({
        data: {
          name,
          slug: slug ?? (await suggestEventSlug(tx, name)),
          startDate: dateOnly(startDate),
          endDate: endDate ? dateOnly(endDate) : null,
          location,
          timeZone: timeZone ?? null,
          description: description || null,
          checkInEnabledDefault: checkInEnabledDefault ?? false,
          createdById: actingUserId,
          roles: { create: { userId: actingUserId, role: "EVENT_ADMIN" } },
        },
      });
    }),
  );
}

/**
 * Event Admin only, at any time (spec §2.5), except the slug. The main and accent colors (Branding,
 * spec §2.2) are edited here too, and `null` clears one. The slug: it can only change while the Event is
 * Unpublished, so no shared link breaks (RuleViolationError EVENT_PUBLISHED otherwise), and one
 * another Event has is refused with SlugTakenError. The end date can't end up before the start date
 * (InvalidInputError), whichever of the two changed. Changing the dates or the time zone is refused when a
 * scheduled Tournament in the Event would then start outside its dates, naming them (RuleViolationError
 * OUTSIDE_EVENT_DATES): Tournaments start within the Event's dates, in the Event's time zone (spec §2.6).
 */
export async function editEvent(db: Db, actingUserId: string, input: EditEventInput): Promise<Event> {
  const { eventId, startDate, endDate, description, ...rest } = parseInput(editEventInput, input);

  return retryOnSlugConflict(db, rest.slug, async () =>
    db.$transaction(async (tx) => {
      const locked = await lockEvent(tx, eventId, actingUserId, "EVENT_ADMIN");
      const current = await tx.event.findUniqueOrThrow({ where: { id: eventId } });

      if (rest.slug !== undefined && rest.slug !== current.slug) {
        if (locked.published) {
          throw new RuleViolationError(
            "EVENT_PUBLISHED",
            "The slug can only be changed while the Event is Unpublished, so shared links don't break",
          );
        }
        await requireFreeSlug(tx, rest.slug, eventId);
      }

      const start = startDate ?? formatDateOnly(current.startDate);
      const end = endDate === undefined ? current.endDate && formatDateOnly(current.endDate) : endDate;
      if (end && end < start) {
        throw new InvalidInputError([
          { path: ["endDate"], message: "The end date can't be before the start date" },
        ]);
      }

      await requireScheduledTournamentsWithin(tx, eventId, {
        timeZone: rest.timeZone ?? current.timeZone,
        startDate: startDate === undefined ? current.startDate : dateOnly(startDate),
        endDate: endDate === undefined ? current.endDate : endDate === null ? null : dateOnly(endDate),
      });

      return tx.event.update({
        where: { id: eventId },
        data: {
          ...rest,
          ...(startDate !== undefined && { startDate: dateOnly(startDate) }),
          ...(endDate !== undefined && { endDate: endDate === null ? null : dateOnly(endDate) }),
          ...(description !== undefined && { description: description || null }),
        },
      });
    }),
  );
}

/**
 * Event Admin only (spec §2.3). Announces the Event: from then on anyone can see it. In the same
 * transaction it Publishes every Tournament in the Event that still exists (deleted and taken-down
 * ones aren't touched; one that's already Published stays as it is). The Event Admin is the actor for
 * all of them, with no need for a role in each Tournament. Publishing an Event that's already
 * Published changes nothing: Tournaments created in a Published Event later stay
 * Unpublished until their own Admin Publishes them.
 */
export async function publishEvent(db: Db, actingUserId: string, input: PublishEventInput): Promise<Event> {
  const { eventId } = parseInput(publishEventInput, input);

  return db.$transaction(async (tx) => {
    const { published } = await lockEventWithTournaments(tx, eventId, actingUserId, "EVENT_ADMIN");
    if (!published) {
      await tx.tournament.updateMany({ where: { eventId, deletedAt: null }, data: { published: true } });
    }
    return tx.event.update({ where: { id: eventId }, data: { published: true } });
  });
}

/**
 * Event Admin only, from any state of its Tournaments (spec §2.3). Hides the Event from everyone but
 * its staff again, and closes its registration. It cascades: in the same transaction every
 * Tournament in the Event that still exists is Unpublished too, in progress or Completed ones
 * included, and its registration closed (as unpublishTournament does). A Started Tournament's results
 * are then paused until it's Published again (requireResultsOpen). Publishing the Event again restores
 * everything intact. Unpublishing an Event that's already Unpublished changes nothing.
 */
export async function unpublishEvent(
  db: Db,
  actingUserId: string,
  input: UnpublishEventInput,
): Promise<Event> {
  const { eventId } = parseInput(unpublishEventInput, input);

  return db.$transaction(async (tx) => {
    await lockEventWithTournaments(tx, eventId, actingUserId, "EVENT_ADMIN");
    await tx.tournament.updateMany({
      where: { eventId, deletedAt: null },
      data: { published: false, registrationOpen: false },
    });
    return tx.event.update({ where: { id: eventId }, data: { published: false, registrationOpen: false } });
  });
}

/**
 * Event Admin only, from any state: Published or not, with or without Tournaments, whatever their
 * status (spec §2.5). A soft delete, like a Tournament's: sets `deletedAt`, and from then on every
 * read and operation treats the Event as not existing, its staff included. It cascades: in the same
 * transaction every Tournament in it that still exists is soft deleted too (one an Admin already
 * deleted, or a site admin took down, keeps its own `deletedAt`). The Event's and the Tournaments'
 * slugs stay reserved; the app can't undo it. One that's already deleted is EventForbiddenError, like
 * an Event that doesn't exist.
 */
export async function deleteEvent(db: Db, actingUserId: string, input: DeleteEventInput): Promise<void> {
  const { eventId } = parseInput(deleteEventInput, input);

  await db.$transaction(async (tx) => {
    await lockEventWithTournaments(tx, eventId, actingUserId, "EVENT_ADMIN");
    const deletedAt = new Date();
    await tx.tournament.updateMany({ where: { eventId, deletedAt: null }, data: { deletedAt } });
    await tx.event.update({ where: { id: eventId }, data: { deletedAt } });
  });
}

async function requireFreeSlug(tx: Tx, slug: string, exceptEventId?: string): Promise<void> {
  const holder = await tx.event.findUnique({ where: { slug }, select: { id: true } });
  if (holder && holder.id !== exceptEventId) {
    throw new SlugTakenError(slug, await suggestEventSlug(tx, slug), "Event");
  }
}

/**
 * Two Events saving the same free slug at once can both get past requireFreeSlug, and the unique
 * index then refuses the second. A slug the Event Admin asked for is refused with SlugTakenError,
 * the same as if it had been taken first. A suggested one is suggested again.
 */
async function retryOnSlugConflict<T>(
  db: Db,
  requested: string | undefined,
  operation: () => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (!isSlugConflict(error) || attempt === 3) throw error;
      if (requested !== undefined) {
        throw new SlugTakenError(requested, await suggestEventSlug(db, requested), "Event");
      }
    }
  }
}

function isSlugConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002" &&
    // The unique index on the slug, named as the migration creates it.
    error.message.includes("Event_slug_key")
  );
}
