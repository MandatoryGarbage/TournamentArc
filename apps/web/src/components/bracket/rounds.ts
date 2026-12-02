import type { NodeView, SideView } from "./view";

// Splits a side of the Bracket view into the pages Round-by-Round shows, one per column of the tree,
// so both views draw exactly the same boxes. Pure, so it's unit-tested apart from React.

/** One page of Round-by-Round: a Round (or Grand Finals, the Reset, or the Qualifier slots). */
export interface RoundPage {
  /** The tree's column heading: "Round 2", "Winners Semis", "Grand Finals", "Grand Finals Reset" or "Qualifiers". */
  heading: string;
  /** Top to bottom, in the tree's order. */
  nodes: NodeView[];
}

/** A side's pages, left to right as in the tree. Columns with nothing in them are left out. */
export function roundPages(side: SideView): RoundPage[] {
  return side.columns.flatMap((heading, column) => {
    const nodes = side.nodes.filter((n) => n.column === column).sort((a, b) => a.row - b.row);
    return nodes.length > 0 ? [{ heading, nodes }] : [];
  });
}

/**
 * The page to open first: the earliest one with a Match still to finish, so a running Tournament
 * opens on what's being played. The first page when nothing is decided yet, and the last once every
 * Match is Completed.
 */
export function startingPage(pages: readonly RoundPage[]): number {
  const open = pages.findIndex((p) => p.nodes.some((n) => n.kind === "match" && n.status !== "completed"));
  return open === -1 ? Math.max(0, pages.length - 1) : open;
}
