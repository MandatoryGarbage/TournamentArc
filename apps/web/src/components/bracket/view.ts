import {
  namedRound,
  roundName,
  type MatchPosition,
  type MatchSource,
  type MatchState,
  type MatchStatus,
  type ProjectedMatch,
  type Projection,
  type TournamentMatch,
} from "@tournamentarc/bracket-engine";
import {
  bracketNaming,
  grandFinalsResetSlot,
  matchName,
  matchStates,
  positionKey,
  qualifierSlots,
  resolveSource,
  sectionMatches,
  sideName,
  type MatchStates,
  type QualifierSlot,
} from "./section";
import { treeRows, type TreeNode } from "./tree";
import type { BracketData, BracketParticipant, BracketSection } from "./types";

// Turns BracketData into what the Bracket component draws: for each side, its boxes placed on a
// grid of columns (Rounds) and rows, and the lines between them. Pure, so it's unit-tested apart
// from React.

/** One of a Match's two Participant slots, or the Participant in a Qualifier slot. */
export interface EntryView {
  /** `null` until the Participant is known. */
  participant: BracketParticipant | null;
  /** What to show while `participant` is `null`, such as "Loser of Winners Semis". `null` for a plain blank. */
  placeholder: string | null;
  /** The Games they won, "DQ" if they were DQ'd from this Match, or `null` before a result (and for a DQ's winner). */
  score: string | null;
  winner: boolean;
  /** Only with a projection: `participant` is projected, because it assumes the higher Seed wins. */
  projected?: boolean;
  /** Only with a projection: the projected winner of a Match without a result yet. */
  projectedWinner?: boolean;
}

interface Placed {
  /** Unique within the Bracket. */
  key: string;
  /** From 0, left to right. */
  column: number;
  /** From 0, top to bottom. Can be a half row: midway between the boxes that feed it. */
  row: number;
}

export type NodeView =
  | (Placed & {
      kind: "match";
      position: MatchPosition;
      /** Such as "Winners Semis Match 2" or "Winners Bracket Round 2 Match 3" (`matchName`). */
      name: string;
      /** `null` for a Match that doesn't exist yet (its Stage hasn't started). */
      status: MatchStatus | null;
      entries: [EntryView, EntryView];
      /** Only with a projection: either Participant is projected. */
      projected?: boolean;
      /** A Queued report decides this Match (or fed it): its state isn't confirmed by the server. */
      provisional?: boolean;
    })
  /** The faded "Reset (if needed)" slot. */
  | (Placed & { kind: "resetIfNeeded" })
  | (Placed & {
      kind: "qualifier";
      /** Such as "→ Top 8 (Winners Bracket)". */
      label: string;
      entry: EntryView;
    })
  /** Only with a projection: the Tournament winner, at the end of the Bracket. */
  | (Placed & { kind: "winner"; entry: EntryView });

export interface SideView {
  side: "winners" | "losers";
  /** "Winners Bracket" or "Losers Bracket" in Double Elimination. `null` in Single Elimination. */
  title: string | null;
  /** Each column's heading, left to right. */
  columns: string[];
  rowCount: number;
  nodes: NodeView[];
  /** Lines from a box to the box it feeds, by key. */
  edges: { from: string; to: string }[];
}

export interface BracketView {
  /** The Winners Bracket (with Grand Finals at its end), then the Losers Bracket. Sides with nothing to draw are left out. */
  sides: SideView[];
}

/**
 * Lays out a section of the Bracket for drawing. Throws a RangeError for a Pool the layout doesn't have.
 *
 * With a `projection` (the engine's `projectRemaining` for the same Match states), every slot not
 * decided yet is filled from it and marked projected, Grand Finals Reset is drawn only if it's
 * projected (or exists), and the Tournament winner is drawn at the end of the Bracket. Without one,
 * nothing is projected.
 */
