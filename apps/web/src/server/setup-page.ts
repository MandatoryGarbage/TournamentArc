import {
  bracketSize,
  roundKey,
  roundName,
  sequenceLayout,
  type StageProblem,
} from "@tournamentarc/bracket-engine";
import {
  inSequence,
  type EventStaffRole,
  type NameRoundsFrom,
  type Role,
  type TournamentStatus,
} from "@tournamentarc/db";
import {
  activeRoundNames,
  formatDateOnly,
  presetOfChain,
  roundNamingThreshold,
  setupPageInput,
  type StageFormat,
  type TieBreakerChoice,
  type TournamentFormat,
  type RoundNames,
  type Schedule,
  type SetupPageInput,
} from "@tournamentarc/shared";
import { lockTournament, parseInput, type Db } from "./operation";
import { scheduleOf } from "./schedule";
import { checkStored, storedStages, toEngineFormat } from "./stage-checks";
import {
  bracketParticipantCount,
  bracketRoundNames,
  bracketsOf,
  tournamentFormatChain,
  type EliminationFormat,
} from "./tournament-format";

// The setup dashboard's read (ui-core spec §5.2): the Tournament's settings, its Participants, Stages
// and Staff as stored, and the readiness checklist worked out from them.

export interface SetupRound {
  /** `roundKey`, what a custom name is stored under. */
  key: string;
  /** "Winners Bracket", "Losers Bracket" or "Grand Finals". */
  side: string;
  /** The name it has without a custom name, as the Bracket column heading shows it. */
  generated: string;
}

/** A Bracket's Round names as the setup page edits them (stage-sequences spec §9). */
export interface SetupBracket {
  /** Its first Stage's id: what its names are saved under. */
  bracketId: string;
  /** Its first Stage's name, which labels the group. */
  name: string;
  format: EliminationFormat;
  /** Custom Round names in force. */
  roundNames: RoundNames;
  /** Every Round of the Bracket as it is laid out now, for naming by hand. */
  rounds: SetupRound[];
}

export interface SetupStage {
  stageId: string;
  /** From 1, in play order. */
  number: number;
  name: string;
  slug: string;
  /** Round robin or the Bracket's Format (round-robin spec §2.1). */
  format: StageFormat;
  /** A round robin Stage's Cut is worked out: Pools × Qualifiers per Pool. */
  cut: number | null;
  poolCount: number;
  defaultFirstTo: number;
  firstToOverrides: { top: number; firstTo: number }[];
  /** Round robin only, and only when a Bracket follows. */
  qualifiersPerPool: number | null;
  /** Round robin only: the Tie-breakers the Admin chose, in order. Seed is implied last. */
  tieBreakers: TieBreakerChoice[];
}

export interface SetupParticipant {
  participantId: string;
  playerId: string;
  entryName: string;
  seed: number | null;
}

export interface SetupEventStaff {
  userId: string;
  name: string;
  role: EventStaffRole;
}

export interface SetupStaff {
  userId: string;
  name: string;
  role: Role;
}

/** What the always-visible readiness checklist shows. Re-derived from stored state on every read. */
export interface ReadinessChecklist {
  participantCount: number;
  /** How many Participants have a Seed. Seeds are complete when this equals `participantCount`. */
  seededCount: number;
  stageCount: number;
  /** Blocking problems from the Stage checks (core spec §4.1). With no Stages, `noStages`. Disable Start. */
  blocked: StageProblem[];
  /** Warnings from the Stage checks, accepted at Start. */
  warnings: StageProblem[];
  /** At least 2 Participants, the engine's own minimum. */
  hasEnoughParticipants: boolean;
  /** Stages are defined and have no blocking problem. */
  stagesValid: boolean;
  /** Every Participant has a Seed, and there's at least one. */
  seedsComplete: boolean;
  /** Everything blocking is clear: Start Stage 1 may be offered. Warnings don't count. */
  ready: boolean;
}

