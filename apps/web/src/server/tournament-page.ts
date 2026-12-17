import {
  roundRobinProgress,
  resolveSequence,
  sequencePlacements,
  stageCut,
  tournamentProgress,
  type MatchPosition,
  type MatchState,
  type Qualifiers,
  type ResolvedSegment,
  type RoundRobinMatchState,
  type StageProblem,
} from "@tournamentarc/bracket-engine";
import type {
  BracketSide,
  Format,
  MatchOutcome,
  MatchStatus,
  NameRoundsFrom,
  Role,
  StageStatus,
  TournamentStatus,
} from "@tournamentarc/db";
import {
  activeRoundNames,
  roundNamingThreshold,
  tournamentPageInput,
  type Schedule,
  type StageFormat,
  type TournamentFormat,
  type TournamentPageInput,
} from "@tournamentarc/shared";
import { matchStates, positionKey, qualifierSlots, resolveSource } from "@/components/bracket/section";
import type { BracketData, BracketSection } from "@/components/bracket/types";
import type { RoundRobinData } from "@/components/round-robin/model";
import { toMatchState } from "./bracket-state";
import { roundRobinKey } from "./round-robin-state";
import { bracketSegment, loadSequence, roundRobinSegment, type LoadedSequence } from "./sequence-state";
import { effectiveRoleOf } from "./effective-role";
import { takesRegistrations } from "./registration-state";
import type { DescriptionImages } from "@/components/markdown/markdown-content";
import { loadDescriptionImages } from "./description-images";
import { NotFoundError } from "./errors";
import { liveImageId } from "./event-images";
import { parseInput, type Db } from "./operation";
import { scheduleOf } from "./schedule";
import { tournamentAt } from "./slugs";
import { tournamentFormat, tournamentFormatChain } from "./tournament-format";
import { visibleTo, type ViewerId } from "./visibility";

// The Tournament page read (ui-core spec §7.1, §7.2, §10; tournament-core spec §3.3): everything
// the Tournament page, the Stage and Pool pages and the staff Bracket view draw from, in one
// snapshot.
//
// The result type lives here rather than in @tournamentarc/shared because it's built on the bracket
// engine's types (the layout and Match states the Bracket component draws), and the shared package
// doesn't depend on the engine.

/** A Participant as the page lists them. */
export interface PageParticipant {
  participantId: string;
  playerId: string;
  entryName: string;
  /** The stored Seed. `null` in Draft for a Participant who hasn't been seeded yet. */
  seed: number | null;
  /** DQ'd from the Tournament (spec §4.5). */
  dqFromTournament: boolean;
}

/** One of a Match's Participants. */
export interface PageMatchParticipant {
  participantId: string;
  entryName: string;
  seed: number;
}

/** A Completed Match's result. */
export type PageMatchResult =
  | { outcome: Extract<MatchOutcome, "PLAYED">; winnerId: string; scoreA: number; scoreB: number }
  | { outcome: Extract<MatchOutcome, "DQ">; winnerId: string; dqParticipantId: string };

/** A Match that exists, with what staff need to act on it. */
export interface PageMatch {
  matchId: string;
  /** Pass it back to any operation on the Match (ADR-0001). */
  version: number;
  stageId: string;
  poolId: string;
  /** The Bracket it's in (its first Stage), or `null` for a round robin Match. Positions repeat across Brackets. */
  bracketId: string | null;
  /** The Match's place in the Bracket, as the engine and the Bracket component name it. */
  position: MatchPosition;
  side: BracketSide;
  round: number;
  status: MatchStatus;
  firstTo: number;
  /** `null` until an earlier Match supplies them. */
  participantA: PageMatchParticipant | null;
  participantB: PageMatchParticipant | null;
  /** `null` unless the Match is Completed. */
  result: PageMatchResult | null;
}

/** A Participant this Pool has sent on to the next Stage. */
export interface PageQualifier extends PageMatchParticipant {
  /** The side of the Bracket they start the next Stage on. */
  side: "winners" | "losers";
  /** The Stage they go on to, from 1. */
  nextStage: number;
}

export interface PagePool {
  poolId: string;
  /** From 1, within its Stage. */
  number: number;
  label: string | null;
  /** Complete once its Qualifiers (in the last Stage, the Tournament winner) are all known. */
  complete: boolean;
  /** How many Qualifiers it sends on, from each side. `null` in the last Stage, or if not laid out. */
  qualifierCount: Qualifiers | null;
  /** The Qualifiers known so far, Winners Bracket first. Always empty before its Stage starts. */
  qualifiers: PageQualifier[];
  /** Pass to `<Bracket section={...}>` to draw only this Pool. */
  section: Extract<BracketSection, { kind: "pool" }>;
}

