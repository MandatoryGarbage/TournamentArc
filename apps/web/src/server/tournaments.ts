import { bracketSize, type StageCheck } from "@tournamentarc/bracket-engine";
import { Prisma, type Tournament } from "@tournamentarc/db";
import {
  bracketFormatOf,
  createTournamentInput,
  hasRoundRobin,
  keepsStages,
  presetOfChain,
  deleteTournamentInput,
  editTournamentSettingsInput,
  publishTournamentInput,
  unpublishTournamentInput,
  withoutBlankNames,
  type CreateTournamentInput,
  type TournamentFormat,
  type DeleteTournamentInput,
  type EditTournamentSettingsInput,
  type PublishTournamentInput,
  type UnpublishTournamentInput,
} from "@tournamentarc/shared";
import { requireUnderCreationLimit } from "./creation-limit";
import { NotFoundError, RuleViolationError, SlugTakenError } from "./errors";
import { lockEvent } from "./event-operation";
import { syncRegistrationsOfTournament } from "./event-registrations";
import { livePublisher, publishAfterCommit, type LiveUpdatePublisher } from "./live-updates";
import { lockTournament, parseInput, requireDraft, type Db, type Tx } from "./operation";
import { isReservedTournamentSlug, slugScope, suggestTournamentSlug } from "./slugs";
import { NO_START, startColumns } from "./schedule";
import { checkFormatChange, runStageChecks } from "./stage-checks";
import { defaultStages } from "./stages";
import {
  bracketFormat,
  bracketParticipantCount,
  bracketsOf,
  firstBracketStage,
  tournamentFormatChain,
} from "./tournament-format";

/**
 * Any User can create a Tournament. The creator becomes its first Admin. It starts Unpublished, with
 * the slug given, or else one suggested from its name (suggestTournamentSlug). A slug another
 * Tournament has is refused with SlugTakenError.
 *
 * With `eventId` it's created in that Event (docs/specs/events.md §2.5), Event Admin only
 * (EventForbiddenError otherwise). Its slug has to be free within the Event, and it gets no Admin of
 * its own: the Event's Admins count (spec §3.3).
 *
 * It counts toward the creator's daily limit of Tournaments and Events (requireUnderCreationLimit):
 * past it, RuleViolationError CREATION_LIMIT_REACHED. `limit` is for tests.
 */
export async function createTournament(
  db: Db,
  actingUserId: string,
  input: CreateTournamentInput,
  limit?: number,
): Promise<Tournament> {
  const { name, slug, titleId, format, grandFinalsReset, description, schedule, eventId, checkInEnabled } =
    parseInput(createTournamentInput, input);

  // A suggested slug can be taken between suggesting and saving it: then suggest again.
  return retryOnSlugConflict(db, slug, eventId ?? null, async () =>
    db.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: actingUserId }, select: { id: true } });
      if (!user) throw new NotFoundError("User", actingUserId);
      await requireUnderCreationLimit(tx, actingUserId, limit);
      if (eventId) await lockEvent(tx, eventId, actingUserId, "EVENT_ADMIN");
      // In an Event it starts from the Event's default, read now and never again (events spec §2.1).
      const eventDefault = eventId
        ? (
            await tx.event.findUniqueOrThrow({
              where: { id: eventId },
              select: { checkInEnabledDefault: true },
            })
          ).checkInEnabledDefault
        : false;
      const title = await requireTitle(tx, titleId);
      if (slug) await requireFreeSlug(tx, slug, eventId ?? null);
      const start = schedule ? await startColumns(tx, eventId ?? null, schedule) : NO_START;

      return tx.tournament.create({
        data: {
          name,
          slug: slug ?? (await suggestTournamentSlug(tx, name, undefined, eventId ?? null)),
          titleId,
          // Only written, in step with the Stages: nothing reads it (see tournament-format.ts).
          format: bracketFormatOf(format) ?? "SINGLE_ELIMINATION",
          grandFinalsReset,
          description: description || null,
          ...start,
          checkInEnabled: checkInEnabled ?? eventDefault,
          createdById: actingUserId,
          // The default Stage runs the whole Bracket: one Pool, no Cut. A round robin Format starts with
          // its Pools Stage (and, in shape 2, a Bracket Stage after it): round-robin spec §3.1.
          stages: {
            create: defaultStages(format, title.defaultFirstTo).map((stage) => ({
              ...stage,
              pools: { create: { number: 1 } },
            })),
          },
          ...(eventId ? { eventId } : { roles: { create: { userId: actingUserId, role: "ADMIN" } } }),
        },
      });
    }),
  );
}