/**
 * Check-in as the dashboard shows it (registration spec §6). Starting Stage 1 warns when it's `open`, or
 * when `notCheckedInCount` is above 0, and never blocks.
 */
export interface SetupCheckIn {
  enabled: boolean;
  open: boolean;
  checkedInCount: number;
  /** The Participants who haven't checked in. 0 when check-in is off. */
  notCheckedInCount: number;
}

export interface SetupPage {
  tournamentId: string;
  name: string;
  slug: string;
  /** Markdown, or `null` when there is none. */
  description: string | null;
  /** The Event it's in, or `null` for a standalone Tournament. */
  eventSlug: string | null;
  /**
   * The scheduled start, in the zone it's shown in (its Event's, in an Event). `null` when it has none.
   * Editable while in Draft.
   */
  schedule: Schedule | null;
  title: { titleId: string; name: string; defaultFirstTo: number };
  /** The fixed list of Titles, for the Settings picker. */
  titles: { titleId: string; name: string }[];
  /** The Tournament's Format chain (stage-sequences spec §2.1), read from its Stages. */
  formatChain: StageFormat[];
  /** The preset the chain is, or `null` when it's none of the five: Settings shows "Custom: [chain]" (spec §4.2). */
  preset: TournamentFormat | null;
  /** The first Bracket's Format, or `null` for a Tournament with none (round robin only). */
  bracketFormat: EliminationFormat | null;
  grandFinalsReset: boolean;
  nameRoundsFrom: NameRoundsFrom;
  /** Custom Round names in force: cleared once the Format or Bracket size changes. */
  roundNames: RoundNames;
  /** Every Round of the Bracket as it is laid out now, for naming by hand. */
  rounds: SetupRound[];
  /**
   * Every Bracket in order, each with its own Round names. `roundNames` and `rounds` above are the first
   * Bracket's.
   */
  brackets: SetupBracket[];
  status: TournamentStatus;
  published: boolean;
  /** Matches with a result, which Reset Tournament would delete. */
  resultCount: number;
  checkIn: SetupCheckIn;

  /** Registration is open (registration spec §3.1). Only a standalone Tournament has the toggle. */
  registrationOpen: boolean;
  participants: SetupParticipant[];
  stages: SetupStage[];
  staff: SetupStaff[];
  /**
   * The Event the Tournament is in, if any. Its Event staff count as staff here (events spec §3). While
   * it's Unpublished the Tournament can't be Published on its own: it's Published with its Event.
   */
  event: {
    name: string;
    slug: string;
    published: boolean;
    registrationOpen: boolean;
    /** The zone its Tournaments start in, or `null` until an Event Admin sets one. */
    timeZone: string | null;
    /** `YYYY-MM-DD`: its Tournaments have to start within these dates. */
    startDate: string;
    endDate: string | null;
  } | null;
  eventStaff: SetupEventStaff[];
  checklist: ReadinessChecklist;
}

/**
 * Admin only, read-only. Everything the setup dashboard shows, from one transaction so the
 * checklist always matches the sections. Reruns the Stage checks (core spec §4.1) against what's
 * stored, so it reflects the latest saved Participants, Stages, Seeds and Format.
 */
