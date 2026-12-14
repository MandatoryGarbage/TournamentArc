import { createHash } from "node:crypto";
import { roundName } from "@tournamentarc/bracket-engine";
import { bracketNaming, positionKey, sectionMatches } from "@/components/bracket/section";
import { formatVenueTime } from "@/lib/schedule/format";
import type { PageMatch, PagePool, PageStage, TournamentPage } from "@/server/tournament-page";
import { fitText } from "./font-coverage";

// The link-preview card of a public Tournament, Stage or Pool page (ui-core spec §4 Link previews):
// what it says for each status and page kind, and the version that goes in its URL. Pure: the page
// read goes in, plain data comes out, so the choices are unit-tested without drawing anything. The
// drawing is in src/server/og/render.tsx, the read in src/server/og-card.ts.

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;

/** Bump it when the card's design changes, so every link gets a fresh preview. */
const CARD_DESIGN = 1;

/** One side of a Match on the card. A blank `name` is a slot nobody holds yet. */
export interface CardSlot {
  name: string | null;
  /** Games won, for a played Match. */
  score: number | null;
  won: boolean;
  /** This side was DQ'd out of the Match. */
  dq: boolean;
}

export interface CardMatch {
  a: CardSlot;
  b: CardSlot;
}

/** A Completed Match on the running card. */
export interface CardResult extends CardMatch {
  /** The Round, as the Bracket names it ("Winners Semis"). */
  round: string;
}

export interface CardColumn {
  /** The Round, as the Bracket names it. */
  round: string;
  matches: CardMatch[];
}

/** What sits under the header, by status and page kind. */
export type CardBody =
  /** A Tournament (or Stage) that hasn't started. `start` is in the venue's time zone. */
  | { kind: "upcoming"; start: string | null; participants: number }
  | { kind: "running"; stage: string | null; recent: CardResult[]; stillIn: number; participants: number }
  | { kind: "completed"; podium: { place: number; name: string }[] }
  /** A Pool's final Rounds as a mini Bracket. */
  | { kind: "pool"; columns: CardColumn[] }
  /** A Stage page with several Pools, so no one Pool to draw. */
  | { kind: "stage"; status: string; pools: number; participants: number };

export interface Card {
  /** The Tournament's name. */
  name: string;
  /** The Title's name. */
  title: string;
  /** The Event's name, for a Tournament in an Event. */
  event: string | null;
  /** The Stage (and Pool) a Stage or Pool page is about. */
  context: string | null;
  body: CardBody;
}

/** An Event's Branding as the card uses it. `null` for a standalone Tournament, or an Event with none. */
export interface CardBranding {
  mainColor: string | null;
  accentColor: string | null;
  bannerImageId: string | null;
  logoImageId: string | null;
}

const NAME_MAX = 60;
const ENTRY_MAX = 24;
const COLUMN_MATCHES_MAX = 4;
const WINNERS_ROUNDS_SHOWN = 3;

const poolLabel = (pool: Pick<PagePool, "label" | "number">) => pool.label ?? `Pool ${pool.number}`;

const BLANK: CardSlot = { name: null, score: null, won: false, dq: false };

/** One side of a Match from the page's read: blank until the Participant is known, never projected. */
function slotOf(match: PageMatch | undefined, side: "A" | "B"): CardSlot {
  const participant = match && (side === "A" ? match.participantA : match.participantB);
  if (!match || !participant) return BLANK;
  const { result } = match;
  const name = fitText(participant.entryName, ENTRY_MAX);
  if (!result) return { name, score: null, won: false, dq: false };
  return {
    name,
    score: result.outcome === "PLAYED" ? (side === "A" ? result.scoreA : result.scoreB) : null,
    won: result.winnerId === participant.participantId,
    dq: result.outcome === "DQ" && result.dqParticipantId === participant.participantId,
  };
}

const matchOf = (match: PageMatch | undefined): CardMatch => ({
  a: slotOf(match, "A"),
  b: slotOf(match, "B"),
});

function naming(page: TournamentPage) {
  return page.bracket
    ? bracketNaming(page.bracket.layout, page.bracket.nameRoundsFrom ?? 8, page.bracket.roundNames)
    : null;
}

/** The Stage a running Tournament is in: the one Started, or else the next one up. */
function currentStage(page: TournamentPage): PageStage | null {
  return (
    page.stages.find((s) => s.status === "STARTED") ??
    page.stages.find((s) => s.status !== "COMPLETED") ??
    null
  );
}