export interface PageStage {
  stageId: string;
  name: string;
  slug: string;
  /** From 1, in play order. */
  number: number;
  /** Its Format: each Stage is drawn by it (stage-sequences spec §8). */
  format: Format;
  /** The segment holding it (`TournamentPage.segments`): a round robin Stage, or the Bracket it's a Stage of. */
  segment: number;
  status: StageStatus;
  /** `null` for the last Stage. */
  cut: number | null;
  pools: PagePool[];
}

/**
 * A round robin Stage or a Bracket of the Tournament (stage-sequences spec §2.1), drawn from its own
 * Participants: the Tournament Seeds in the first, Entry Seeds after a hand-over.
 */
export type PageSegment =
  | {
      kind: "bracket";
      /** The Bracket's first Stage: what `PageMatch.bracketId` names. */
      bracketId: string;
      /** Its Stages' ids. */
      stageIds: string[];
      /** `null` while it can't be laid out (Draft only, `blocked` says why). */
      bracket: BracketData | null;
      /** Who is in it follows from the Stages before's projected results: they aren't Completed. */
      projected: boolean;
    }
  | {
      kind: "roundRobin";
      stageId: string;
      roundRobin: RoundRobinData | null;
      projected: boolean;
    };

/** A Participant's Placement, once they're knocked out (or have won). */
export interface PagePlacement {
  participantId: string;
  entryName: string;
  seed: number;
  /** 1 for the winner. Everyone knocked out in the same Round shares one. */
  number: number;
  /** Whether a DQ decided it. */
  byDq: boolean;
}

export interface TournamentPage {
  tournamentId: string;
  name: string;
  slug: string;
  /** Markdown, or `null` when there is none. */
  description: string | null;
  /** The sizes of the images in `description`, for `MarkdownContent`. */
  descriptionImages: DescriptionImages;
  /** The Event it's in, or `null` for a standalone Tournament: its URL is `/e/{eventSlug}/{slug}`. */
  eventSlug: string | null;
  eventName: string | null;
  /** The Event's logo and banner (Image ids, `null` for none), for the header and the link preview (events spec §2.2). */
  eventLogoImageId: string | null;
  eventBannerImageId: string | null;
  /**
   * The Event's Published Tournaments (this one too, if it is), oldest first, for the switcher on
   * a Tournament page inside an Event (events spec §6.4). Empty for a standalone Tournament.
   */
  eventTournaments: { slug: string; name: string; status: TournamentStatus }[];
  title: { titleId: string; name: string };
  format: TournamentFormat;
  /** Its Format chain (stage-sequences spec §2.1), which the header shows. */
  formatChain: StageFormat[];
  status: TournamentStatus;
  /**
   * When it's scheduled to start, in its venue's time zone (its Event's, in an Event), or `null`. Kept
   * after it starts, but pages only show it while it's in Draft: then `startedAt` is when it started.
   */
  schedule: Schedule | null;
  published: boolean;
  /**
   * Players can enter it now (registration spec §3): Published, in Draft, registration open (its own,
   * or its Event's) and its check-in not open. For a signed-out visitor's Register button; a signed-in
   * Player's row asks the server again.
   */
  registrationOpen: boolean;
  grandFinalsReset: boolean;
  nameRoundsFrom: NameRoundsFrom;
  /** The viewer's effective Staff role in this Tournament (a Tournament or Event role), or `null` (signed out, or not staff). */
  viewerRole: Role | null;
  stages: PageStage[];
  /** Every Participant, in Seed order. Unseeded ones (only possible in Draft) come last. */
  participants: PageParticipant[];
  /** Every Match that exists, in Bracket order. Empty in Draft. */
  matches: PageMatch[];
  /**
   * Placements so far, by Placement then Seed: only Participants already knocked out, and the
   * winner once known. Final once `status` is Completed.
   */
  placements: PagePlacement[];
  /**
   * What each Stage draws from, in order: a round robin Stage's Pools, Matches and rules, or a Bracket's
   * layout and Match states. In Draft they're projected (no Match exists). Empty while the Stages can't be
   * laid out (Draft only), and then `blocked` says why.
   */
  segments: PageSegment[];
  /** Draft: `bracket` is the Projected Bracket, which may change. */
  projected: boolean;
  /** Why there's no `bracket`. Empty whenever there is one. */
  blocked: StageProblem[];
}