export interface EditTournamentSettingsResult {
  tournament: Tournament;
  /**
   * The Stage checks (spec §4.1) rerun for the new Format, or `null` if the Format didn't change or
   * there are no Stages yet. Holds warnings for the Admin, and any blocked problems the Stages
   * already had before the change.
   */
  stageCheck: StageCheck | null;
}

/**
 * Admin only, and only while the Tournament is in Draft, except for the description, "Name Rounds from" and
 * custom Round names: they're display only, so they can be changed at any time, and a change to them alone is
 * allowed once the Tournament has started. Out of Draft, a change to them publishes `tournament.updated` after commit, so live pages
 * show the new Round names. The slug can only change while the Tournament
 * is Unpublished, so no shared link breaks, and one another Tournament has is refused with
 * SlugTakenError. A Format change is rejected with
 * StagesBlockedError if it would block the defined Stages, for example a Double Elimination Cut
 * of Top 48 under Single Elimination. A change to or from a round robin Format (or between round
 * robin-only and a round robin Bracket) rebuilds the Stages as that Format's defaults, replacing any
 * the Admin set (round-robin spec §3.1): the settings screen confirms that first when they were edited.
 */
export async function editTournamentSettings(
  db: Db,
  actingUserId: string,
  input: EditTournamentSettingsInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<EditTournamentSettingsResult> {
  const {
    tournamentId,
    roundNames,
    bracketRoundNames: perBracket,
    description,
    schedule,
    ...settings
  } = parseInput(editTournamentSettingsInput, input);
  const displayOnly = (key: string) => key === "nameRoundsFrom";
  const draftOnly =
    schedule !== undefined || Object.entries(settings).some(([k, v]) => !displayOnly(k) && v !== undefined);

  const result = await retryOnSlugConflict(db, settings.slug, await eventIdOf(db, tournamentId), async () =>
    db.$transaction(async (tx) => {
      const locked = await lockTournament(tx, tournamentId, actingUserId, "ADMIN");
      if (draftOnly) requireDraft(locked);
      const newTitle = settings.titleId ? await requireTitle(tx, settings.titleId) : null;

      const current = await tx.tournament.findUniqueOrThrow({
        where: { id: tournamentId },
        select: { slug: true, published: true, eventId: true, titleId: true, roundNames: true },
      });
      const currentStages = await tx.stage.findMany({
        where: { tournamentId },
        orderBy: { position: "asc" },
        select: { id: true, format: true, cut: true },
      });
      // The preset the Stages are, or `null` when they match none of the five (a custom sequence).
      const preset = presetOfChain(tournamentFormatChain(currentStages));
      if (settings.slug !== undefined && settings.slug !== current.slug) {
        if (current.published) {
          throw new RuleViolationError(
            "TOURNAMENT_PUBLISHED",
            "The slug can only be changed while the Tournament is Unpublished, so shared links don't break",
          );
        }
        await requireFreeSlug(tx, settings.slug, current.eventId, tournamentId);
      }
      // A Format change keeps the Stages when only the Bracket's Format changes (Single ↔ Double
      // Elimination, with or without a round robin Stage before it), and rebuilds them otherwise: the
      // Stages of a round robin Format are different Stages (round-robin spec §3.1).
      // A custom sequence is no preset, so choosing one always replaces its Stages.
      const changing = settings.format !== undefined && settings.format !== preset;
      const rebuilding =
        changing &&
        (preset === null ||
          ((hasRoundRobin(settings.format!) || hasRoundRobin(preset)) &&
            !keepsStages(preset, settings.format!)));
      const bracket = settings.format ? bracketFormatOf(settings.format) : bracketFormat(currentStages);
      let stageCheck: StageCheck | null = null;
      if (changing && !rebuilding) {
        stageCheck = await checkFormatChange(tx, tournamentId, bracket!);
      }

      const { format: _format, ...otherSettings } = settings;
      const data: Prisma.TournamentUpdateInput = { ...otherSettings };
      if (settings.format) data.format = bracketFormatOf(settings.format) ?? "SINGLE_ELIMINATION";
      if (description !== undefined) data.description = description || null;
      if (schedule !== undefined) {
        Object.assign(data, schedule === null ? NO_START : await startColumns(tx, current.eventId, schedule));
      }
      // The custom Round names are the Bracket's, kept on its first Stage (spec §9). `Tournament.roundNames`
      // is only written, in step with them, for the release before this one.
      let bracketRoundNames: Prisma.InputJsonValue | typeof Prisma.DbNull | undefined;
      if (roundNames !== undefined && bracket === null) {
        // A round robin-only Tournament has no Bracket to name the Rounds of.
        data.roundNames = Prisma.DbNull;
      } else if (roundNames !== undefined) {
        // Tied to the Format and Bracket size they were written for: see activeRoundNames.
        const names = withoutBlankNames(roundNames);
        const participants = await tx.participant.count({ where: { tournamentId } });
        data.roundNames = bracketRoundNames =
          Object.keys(names).length === 0
            ? Prisma.DbNull
            : {
                format: bracket === "SINGLE_ELIMINATION" ? "singleElimination" : "doubleElimination",
                // With Pools before it, the Bracket holds the Qualifiers: the Cut.
                size: bracketSize(Math.max(2, bracketParticipantCount(currentStages, participants))),
                names,
              };
      }
      const tournament = await tx.tournament.update({ where: { id: tournamentId }, data });
      const bracketStage = firstBracketStage(currentStages);
      // Other Brackets' names: each Bracket keeps its own on its first Stage, tied to its Format and size.
      if (perBracket !== undefined && !rebuilding) {
        const participants = await tx.participant.count({ where: { tournamentId } });
        const brackets = bracketsOf(currentStages, participants);
        for (const { bracketId, names: raw } of perBracket) {
          const found = brackets.find((b) => b.first.id === bracketId);
          if (!found) throw new NotFoundError("Stage", bracketId);
          const names = withoutBlankNames(raw);
          const stored =
            Object.keys(names).length === 0
              ? Prisma.DbNull
              : {
                  format: found.format === "SINGLE_ELIMINATION" ? "singleElimination" : "doubleElimination",
                  size: bracketSize(Math.max(2, found.entering)),
                  names,
                };
          await tx.stage.update({ where: { id: bracketId }, data: { roundNames: stored } });
          // The first Bracket's names are also kept on the Tournament, for the release before this one.
          if (bracketId === bracketStage?.id)
            await tx.tournament.update({ where: { id: tournamentId }, data: { roundNames: stored } });
        }
      }
      if (bracketRoundNames !== undefined && bracketStage && !rebuilding) {
        await tx.stage.update({ where: { id: bracketStage.id }, data: { roundNames: bracketRoundNames } });
      }
      // The Format lives on the Stages: `Tournament.format` is only kept in step with them (written above).
      if (rebuilding) {
        const defaultFirstTo = (newTitle ?? (await requireTitle(tx, current.titleId))).defaultFirstTo;
        await tx.stage.deleteMany({ where: { tournamentId } });
        for (const stage of defaultStages(settings.format!, defaultFirstTo)) {
          await tx.stage.create({ data: { ...stage, tournamentId, pools: { create: { number: 1 } } } });
        }
        // The names stay with the Bracket (and are ignored if its Format or size changed): carry them to its new Stage.
        const kept =
          bracketRoundNames ??
          (current.roundNames === null ? undefined : (current.roundNames as Prisma.InputJsonValue));
        const first = firstBracketStage(
          await tx.stage.findMany({ where: { tournamentId }, orderBy: { position: "asc" } }),
        );
        if (first && kept !== undefined) {
          await tx.stage.update({ where: { id: first.id }, data: { roundNames: kept } });
        }
        stageCheck = await runStageChecks(tx, tournamentId);
      } else if (settings.format && bracket) {
        await tx.stage.updateMany({
          where: { tournamentId, format: { not: "ROUND_ROBIN" } },
          data: { format: bracket },
        });
      }
      if (newTitle && newTitle.id !== current.titleId) {
        await followTitleDefaultFirstTo(tx, tournamentId, current.titleId, newTitle);
      }
      return { tournament, stageCheck };
    }),
  );
  const { tournament } = result;
  if (
    (settings.nameRoundsFrom !== undefined || roundNames !== undefined || perBracket !== undefined) &&
    tournament.status !== "DRAFT"
  ) {
    await publishAfterCommit(publisher, [
      { type: "tournament.updated", tournamentId, nameRoundsFrom: tournament.nameRoundsFrom },
    ]);
  }
  return result;
}

/**
 * Admin only (ui-core spec §5.3). Makes the Tournament visible to everyone. Publishing a Tournament
 * that's already Published changes nothing. Allowed from any state, and it's how an Unpublished
 * Tournament in progress gets its results going again. A Tournament in an Unpublished Event can't be
 * Published on its own (RuleViolationError EVENT_NOT_PUBLISHED): Publishing the Event publishes it.
 */
export async function publishTournament(
  db: Db,
  actingUserId: string,
  input: PublishTournamentInput,
): Promise<Tournament> {
  const { tournamentId } = parseInput(publishTournamentInput, input);

  return db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ADMIN");
    // A Tournament in an Unpublished Event is Published with its Event, by an Event Admin
    // (docs/specs/events.md §2.3). The Tournament's lock is enough: publishing or unpublishing the
    // Event locks every one of its Tournaments first (lockEventWithTournaments).
    const { event } = await tx.tournament.findUniqueOrThrow({
      where: { id: tournamentId },
      select: { event: { select: { published: true } } },
    });
    if (event && !event.published) {
      throw new RuleViolationError(
        "EVENT_NOT_PUBLISHED",
        "This Tournament's Event is Unpublished. Publishing the Event publishes its Tournaments with it",
      );
    }
    return tx.tournament.update({ where: { id: tournamentId }, data: { published: true } });
  });
}