export function bracketView(
  data: BracketData,
  section: BracketSection = { kind: "bracket" },
  projection?: Projection,
): BracketView {
  const { layout } = data;
  const states = matchStates(data.matches);
  // Qualifier slots, and Matches that don't exist yet, are filled from confirmed results only.
  const provisional = data.provisional ?? noPositions;
  const confirmed =
    provisional.size === 0
      ? states
      : matchStates(data.matches.filter((m) => !provisional.has(positionKey(m.position))));
  const bySeed = new Map(data.participants.map((p) => [p.seed, p]));
  const participant = (seed: number | null): BracketParticipant | null =>
    seed === null ? null : (bySeed.get(seed) ?? { seed, entryName: `Seed ${seed}` });

  const everyMatch = sectionMatches(layout, section);
  const inSection = new Set(everyMatch.map((m) => positionKey(m.position)));
  // A vacant Entry Seed plays as a Bye (round-robin spec §2.5): a Match against one isn't drawn, and
  // the Participant who would have faced it is drawn where they move on to.
  const vacant: ReadonlySet<number> = new Set(data.vacant ?? []);
  const layoutAt = new Map(layout.matches.map((m) => [positionKey(m.position), m]));
  /** The Seed a source gives from confirmed results, seeing through Matches against a vacant Entry Seed that haven't started. */
  const resolve = (source: MatchSource): number | null => {
    if (vacant.size === 0 || source.kind === "seed") return resolveSource(source, confirmed);
    const known = resolveSource(source, confirmed);
    const key = positionKey(source.of);
    const from = layoutAt.get(key);
    if (known !== null || states.has(key) || !from) return known;
    const a = resolve(from.participantA);
    const b = resolve(from.participantB);
    const aVacant = a !== null && vacant.has(a);
    const bVacant = b !== null && vacant.has(b);
    if (!aVacant && !bVacant) return null;
    if (source.kind === "winner") return aVacant ? (bVacant ? Math.max(a!, b!) : b) : a;
    return aVacant ? (bVacant ? Math.min(a!, b!) : a) : b;
  };
  const involvesVacant = (m: TournamentMatch): boolean => {
    if (vacant.size === 0) return false;
    const state = states.get(positionKey(m.position));
    const seeds = state
      ? [state.participantA, state.participantB]
      : [resolve(m.participantA), resolve(m.participantB)];
    return seeds.some((seed) => seed !== null && vacant.has(seed));
  };
  const matches = everyMatch.filter((m) => !involvesVacant(m));
  const projectedMatches = new Map<string, ProjectedMatch>(
    (projection?.matches ?? []).map((m) => [positionKey(m.position), m]),
  );
  let resetSlot = grandFinalsResetSlot(layout, section, states, data.reset);
  if (projection && resetSlot === "ifNeeded") {
    resetSlot = projectedMatches.has(positionKey(layout.grandFinalsReset!.position)) ? "match" : "none";
  }
  const doubleElimination = layout.bracket.format === "doubleElimination";
  const naming = bracketNaming(layout, data.nameRoundsFrom ?? 8, data.roundNames);
  const heading = (p: MatchPosition) => roundName(naming, p, "heading");

  const placeholder = (source: MatchSource): string | null => {
    if (source.kind === "seed") return null;
    if (!inSection.has(positionKey(source.of))) return "Qualifier";
    if (source.kind === "winner") return null;
    const { side, round } = source.of;
    // Short enough to fit a Match box: the Round's name (see CONTEXT.md, Round), with its side when
    // it's numbered: "Loser of Winners Semis", "Loser of Winners Round 2".
    const named = namedRound(naming, source.of);
    if (named) return `Loser of ${named}`;
    return `Loser of ${side === "winners" ? "Winners" : "Losers"} Round ${round}`;
  };

  const matchNode = (m: TournamentMatch, column: number): NodeView => {
    const state = states.get(positionKey(m.position)) ?? null;
    const projected = projectedMatches.get(positionKey(m.position)) ?? null;
    const entries: [EntryView, EntryView] = [
      matchEntry(state, projected, m.participantA, "A", resolve, participant, placeholder),
      matchEntry(state, projected, m.participantB, "B", resolve, participant, placeholder),
    ];
    return {
      kind: "match",
      key: positionKey(m.position),
      column,
      row: 0,
      position: m.position,
      name: matchName(naming, m.position),
      status: state?.status ?? null,
      entries,
      ...(projection && { projected: entries.some((e) => e.projected) }),
      ...(provisional.has(positionKey(m.position)) && { provisional: true }),
    };
  };

  const stageName = (stage: number) => data.stageNames?.[stage - 1] ?? `Stage ${stage}`;
  const qualifierNode = (slot: QualifierSlot, column: number): NodeView => {
    let seed = resolveSource(slot.source, confirmed);
    let projected = false;
    if (seed === null && slot.destination) {
      const next = projectedMatches.get(positionKey(slot.destination.match));
      if (next) {
        seed = slot.destination.participant === "A" ? next.participantA : next.participantB;
        projected = true;
      }
    } else if (seed === null && slot.source.kind !== "seed") {
      // At a hand-over: whoever the projection has winning (or losing) the Match they leave from.
      const from = projectedMatches.get(positionKey(slot.source.of));
      if (from) {
        const loser = from.winner === from.participantA ? from.participantB : from.participantA;
        seed = slot.source.kind === "winner" ? from.winner : loser;
        projected = true;
      }
    }
    return {
      kind: "qualifier",
      key: slot.destination
        ? `qualifier:${positionKey(slot.destination.match)}:${slot.destination.participant}`
        : `qualifier:${slot.source.kind === "seed" ? `seed:${slot.source.seed}` : `${slot.source.kind}:${positionKey(slot.source.of)}`}`,
      column,
      row: 0,
      label: `→ ${slot.destination ? stageName(slot.nextStage) : `Top ${data.handOverCut ?? ""}`.trim()}${doubleElimination ? ` (${sideName(slot.side)})` : ""}`,
      entry: {
        participant: participant(seed),
        placeholder: null,
        score: null,
        winner: false,
        ...(projected && { projected }),
      },
    };
  };

  /** The Match that decides the Tournament, if it's drawn in this section: the Bracket's last Match, or the Reset. */
  const deciding = (): string | null => {
    const { bracket } = layout;
    const last =
      bracket.format === "singleElimination"
        ? positionKey({ side: "winners", round: bracket.rounds, position: 1 })
        : positionKey({ side: "grandFinals", round: 1, position: 1 });
    if (!inSection.has(last)) return null;
    return resetSlot === "match" ? positionKey(layout.grandFinalsReset!.position) : last;
  };

  const qualifiers = qualifierSlots(layout, section);
  const sides: SideView[] = [];
  for (const side of ["winners", "losers"] as const) {
    const own = matches.filter((m) => m.position.side === side);
    const ownQualifiers = qualifiers.filter((q) => q.side === side);
    const minRound = Math.min(...own.map((m) => m.position.round));
    const nodes: NodeView[] = own.map((m) => matchNode(m, m.position.round - minRound));
    const columns = new Map<number, string>(nodes.map((n, i) => [n.column, heading(own[i]!.position)]));
    const feeders = new Map<string, string[]>(
      own.map((m) => [positionKey(m.position), [m.participantA, m.participantB].flatMap(sourceKey)]),
    );

    let column = Math.max(-1, ...nodes.map((n) => n.column)) + 1;
    if (side === "winners") {
      const grandFinals = matches.find((m) => m.position.side === "grandFinals");
      if (grandFinals) {
        nodes.push(matchNode(grandFinals, column));
        columns.set(column, heading(grandFinals.position));
        feeders.set(positionKey(grandFinals.position), sourceKey(grandFinals.participantA));
        column++;
        const reset = layout.grandFinalsReset!;
        if (resetSlot !== "none") {
          nodes.push(
            resetSlot === "match"
              ? matchNode(reset, column)
              : { kind: "resetIfNeeded", key: positionKey(reset.position), column, row: 0 },
          );
          columns.set(column, heading(reset.position));
          feeders.set(positionKey(reset.position), [positionKey(grandFinals.position)]);
          column++;
        }
      }
      const last = projection ? deciding() : null;
      if (projection && last !== null) {
        nodes.push({
          kind: "winner",
          key: "winner",
          column,
          row: 0,
          entry: {
            participant: participant(projection.winner),
            placeholder: null,
            score: null,
            winner: !projection.winnerProjected,
            ...(projection.winnerProjected && { projected: true }),
          },
        });
        columns.set(column, projection.winnerProjected ? "Projected winner" : "Winner");
        feeders.set("winner", [last]);
        column++;
      }
    }
    for (const slot of ownQualifiers) {
      const node = qualifierNode(slot, column);
      nodes.push(node);
      feeders.set(node.key, slot.source.kind === "winner" ? sourceKey(slot.source) : []);
    }
    if (ownQualifiers.length > 0) columns.set(column, "Qualifiers");
    if (nodes.length === 0) continue;

    const keys = new Set(nodes.map((n) => n.key));
    const tree: TreeNode[] = nodes.map((n) => ({
      key: n.key,
      feeders: (feeders.get(n.key) ?? []).filter((f) => keys.has(f)),
    }));
    const rows = treeRows(tree);
    for (const n of nodes) n.row = rows.get(n.key)!;
    const columnCount = Math.max(...nodes.map((n) => n.column)) + 1;

    sides.push({
      side,
      title: doubleElimination ? sideName(side) : null,
      columns: Array.from({ length: columnCount }, (_, i) => columns.get(i) ?? ""),
      rowCount: Math.max(...nodes.map((n) => Math.floor(n.row))) + 1,
      nodes,
      edges: tree.flatMap((n) => n.feeders.map((from) => ({ from, to: n.key }))),
    });
  }
  return { sides };
}