/** Repeatable read, so every part of the page comes from one moment even if Prisma splits queries. */
const snapshot = { isolationLevel: "RepeatableRead" } as const;

/**
 * Public. The Tournament page read, by Tournament slug, for `viewerId` (`null` when signed out).
 *
 * Throws NotFoundError when no Tournament has the slug, or when it's Unpublished and the viewer
 * isn't its staff: the same error either way, so an Unpublished Tournament's existence never leaks.
 * Takes no lock: a read shouldn't wait on reports.
 */
export async function tournamentPage(
  db: Db,
  viewerId: ViewerId,
  input: TournamentPageInput,
): Promise<TournamentPage> {
  const { slug, eventSlug } = parseInput(tournamentPageInput, input);

  const read = await db.$transaction(async (tx) => {
    const tournament = await tx.tournament.findFirst({
      // "join": one query, because sibling relations are otherwise loaded at once, which a transaction's one connection can't take.
      relationLoadStrategy: "join",
      where: { AND: [tournamentAt(eventSlug, slug), visibleTo(viewerId)] },
      include: {
        title: true,
        event: {
          select: {
            slug: true,
            name: true,
            published: true,
            registrationOpen: true,
            bannerImage: { select: { id: true, removedAt: true } },
            logoImage: { select: { id: true, removedAt: true } },
            timeZone: true,
            tournaments: {
              where: { deletedAt: null, published: true },
              select: { slug: true, name: true, status: true },
              orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            },
          },
        },
        stages: {
          orderBy: { position: "asc" },
          include: { pools: { orderBy: { number: "asc" } } },
        },
        participants: {
          orderBy: [{ seed: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }, { id: "asc" }],
        },
      },
    });
    if (!tournament) throw new NotFoundError("Tournament", slug);
    // One after another: a transaction has one connection, and pg warns about overlapping queries.
    const staff = viewerId === null ? undefined : await effectiveRoleOf(tx, tournament.id, viewerId);
    const sequence = await loadSequence(tx, tournament.id);
    return { tournament, staff, sequence };
  }, snapshot);

  const { tournament, staff, sequence } = read;
  const participantsById = new Map(tournament.participants.map((p) => [p.id, p]));
  const participants: PageParticipant[] = tournament.participants.map((p) => ({
    participantId: p.id,
    playerId: p.playerId,
    entryName: p.entryName,
    seed: p.seed,
    dqFromTournament: p.tournamentDqAt !== null,
  }));
  const dqd = new Set(participants.filter((p) => p.dqFromTournament).map((p) => p.participantId));

  const built = sequence.status === "ok" ? buildSegments(sequence, tournament, participantsById, dqd) : null;
  const stages: PageStage[] = tournament.stages.map((stage, s) => {
    const segment = built?.segmentOfStage[s] ?? 0;
    return {
      stageId: stage.id,
      name: stage.name,
      slug: stage.slug,
      number: s + 1,
      format: stage.format,
      segment,
      status: stage.status,
      cut: stage.cut,
      pools: stage.pools.map((pool, p) =>
        built ? built.pool(s, p, pool) : emptyPool(pool, tournament.stages[s]!.format === "ROUND_ROBIN", p),
      ),
    };
  });

  // None until the Pool completes (round-robin spec §5), from confirmed results.
  const placements: PagePlacement[] =
    sequence.status === "ok"
      ? sequencePlacements(sequence.run).flatMap((p) => {
          if (p.placement === null) return [];
          const participant = participantsById.get(sequence.tournamentSeeds.participantIdOf(p.seed))!;
          return [
            {
              participantId: participant.id,
              entryName: participant.entryName,
              seed: p.seed,
              number: p.placement,
              byDq: p.byDq,
            },
          ];
        })
      : [];

  return {
    tournamentId: tournament.id,
    name: tournament.name,
    slug: tournament.slug,
    description: tournament.description,
    descriptionImages: await loadDescriptionImages(db, tournament.description),
    eventSlug: tournament.event?.slug ?? null,
    eventName: tournament.event?.name ?? null,
    eventLogoImageId: liveImageId(tournament.event?.logoImage),
    eventBannerImageId: liveImageId(tournament.event?.bannerImage),
    eventTournaments: tournament.event?.tournaments ?? [],
    title: { titleId: tournament.title.id, name: tournament.title.name },
    format: tournamentFormat(tournament.stages),
    formatChain: tournamentFormatChain(tournament.stages),
    status: tournament.status,
    schedule: scheduleOf(tournament),
    published: tournament.published,
    registrationOpen: takesRegistrations(tournament, tournament.event),
    grandFinalsReset: tournament.grandFinalsReset,
    nameRoundsFrom: tournament.nameRoundsFrom,
    viewerRole: staff ?? null,
    stages,
    participants,
    matches: built?.matches ?? [],
    placements,
    segments: built?.segments ?? [],
    projected: tournament.status === "DRAFT",
    blocked: sequence.status === "ok" ? [] : sequence.blocked,
  };
}