/**
 * Admin only, from any state: Draft, Started or Completed (ui-core spec §5.3). Hides it from everyone
 * but its staff again (public pages, the homepage, its Event's page) and closes registration. Nothing
 * else changes: Publishing it again restores it with all its data intact. Unpublishing one that's
 * already Unpublished changes nothing.
 *
 * Unpublishing only hides: a Started Tournament that's Unpublished keeps taking results, seating and
 * everything else staff do. Unpublishing a Tournament doesn't touch its Event.
 */
export async function unpublishTournament(
  db: Db,
  actingUserId: string,
  input: UnpublishTournamentInput,
): Promise<Tournament> {
  const { tournamentId } = parseInput(unpublishTournamentInput, input);

  return db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ADMIN");
    // Unpublishing closes registration (registration spec §3.1).
    return tx.tournament.update({
      where: { id: tournamentId },
      data: { published: false, registrationOpen: false },
    });
  });
}

/**
 * Admin only, from any state: Published or not, Draft, Started or Completed (ui-core spec §5.2), with
 * no need to Unpublish first. A soft delete: sets `deletedAt`, and from then on every read and
 * operation treats the Tournament as not existing, even for its staff. Its Matches, results and
 * Participants stay in the database but can't be reached from the app. Its slug stays reserved
 * (requireFreeSlug still sees it), so restoring it by hand never collides; the app can't undo it.
 * One that's already deleted is ForbiddenError, like a Tournament that doesn't exist.
 */