/** The last three Completed Matches, newest first. `completedAt` is when each was last decided (ms), by Match id. */
export function recentResults(
  page: TournamentPage,
  completedAt: ReadonlyMap<string, number>,
  count = 3,
): CardResult[] {
  const rounds = naming(page);
  return page.matches
    .filter((m) => m.status === "COMPLETED" && m.result && m.participantA && m.participantB)
    .sort(
      (x, y) =>
        (completedAt.get(y.matchId) ?? 0) - (completedAt.get(x.matchId) ?? 0) || y.version - x.version,
    )
    .slice(0, count)
    .map((m) => ({
      round: fitText(rounds ? roundName(rounds, m.position) : `Round ${m.round}`, NAME_MAX),
      ...matchOf(m),
    }));
}

/** Participants still in: not knocked out (no Placement yet, and the winner counts as in) and not DQ'd from the Tournament. */
export function participantsStillIn(page: TournamentPage): number {
  const knockedOut = new Set(page.placements.filter((p) => p.number > 1).map((p) => p.participantId));
  return page.participants.filter((p) => !p.dqFromTournament && !knockedOut.has(p.participantId)).length;
}

/** A Pool's final Rounds: its last three Winners Bracket Rounds, its Losers Finals, and Grand Finals if it holds it. */
export function poolColumns(page: TournamentPage, pool: PagePool): CardColumn[] {
  if (!page.bracket) return [];
  const { layout } = page.bracket;
  const rounds = bracketNaming(layout, page.bracket.nameRoundsFrom ?? 8, page.bracket.roundNames);
  const inPool = sectionMatches(layout, pool.section);
  const states = new Map(
    page.matches.filter((m) => m.poolId === pool.poolId).map((m) => [positionKey(m.position), m]),
  );

  const roundsOf = (side: "winners" | "losers" | "grandFinals") =>
    [...new Set(inPool.filter((m) => m.position.side === side).map((m) => m.position.round))].sort(
      (a, b) => a - b,
    );
  const column = (side: "winners" | "losers" | "grandFinals", round: number): CardColumn => ({
    round: fitText(roundName(rounds, { side, round }, "label"), NAME_MAX),
    matches: inPool
      .filter((m) => m.position.side === side && m.position.round === round)
      .sort((a, b) => a.position.position - b.position.position)
      .slice(0, COLUMN_MATCHES_MAX)
      .map((m) => matchOf(states.get(positionKey(m.position)))),
  });

  const columns = roundsOf("winners")
    .slice(-WINNERS_ROUNDS_SHOWN)
    .map((round) => column("winners", round));
  const losersFinals = roundsOf("losers").at(-1);
  if (losersFinals !== undefined) columns.push(column("losers", losersFinals));
  // Grand Finals is the last Stage's only; it's the Match that decides everything, so it's drawn too.
  if (roundsOf("grandFinals").includes(1)) columns.push(column("grandFinals", 1));
  return columns;
}

/**
 * What the card shows for a Tournament page (no `stage`), or a Stage or Pool page.
 *
 * - Tournament, Draft: name, Title, start (in the venue's time zone) if set, Participant count.
 * - Tournament, Started: the current Stage, the last three Completed Matches, how many are still in.
 * - Tournament, Completed: the top three Placements.
 * - Pool, or the Stage's only Pool: its final Rounds as a mini Bracket (`poolColumns`). A Stage with
 *   several Pools has no one Pool to draw, so it gets a summary. A Stage that hasn't started has no
 *   Matches to draw and gets the Draft card with its name on it.
 *
 * `completedAt` orders the Completed Matches (see `recentResults`).
 */