interface StoredTournament {
  nameRoundsFrom: NameRoundsFrom;
  stages: { id: string; pools: { id: string }[] }[];
}

/** A Pool the Stages can't be laid out for (Draft only): nothing is known about it. */
function emptyPool(
  pool: { id: string; number: number; label: string | null },
  roundRobin: boolean,
  p: number,
): PagePool {
  void roundRobin;
  return {
    poolId: pool.id,
    number: pool.number,
    label: pool.label,
    complete: false,
    qualifierCount: null,
    qualifiers: [],
    section: { kind: "pool", stage: 1, pool: p + 1 },
  };
}

/** Everything each segment draws from, worked out once from the loaded Tournament. */
function buildSegments(
  seq: LoadedSequence,
  tournament: StoredTournament,
  participantsById: ReadonlyMap<string, { id: string; entryName: string; tournamentDqAt: Date | null }>,
  dqd: ReadonlySet<string>,
) {
  // Later Stages whose Participants aren't final yet are projected from the Stages before them.
  const resolved = resolveSequence(seq.run, { project: true });
  const segmentOfStage: number[] = [];
  seq.layout.segments.forEach((segment, i) => segment.stages.forEach((n) => (segmentOfStage[n - 1] = i)));

  const nameOf = (r: ResolvedSegment, local: number) =>
    participantsById.get(seq.tournamentSeeds.participantIdOf(r.toSeed.get(local)!))!;
  const toParticipant = (r: ResolvedSegment, local: number): PageMatchParticipant => ({
    participantId: nameOf(r, local).id,
    entryName: nameOf(r, local).entryName,
    seed: local,
  });
  const members = (r: ResolvedSegment) => [...r.toSeed.keys()].sort((a, b) => a - b);

  const matches: PageMatch[] = [];
  const poolStates = new Map<
    string,
    { complete: boolean; qualifiers: PageQualifier[]; count: Qualifiers | null; section: PagePool["section"] }
  >();
  const segments: PageSegment[] = [];
  const stageIdOfPool = new Map(tournament.stages.flatMap((s) => s.pools.map((p) => [p.id, s.id] as const)));

  resolved.forEach((r, i) => {
    const layout = r.layout;
    const stageRows = layout.stages.map((n) => seq.stored.stages[n - 1]!);
    const projected = r.status === "projected";
    const known = r.status === "known";
    if (layout.kind === "roundRobin") {
      const stage = r.roundRobin!;
      const row = stageRows[0]!;
      const states = (known ? r.matches : []) as RoundRobinMatchState[];
      const loaded = known ? roundRobinSegment(seq, i) : null;
      const progress = roundRobinProgress(stage, states);
      row.poolIds.forEach((id, p) =>
        poolStates.set(id, {
          complete: known && states.length > 0 && (progress.pools[p]?.complete ?? false),
          qualifiers: [],
          count: null,
          section: { kind: "pool", stage: 1, pool: p + 1 },
        }),
      );
      const cut = layout.endsTournament ? null : stageCut(layout.definition);
      segments.push({
        kind: "roundRobin",
        stageId: row.id,
        projected,
        roundRobin: {
          stage,
          participants: members(r).map((local) => ({
            seed: local,
            entryName: nameOf(r, local).entryName,
            dqFromTournament: stage.dqFromTournament.includes(local),
          })),
          matches: states.map((m) => {
            const stored = loaded!.rows.get(roundRobinKey(m.position))!;
            return { ...m, matchId: stored.id, version: stored.version };
          }),
          cut,
        },
      });
      return;
    }

    const running = r.running!;
    const states = (known ? r.matches : []) as MatchState[];
    const progress = tournamentProgress(running, states);
    const matchMap = matchStates(states);
    const vacant = new Set(r.entering?.vacant ?? []);
    const first = stageRows[0]!;
    const naming = running.layout.bracket;
    const lastStage = running.layout.stages.length;
    stageRows.forEach((row, k) => {
      row.poolIds.forEach((id, p) => {
        const section = { kind: "pool", stage: k + 1, pool: p + 1 } as const;
        const slots = row.status === "DRAFT" ? [] : qualifierSlots(running.layout, section);
        poolStates.set(id, {
          complete: known && (progress.stages[k]?.pools[p]?.complete ?? false),
          count: running.layout.stages[k]?.pools[p]?.qualifiers ?? null,
          section,
          qualifiers: slots.flatMap((slot): PageQualifier[] => {
            const seed = resolveSource(slot.source, matchMap);
            return seed === null || vacant.has(seed)
              ? []
              : [
                  {
                    ...toParticipant(r, seed),
                    side: slot.side,
                    nextStage: layout.stages[0]! - 1 + slot.nextStage,
                  },
                ];
          }),
        });
        void lastStage;
      });
    });
    if (known) {
      const loaded = bracketSegment(seq, i);
      for (const row of loaded.rows.values()) {
        const state = toMatchState(row, loaded.seeds);
        const side = (id: string | null) => (id === null ? null : toParticipant(r, loaded.seeds.seedOf(id)));
        let result: PageMatchResult | null = null;
        if (row.status === "COMPLETED") {
          result =
            row.outcome === "DQ"
              ? { outcome: "DQ", winnerId: row.winnerId!, dqParticipantId: row.dqParticipantId! }
              : { outcome: "PLAYED", winnerId: row.winnerId!, scoreA: row.scoreA!, scoreB: row.scoreB! };
        }
        matches.push({
          matchId: row.id,
          version: row.version,
          stageId: stageIdOfPool.get(row.poolId)!,
          poolId: row.poolId,
          bracketId: loaded.bracketId,
          position: state.position,
          side: row.side,
          round: row.round,
          status: row.status,
          firstTo: row.firstTo,
          participantA: side(row.participantAId),
          participantB: side(row.participantBId),
          result,
        });
      }
    }
    const firstRow = first.row;
    segments.push({
      kind: "bracket",
      bracketId: first.id,
      stageIds: stageRows.map((st) => st.id),
      projected,
      bracket: {
        bracketId: first.id,
        layout: running.layout,
        matches: states,
        participants: members(r).map((local) => ({
          seed: local,
          entryName: nameOf(r, local).entryName,
          dqFromTournament: dqd.has(nameOf(r, local).id),
        })),
        vacant: [...vacant],
        // Only the last Bracket plays to Grand Finals, so only it has a Reset (stage-sequences spec §2.1).
        reset: layout.endsTournament && seq.run.reset,
        nameRoundsFrom: roundNamingThreshold(tournament.nameRoundsFrom),
        roundNames: activeRoundNames(firstRow.roundNames, naming.format, naming.size),
        stageNames: stageRows.map((st) => st.name),
        handOverCut: layout.endsTournament ? undefined : (stageCut(layout.definitions.at(-1)!) ?? undefined),
      },
    });
  });

  return {
    segments,
    matches,
    segmentOfStage,
    pool(
      stageIndex: number,
      p: number,
      pool: { id: string; number: number; label: string | null },
    ): PagePool {
      const state = poolStates.get(pool.id)!;
      return {
        poolId: pool.id,
        number: pool.number,
        label: pool.label,
        complete: state.complete,
        qualifierCount: state.count,
        qualifiers: state.qualifiers,
        section: state.section,
      };
    },
  };
}