export async function deleteTournament(
  db: Db,
  actingUserId: string,
  input: DeleteTournamentInput,
): Promise<void> {
  const { tournamentId } = parseInput(deleteTournamentInput, input);

  await db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ADMIN");
    const { eventId } = await tx.tournament.findUniqueOrThrow({
      where: { id: tournamentId },
      select: { eventId: true },
    });
    await tx.tournament.update({ where: { id: tournamentId }, data: { deletedAt: new Date() } });
    // It leaves every Registration of its Event, which is removed if left empty (events spec §5.3).
    if (eventId !== null) await syncRegistrationsOfTournament(tx, eventId, tournamentId);
  });
}

async function eventIdOf(db: Db, tournamentId: string): Promise<string | null> {
  const tournament = await db.tournament.findUnique({
    where: { id: tournamentId },
    select: { eventId: true },
  });
  return tournament?.eventId ?? null;
}

/**
 * Refuses a slug that's taken within the Event `eventId`, or among standalone Tournaments when it's
 * `null`, or that a route of the Event uses (`manage`). Deleted Tournaments keep their slugs.
 */
export async function requireFreeSlug(
  tx: Tx,
  slug: string,
  eventId: string | null,
  exceptTournamentId?: string,
): Promise<void> {
  const holder = await tx.tournament.findFirst({
    where: { ...slugScope(eventId), slug },
    select: { id: true },
  });
  const reserved = isReservedTournamentSlug(eventId, slug);
  if (reserved || (holder && holder.id !== exceptTournamentId)) {
    const suggestion = await suggestTournamentSlug(tx, slug, exceptTournamentId, eventId);
    throw new SlugTakenError(slug, suggestion, "Tournament", reserved);
  }
}