export function selectCard(
  page: TournamentPage,
  stage: PageStage | null,
  pool: PagePool | null,
  completedAt: ReadonlyMap<string, number> = new Map(),
): Card {
  const head = {
    name: fitText(page.name, NAME_MAX),
    title: fitText(page.title.name, ENTRY_MAX + 8),
    event: page.eventName === null ? null : fitText(page.eventName, 40),
  };
  const participants = page.participants.length;

  if (!stage) {
    const context = null;
    if (page.status === "DRAFT") {
      const start = page.schedule ? formatVenueTime(page.schedule.startsAt, page.schedule.timeZone) : null;
      return { ...head, context, body: { kind: "upcoming", start, participants } };
    }
    if (page.status === "STARTED") {
      return {
        ...head,
        context,
        body: {
          kind: "running",
          stage: fitText(currentStage(page)?.name ?? "", NAME_MAX) || null,
          recent: recentResults(page, completedAt),
          stillIn: participantsStillIn(page),
          participants,
        },
      };
    }
    const podium = page.placements
      .filter((p) => p.number <= 3)
      .sort((a, b) => a.number - b.number || a.seed - b.seed)
      .map((p) => ({ place: p.number, name: fitText(p.entryName, ENTRY_MAX) }));
    return { ...head, context, body: { kind: "completed", podium } };
  }

  const target = pool ?? (stage.pools.length === 1 ? stage.pools[0]! : null);
  const context = fitText(
    pool && stage.pools.length > 1 ? `${stage.name} · ${poolLabel(pool)}` : stage.name,
    NAME_MAX,
  );
  if (stage.status === "DRAFT" || !page.bracket) {
    const start =
      page.status === "DRAFT" && page.schedule
        ? formatVenueTime(page.schedule.startsAt, page.schedule.timeZone)
        : null;
    return { ...head, context, body: { kind: "upcoming", start, participants } };
  }
  if (!target) {
    const status = stage.status === "COMPLETED" ? "Completed" : "Started";
    return { ...head, context, body: { kind: "stage", status, pools: stage.pools.length, participants } };
  }
  return { ...head, context, body: { kind: "pool", columns: poolColumns(page, target) } };
}

/** The highest Match `version` among the Matches in scope: the Tournament's, the Stage's, or the Pool's. 0 if there are none. */
export function maxMatchVersion(
  page: TournamentPage,
  stage: PageStage | null,
  pool: PagePool | null,
): number {
  let max = 0;
  for (const m of page.matches) {
    if (pool ? m.poolId !== pool.poolId : stage && m.stageId !== stage.stageId) continue;
    max = Math.max(max, m.version);
  }
  return max;
}

/**
 * The version in the card's URL (`?v=`): changes whenever the picture would, so a link preview
 * cache (which keys on the URL) fetches a fresh one. It hashes everything the picture is made
 * from: the content chosen above (so the status, Participant count, Placements and names), the
 * highest Match `version` in scope (every report, correction and DQ raises it), the Event's colors
 * and image ids, and the design number.
 */
export function cardVersion(input: {
  card: Card;
  status: string;
  participantCount: number;
  maxMatchVersion: number;
  branding: CardBranding | null;
}): string {
  const text = JSON.stringify([CARD_DESIGN, input]);
  return createHash("sha256").update(text).digest("base64url").slice(0, 11);
}

/** Where the card's image is, relative to the site (`/og/t/<tournament>[/<stage>[/<pool>]]` or, in an Event, `/og/e/<event>/…`). */
export function cardPath(input: {
  event?: string | null;
  tournament: string;
  stage?: string;
  pool?: string;
}): string {
  const segments = [input.tournament, input.stage, input.pool].filter((s): s is string => s !== undefined);
  const prefix = input.event ? `/og/e/${encodeURIComponent(input.event)}` : "/og/t";
  return `${prefix}/${segments.map(encodeURIComponent).join("/")}`;
}

/** The picture's alt text, for the Open Graph and Twitter tags. */
export function cardAlt(card: Card): string {
  const where = card.context ? `${card.name}, ${card.context}` : card.name;
  const b = card.body;
  switch (b.kind) {
    case "upcoming":
      return `${where} (${card.title}): ${b.start ? `starts ${b.start}, ` : ""}${count(b.participants)}`;
    case "running":
      return `${where} (${card.title}): in progress, ${b.stillIn} of ${count(b.participants)} still in`;
    case "completed":
      return `${where} (${card.title}): ${
        b.podium.length > 0 ? `completed, won by ${b.podium[0]?.name ?? "unknown"}` : "completed"
      }`;
    case "pool":
      return `${where} (${card.title}): the final Rounds of the Bracket`;
    case "stage":
      return `${where} (${card.title}): ${b.status.toLowerCase()}, ${b.pools} Pools, ${count(b.participants)}`;
  }
}

const count = (n: number) => `${n} ${n === 1 ? "Participant" : "Participants"}`;