/**
 * The page's Match at a Bracket position, for staff screens: `<Bracket onMatchSelect>` gives a
 * position, and the Match panel needs its id and `version`. `undefined` for a Match that doesn't
 * exist yet.
 */
export function pageMatchAt(
  page: Pick<TournamentPage, "matches">,
  position: MatchPosition,
): PageMatch | undefined {
  const key = positionKey(position);
  return page.matches.find((m) => positionKey(m.position) === key);
}

/**
 * The Tournament page read for a page request, which may or may not be signed in (ui-core spec §3).
 *
 * Reads as a signed-out visitor first, and only asks who's signed in when that finds nothing: a
 * Published Tournament's page never looks at the session (so it renders the same for everyone), and
 * an Unpublished one is still shown to its staff. Throws NotFoundError, like `tournamentPage`, when
 * the slug is unknown or the viewer isn't staff of an Unpublished Tournament.
 *
 * `viewerRole` is only filled in for an Unpublished Tournament (the only time it asks). Staff
 * screens that need the role call `tournamentPage` with the signed-in User instead.
 */
export async function tournamentPageForVisitor(
  db: Db,
  currentUserId: () => Promise<string | null>,
  input: TournamentPageInput,
): Promise<TournamentPage> {
  try {
    return await tournamentPage(db, null, input);
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
    const viewerId = await currentUserId();
    if (viewerId === null) throw error;
    return tournamentPage(db, viewerId, input);
  }
}