const noPositions: ReadonlySet<string> = new Set();

/** The node a winner source is drawn coming from. Losers drop in from another side, so no line. */
const sourceKey = (source: MatchSource): string[] =>
  source.kind === "winner" ? [positionKey(source.of)] : [];

function matchEntry(
  state: MatchState | null,
  projection: ProjectedMatch | null,
  source: MatchSource,
  which: "A" | "B",
  resolve: (source: MatchSource) => number | null,
  participant: (seed: number | null) => BracketParticipant | null,
  placeholder: (source: MatchSource) => string | null,
): EntryView {
  // A Match that exists is the truth. One that doesn't yet is filled from its sources.
  let seed = state ? (which === "A" ? state.participantA : state.participantB) : resolve(source);
  // A projection fills only what isn't known yet.
  let projected = false;
  if (projection && seed === null) {
    seed = which === "A" ? projection.participantA : projection.participantB;
    projected = true;
  } else if (projection) {
    projected = which === "A" ? projection.projectedA : projection.projectedB;
  }
  const result = state?.result ?? null;
  let score: string | null = null;
  if (result?.outcome === "played") score = String(which === "A" ? result.scoreA : result.scoreB);
  else if (result?.outcome === "dq" && seed !== null && result.dq === seed) score = "DQ";
  return {
    participant: participant(seed),
    placeholder: seed === null ? placeholder(source) : null,
    score,
    winner: seed !== null && result?.winner === seed,
    ...(projected && { projected }),
    ...(projection && seed === projection.winner && { projectedWinner: true }),
  };
}
