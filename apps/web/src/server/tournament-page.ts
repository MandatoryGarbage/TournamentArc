import {
  projectRoundRobinBracket,
  roundRobinBracketPlacements,
  roundRobinPlacements,
  roundRobinProgress,
  snakePools,
  tournamentPlacements,
  tournamentProgress,
  type MatchPosition,
  type Qualifiers,
  type RoundRobinStage,
  type StageProblem,
} from "@tournamentarc/bracket-engine";
import type {
  BracketSide,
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
import { loadBracket, toMatchState, seedMap, type SeedMap } from "./bracket-state";
import { loadRoundRobin, roundRobinKey } from "./round-robin-state";
import { effectiveRoleOf } from "./effective-role";
import type { DescriptionImages } from "@/components/markdown/markdown-content";
import { loadDescriptionImages } from "./description-images";
import { NotFoundError } from "./errors";
import { liveImageId } from "./event-images";
import { parseInput, type Db } from "./operation";
import { scheduleOf } from "./schedule";
import { tournamentAt } from "./slugs";
import {
  bracketRoundNames,
  toEngineTieBreakers,
  tournamentFormat,
  tournamentFormatChain,
} from "./tournament-format";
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
  status: StageStatus;
  /** `null` for the last Stage. */
  cut: number | null;
  pools: PagePool[];
}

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
  /** Registration is open: Players can register themselves (registration spec §3.1). Standalone only. */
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
   * What `<Bracket>` draws from: pass it straight through (`<Bracket {...page.bracket} />`). In Draft
   * it's the Projected Bracket (`matches` empty). `null` when the Stages can't be laid out yet
   * (Draft only), and then `blocked` says why.
   */
  bracket: BracketData | null;
  /**
   * Pools before the Bracket, not complete yet: `bracket` is laid out for the Cut with the Qualifiers
   * projected from the Standings (round-robin spec §6), so it may change until every Pool is complete.
   * Absent (false) for any other Bracket.
   */
  bracketProjected?: boolean;
  /**
   * What the round robin views draw from, when Stage 1 is a round robin Stage (round-robin spec §7):
   * its Pools, Matches and rules, from which the Standings are worked out. Before the Stage starts
   * it has no Matches and the views draw the schedule. `null` for an elimination Tournament, and
   * while the round robin Stage can't be laid out yet (Draft only; `blocked` says why).
   */
  roundRobin: RoundRobinData | null;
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
    const bracket = await loadBracket(tx, tournament.id);
    // Once the round robin Stage has started its Matches are stored: the Standings (and, for a round
    // robin-only Tournament, the Placements, round-robin spec §5) are worked out from them. With a
    // Bracket after it, the Bracket's own load has them once every Pool is complete.
    const roundRobin =
      bracket.status === "ok"
        ? (bracket.pools?.roundRobin ?? null)
        : bracket.status === "roundRobin" && tournament.status !== "DRAFT"
          ? await loadRoundRobin(tx, tournament.id)
          : null;
    return { tournament, staff, bracket, roundRobin };
  }, snapshot);

  const { tournament, staff, bracket, roundRobin } = read;
  const participantsById = new Map(tournament.participants.map((p) => [p.id, p]));
  const ok = bracket.status === "ok" ? bracket : null;
  const roundRobinStage = tournament.stages[0]?.format === "ROUND_ROBIN";

  // Seeds as the engine knows them (placeholders for unseeded Participants in Draft). The Bracket's are
  // Bracket Seeds when Pools come before it (round-robin spec §2.6): what it shows next to Entry Names.
  const toParticipant = (seeds: SeedMap, seed: number): PageMatchParticipant => {
    const p = participantsById.get(seeds.participantIdOf(seed))!;
    return { participantId: p.id, entryName: p.entryName, seed };
  };
  // Tournament Seeds: what the round robin Stage and the Placements use.
  const tournamentSeeds = roundRobin
    ? roundRobin.seeds
    : seedMap(bracket.status === "roundRobin" ? bracket.participants : []);
  const participantOf = (seed: number) => toParticipant(ok?.seeds ?? tournamentSeeds, seed);
  const placedOf = (seed: number) =>
    toParticipant(ok?.pools ? tournamentSeeds : (ok?.seeds ?? tournamentSeeds), seed);

  const participants: PageParticipant[] = tournament.participants.map((p) => ({
    participantId: p.id,
    playerId: p.playerId,
    entryName: p.entryName,
    seed: p.seed,
    dqFromTournament: p.tournamentDqAt !== null,
  }));

  const progress = ok && tournamentProgress(ok.running, ok.matches);
  const states = matchStates(ok?.matches ?? []);

  // The Bracket after Pools is laid out for the Cut: its Stages are the later ones.
  const stageOffset = ok?.stageOffset ?? (bracket.status === "roundRobin" && bracket.bracketLayout ? 1 : 0);
  const layout = ok?.running.layout ?? (bracket.status === "roundRobin" ? bracket.bracketLayout : null);

  // The round robin Stage's views draw from this. Before it starts the Pools are the Seeds snaked
  // (with placeholder Seeds for anyone not seeded yet), and nothing is stored.
  const first = tournament.stages[0];
  let roundRobinData: RoundRobinData | null = null;
  let draftStage: RoundRobinStage | null = null;
  if (roundRobinStage && first) {
    const dqd = new Set(participants.filter((p) => p.dqFromTournament).map((p) => p.participantId));
    draftStage =
      !roundRobin &&
      bracket.status === "roundRobin" &&
      bracket.blocked.length === 0 &&
      bracket.participants.length > 0
        ? {
            pools: snakePools(
              bracket.participants.map((p) => p.seed),
              first.poolCount,
            ),
            firstTo: first.defaultFirstTo,
            tieBreakers: toEngineTieBreakers(first.tieBreakers),
            qualifiersPerPool: first.qualifiersPerPool,
            dqFromTournament: [],
          }
        : null;
    const stage = roundRobin ? roundRobin.stage : draftStage;
    if (stage) {
      // Tournament Seeds: Participants by the Seed the Pools use. Once the Bracket has started, only the
      // DQs before it count in the Pools (their Finishes are final).
      const named =
        bracket.status === "roundRobin"
          ? bracket.participants.map((p) => ({
              seed: p.seed,
              entryName: p.entryName,
              participantId: p.participantId,
            }))
          : tournament.participants.flatMap((p) =>
              p.seed === null ? [] : [{ seed: p.seed, entryName: p.entryName, participantId: p.id }],
            );
      roundRobinData = {
        stage,
        participants: named.map((p) => ({
          seed: p.seed,
          entryName: p.entryName,
          dqFromTournament: roundRobin ? stage.dqFromTournament.includes(p.seed) : dqd.has(p.participantId),
        })),
        matches: (roundRobin?.matches ?? []).map((m) => {
          const row = roundRobin!.rows.get(roundRobinKey(m.position))!;
          return { ...m, matchId: row.id, version: row.version };
        }),
        cut: first.qualifiersPerPool === null ? null : first.poolCount * first.qualifiersPerPool,
      };
    }
  }
  const roundRobinComplete = roundRobin && roundRobinProgress(roundRobin.stage, roundRobin.matches);

  const stages: PageStage[] = tournament.stages.map((stage, s) => ({
    stageId: stage.id,
    name: stage.name,
    slug: stage.slug,
    number: s + 1,
    status: stage.status,
    cut: stage.cut,
    pools: stage.pools.map((pool, p): PagePool => {
      // A Bracket Stage's section names its Stage as the Bracket's engine does (the Bracket's first is 1).
      const inBracket = s >= stageOffset;
      const section = { kind: "pool", stage: s + 1 - stageOffset, pool: p + 1 } as const;
      const qualifiers =
        ok && inBracket && stage.status !== "DRAFT"
          ? qualifierSlots(ok.running.layout, section).flatMap((slot): PageQualifier[] => {
              const seed = resolveSource(slot.source, states);
              // A vacant Bracket Seed is a Bye: nobody goes on from it.
              return seed === null || ok.phantom.has(seed)
                ? []
                : [{ ...participantOf(seed), side: slot.side, nextStage: slot.nextStage + stageOffset }];
            })
          : [];
      return {
        poolId: pool.id,
        number: pool.number,
        label: pool.label,
        complete:
          (s === 0 && roundRobinStage && roundRobinComplete
            ? roundRobinComplete.pools[p]?.complete
            : inBracket && progress && progress.stages[s - stageOffset]?.pools[p]?.complete) ?? false,
        qualifierCount: inBracket ? (layout?.stages[s - stageOffset]?.pools[p]?.qualifiers ?? null) : null,
        qualifiers,
        section,
      };
    }),
  }));

  const stageOfPool = new Map(tournament.stages.flatMap((s) => s.pools.map((p) => [p.id, s.id])));
  const matches: PageMatch[] = ok
    ? [...ok.rows.values()].map((row) => {
        const state = toMatchState(row, ok.seeds);
        const side = (id: string | null) => (id === null ? null : participantOf(ok.seeds.seedOf(id)));
        let result: PageMatchResult | null = null;
        if (row.status === "COMPLETED") {
          result =
            row.outcome === "DQ"
              ? { outcome: "DQ", winnerId: row.winnerId!, dqParticipantId: row.dqParticipantId! }
              : { outcome: "PLAYED", winnerId: row.winnerId!, scoreA: row.scoreA!, scoreB: row.scoreB! };
        }
        return {
          matchId: row.id,
          version: row.version,
          stageId: stageOfPool.get(row.poolId)!,
          poolId: row.poolId,
          position: state.position,
          side: row.side,
          round: row.round,
          status: row.status,
          firstTo: row.firstTo,
          participantA: side(row.participantAId),
          participantB: side(row.participantBId),
          result,
        };
      })
    : [];

  // None until the Pool completes (round-robin spec §5), from confirmed results. With Pools before the
  // Bracket, the Qualifiers' come from the Bracket and everyone else's once every Pool is complete.
  const placed = ok?.pools
    ? roundRobinBracketPlacements(
        ok.pools.roundRobin.stage,
        ok.pools.roundRobin.matches,
        ok.running,
        ok.matches,
      )
    : ok
      ? tournamentPlacements(ok.running, ok.matches)
      : roundRobin && tournament.stages.length === 1
        ? roundRobinPlacements(roundRobin.stage, roundRobin.matches)
        : [];
  const placements: PagePlacement[] = placed.flatMap((p) =>
    p.placement === null ? [] : [{ ...placedOf(p.seed), number: p.placement, byDq: p.byDq }],
  );

  // The Bracket drawn from the Qualifiers' Bracket Seeds: the actual ones once the Pools are complete, and
  // until then projected from the Standings (round-robin spec §6): the Pools, then the Bracket after them.
  const dqd = new Set(participants.filter((p) => p.dqFromTournament).map((p) => p.participantId));
  let bracketData: BracketData | null = null;
  let bracketProjected = false;
  if (ok) {
    bracketData = {
      layout: ok.running.layout,
      matches: ok.matches,
      participants: bracket.participants.map((p) => ({
        seed: p.seed,
        entryName: p.entryName,
        dqFromTournament: dqd.has(p.participantId),
      })),
      vacant: [...ok.phantom],
      reset: tournament.grandFinalsReset,
      nameRoundsFrom: roundNamingThreshold(tournament.nameRoundsFrom),
      roundNames: activeRoundNames(
        bracketRoundNames(tournament.stages),
        ok.running.layout.bracket.format,
        ok.running.layout.bracket.size,
      ),
      stageNames: tournament.stages.slice(stageOffset).map((s) => s.name),
    };
  } else if (bracket.status === "roundRobin" && bracket.bracketLayout && roundRobinData) {
    const projectedLayout = bracket.bracketLayout;
    const projection = projectRoundRobinBracket(roundRobinData.stage, roundRobin?.matches ?? [], {
      layout: projectedLayout,
      reset: tournament.grandFinalsReset,
    });
    const named = new Map(roundRobinData.participants.map((p) => [p.seed, p]));
    bracketProjected = true;
    bracketData = {
      layout: projectedLayout,
      matches: [],
      participants: projection.seeding.order.flatMap((seed, i) =>
        seed === null ? [] : [{ seed: i + 1, entryName: named.get(seed)?.entryName ?? `Seed ${seed}` }],
      ),
      vacant: projection.seeding.vacant,
      reset: tournament.grandFinalsReset,
      nameRoundsFrom: roundNamingThreshold(tournament.nameRoundsFrom),
      roundNames: activeRoundNames(
        bracketRoundNames(tournament.stages),
        projectedLayout.bracket.format,
        projectedLayout.bracket.size,
      ),
      stageNames: tournament.stages.slice(stageOffset).map((s) => s.name),
    };
  }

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
    registrationOpen: tournament.registrationOpen,
    grandFinalsReset: tournament.grandFinalsReset,
    nameRoundsFrom: tournament.nameRoundsFrom,
    viewerRole: staff ?? null,
    stages,
    participants,
    matches,
    placements,
    bracket: bracketData,
    bracketProjected,
    roundRobin: roundRobinData,
    projected: tournament.status === "DRAFT",
    blocked: bracket.status === "ok" ? [] : bracket.blocked,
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