/**
 * Two Tournaments saving the same free slug at once can both get past requireFreeSlug, and the
 * unique index then refuses the second. A slug the Admin asked for is refused with SlugTakenError,
 * the same as if it had been taken first. A suggested one is suggested again.
 */
async function retryOnSlugConflict<T>(
  db: Db,
  requested: string | undefined,
  eventId: string | null,
  operation: () => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (!isSlugConflict(error) || attempt === 3) throw error;
      if (requested !== undefined) {
        throw new SlugTakenError(requested, await suggestTournamentSlug(db, requested, undefined, eventId));
      }
    }
  }
}

/** The unique indexes on a Tournament's slug, named as the migration creates them. */
function isSlugConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002" &&
    (error.message.includes("Tournament_slug_key") || error.message.includes("Tournament_eventId_slug_key"))
  );
}

async function requireTitle(tx: Tx, titleId: string): Promise<{ id: string; defaultFirstTo: number }> {
  const title = await tx.title.findUnique({
    where: { id: titleId },
    select: { id: true, defaultFirstTo: true },
  });
  if (!title) throw new NotFoundError("Title", titleId);
  return title;
}

/**
 * Changing the Title in Draft moves the default Stage's First To to the new Title's default, but only
 * while the Admin hasn't set it by hand. A Stage counts as untouched when it's the only Stage and its
 * First To still equals the old Title's default. Only Draft reaches here (the Title is a Draft-only
 * setting), so a started Tournament is never changed.
 */
async function followTitleDefaultFirstTo(
  tx: Tx,
  tournamentId: string,
  oldTitleId: string,
  newTitle: { defaultFirstTo: number },
): Promise<void> {
  const old = await tx.title.findUniqueOrThrow({
    where: { id: oldTitleId },
    select: { defaultFirstTo: true },
  });
  const stages = await tx.stage.findMany({
    where: { tournamentId },
    select: { id: true, defaultFirstTo: true, status: true },
  });
  const [only] = stages;
  if (stages.length !== 1 || only!.status !== "DRAFT" || only!.defaultFirstTo !== old.defaultFirstTo) return;
  await tx.stage.update({ where: { id: only!.id }, data: { defaultFirstTo: newTitle.defaultFirstTo } });
}