export async function setupPage(db: Db, actingUserId: string, input: SetupPageInput): Promise<SetupPage> {
  const { tournamentId } = parseInput(setupPageInput, input);

  return db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ADMIN");

    const [tournament, titles, participants, stages, roles, stored] = await inSequence(
      () =>
        tx.tournament.findUniqueOrThrow({
          // "join": one query; sibling relations are otherwise loaded at once, which a transaction's one connection can't take.
          relationLoadStrategy: "join",
          where: { id: tournamentId },
          include: {
            title: true,
            event: {
              select: {
                name: true,
                slug: true,
                published: true,
                registrationOpen: true,
                timeZone: true,
                startDate: true,
                endDate: true,
                deletedAt: true,
                roles: {
                  select: { userId: true, role: true, user: { select: { name: true } } },
                  orderBy: [{ createdAt: "asc" }, { userId: "asc" }],
                },
              },
            },
          },
        }),
      () =>
        tx.title.findMany({ select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }] }),
      () =>
        tx.participant.findMany({
          where: { tournamentId },
          select: { id: true, playerId: true, entryName: true, seed: true, checkedInAt: true },
        }),
      () =>
        tx.stage.findMany({
          where: { tournamentId },
          orderBy: { position: "asc" },
          include: { firstToOverrides: { select: { top: true, firstTo: true }, orderBy: { top: "asc" } } },
        }),
      () =>
        tx.tournamentRole.findMany({
          where: { tournamentId },
          select: { userId: true, role: true, user: { select: { name: true } } },
          orderBy: [{ createdAt: "asc" }, { userId: "asc" }],
        }),
      () => storedStages(tx, tournamentId),
    );

    const event = tournament.event && !tournament.event.deletedAt ? tournament.event : null;
    const participantCount = participants.length;
    const engineFormat = stored.format && toEngineFormat(stored.format);
    // With Pools before the Bracket, it holds the Qualifiers: the Cut.
    const size = bracketSize(Math.max(2, bracketParticipantCount(stages, participantCount)));
    const seededCount = participants.filter((p) => p.seed !== null).length;
    const check = stored.definitions.length === 0 ? null : checkStored(stored);
    // The Rounds each Bracket plays (`roundKey`s), when the Stages can be laid out for these Participants.
    const laidOut =
      stored.definitions.length === 0
        ? null
        : sequenceLayout({ seeds: stored.participants.map((p) => p.seed), stages: stored.definitions });
    const playedRounds = (laidOut?.status === "ok" ? laidOut.layout.segments : [])
      .filter((segment) => segment.kind === "bracket")
      .map((segment) => new Set(segment.layout.matches.map((m) => roundKey(m.position))));
    const blocked: StageProblem[] = check
      ? check.blocked
      : [{ code: "noStages", message: "Define at least one Stage" }];
    const stagesValid = check !== null && check.blocked.length === 0;
    const seedsComplete = participantCount > 0 && seededCount === participantCount;
    const hasEnoughParticipants = participantCount >= 2;
    // A round robin Pool names its Rounds "Round 1"…, but a Bracket after it has Rounds to name by hand.
    const bracketNaming = engineFormat;

    const resultCount = await tx.match.count({ where: { tournamentId, status: "COMPLETED" } });

    return {
      tournamentId,
      resultCount,
      name: tournament.name,
      slug: tournament.slug,
      description: tournament.description,
      eventSlug: tournament.event?.slug ?? null,
      schedule: scheduleOf({ ...tournament, event }),
      title: {
        titleId: tournament.title.id,
        name: tournament.title.name,
        defaultFirstTo: tournament.title.defaultFirstTo,
      },
      titles: titles.map((t) => ({ titleId: t.id, name: t.name })),
      formatChain: tournamentFormatChain(stages),
      preset: presetOfChain(tournamentFormatChain(stages)),
      bracketFormat: stored.format,
      grandFinalsReset: tournament.grandFinalsReset,
      nameRoundsFrom: tournament.nameRoundsFrom,
      roundNames: bracketNaming ? activeRoundNames(bracketRoundNames(stages), bracketNaming, size) : {},
      rounds: bracketNaming
        ? setupRounds(bracketNaming, size, tournament.nameRoundsFrom, tournament.grandFinalsReset)
        : [],
      brackets: bracketsOf(stages, participantCount).map((b, i, all): SetupBracket => {
        const played = playedRounds[i];
        const format = b.format === "SINGLE_ELIMINATION" ? "singleElimination" : "doubleElimination";
        const bracketSizeOf = bracketSize(Math.max(2, b.entering));
        const last = i === all.length - 1;
        return {
          bracketId: b.first.id,
          name: b.first.name,
          format: b.format,
          roundNames: activeRoundNames(b.first.roundNames, format, bracketSizeOf),
          // Only the last Bracket plays to Grand Finals (spec §2.1).
          // A Bracket that hands over only plays up to its Cut, so only those Rounds can be named.
          rounds:
            !last && played
              ? setupRounds(format, bracketSizeOf, tournament.nameRoundsFrom, false, false).filter((r) =>
                  played.has(r.key),
                )
              : setupRounds(
                  format,
                  bracketSizeOf,
                  tournament.nameRoundsFrom,
                  last && tournament.grandFinalsReset,
                  last,
                ),
        };
      }),
      status: tournament.status,
      published: tournament.published,
      checkIn: {
        enabled: tournament.checkInEnabled,
        open: tournament.checkInOpen,
        checkedInCount: participants.filter((p) => p.checkedInAt !== null).length,
        notCheckedInCount: tournament.checkInEnabled
          ? participants.filter((p) => p.checkedInAt === null).length
          : 0,
      },

      registrationOpen: tournament.registrationOpen,
      participants: participants
        .map((p) => ({ participantId: p.id, playerId: p.playerId, entryName: p.entryName, seed: p.seed }))
        .sort(
          (a, b) => (a.seed ?? Infinity) - (b.seed ?? Infinity) || a.entryName.localeCompare(b.entryName),
        ),
      stages: stages.map((s, i) => ({
        stageId: s.id,
        number: i + 1,
        name: s.name,
        slug: s.slug,
        format: s.format,
        cut: s.cut,
        poolCount: s.poolCount,
        defaultFirstTo: s.defaultFirstTo,
        firstToOverrides: s.firstToOverrides,
        qualifiersPerPool: s.qualifiersPerPool,
        tieBreakers: s.tieBreakers,
      })),
      staff: roles.map((r) => ({ userId: r.userId, name: r.user.name, role: r.role })),
      event: event && {
        name: event.name,
        slug: event.slug,
        published: event.published,
        registrationOpen: event.registrationOpen,
        timeZone: event.timeZone,
        startDate: formatDateOnly(event.startDate),
        endDate: event.endDate && formatDateOnly(event.endDate),
      },
      eventStaff: (event?.roles ?? []).map((r) => ({ userId: r.userId, name: r.user.name, role: r.role })),
      checklist: {
        participantCount,
        seededCount,
        stageCount: stages.length,
        blocked,
        warnings: check?.warnings ?? [],
        hasEnoughParticipants,
        stagesValid,
        seedsComplete,
        ready: hasEnoughParticipants && stagesValid && seedsComplete,
      },
    };
  });
}

/** The Rounds of a Bracket of `size` slots, Winners Bracket first, with their generated names. */
function setupRounds(
  format: "singleElimination" | "doubleElimination",
  size: number,
  nameRoundsFrom: NameRoundsFrom,
  reset: boolean,
  grandFinals = true,
): SetupRound[] {
  const naming = { format, size, nameRoundsFrom: roundNamingThreshold(nameRoundsFrom) };
  const winners = Math.log2(size);
  const refs = [
    ...Array.from({ length: winners }, (_, i) => ({ side: "winners" as const, round: i + 1 })),
    ...(format === "doubleElimination"
      ? Array.from({ length: 2 * (winners - 1) }, (_, i) => ({ side: "losers" as const, round: i + 1 }))
      : []),
    ...(format === "doubleElimination" && grandFinals
      ? [
          { side: "grandFinals" as const, round: 1 },
          ...(reset ? [{ side: "grandFinals" as const, round: 2 }] : []),
        ]
      : []),
  ];
  const sideNames = { winners: "Winners Bracket", losers: "Losers Bracket", grandFinals: "Grand Finals" };
  return refs.map((ref) => ({
    key: roundKey(ref),
    side: sideNames[ref.side],
    generated: roundName(naming, ref),
  }));
}
