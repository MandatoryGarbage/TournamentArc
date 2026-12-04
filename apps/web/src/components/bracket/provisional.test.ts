import { describe, expect, it } from "vitest";
import { Played, W, layoutFor } from "./fixtures";
import { positionKey } from "./section";
import { bracketView, type NodeView } from "./view";

// Offline reporting (ui-core §6.9): Matches decided by Queued reports are Provisional. They are
// flagged, and never fill a Qualifier slot.

const matchNodes = (view: ReturnType<typeof bracketView>) =>
  view.sides
    .flatMap((s) => s.nodes)
    .filter((n): n is Extract<NodeView, { kind: "match" }> => n.kind === "match");

describe("bracketView with Provisional Matches", () => {
  const twoStages = [
    { cut: 2, pools: 1, firstTo: 2 },
    { cut: null, pools: 1, firstTo: 2 },
  ];
  const layout = layoutFor("singleElimination", 4, twoStages);
  // Both Round 1 Matches and the Final of Pool 1 decided, as queued reports would.
  const played = new Played(layout).start().win(W(1, 1), "A").win(W(1, 2), "A");
  const section = { kind: "pool", stage: 1, pool: 1 } as const;

  it("flags the Provisional Matches and nothing else", () => {
    const data = { ...played.data(), provisional: new Set([positionKey(W(1, 1))]) };
    const nodes = matchNodes(bracketView(data, section));
    expect(nodes.filter((n) => n.provisional).map((n) => positionKey(n.position))).toEqual([
      positionKey(W(1, 1)),
    ]);
  });

  it("is unchanged without any", () => {
    const plain = bracketView(played.data(), section);
    const empty = bracketView({ ...played.data(), provisional: new Set() }, section);
    expect(empty).toEqual(plain);
  });

  it("fills Qualifier slots from confirmed results only", () => {
    const qualifiers = (provisional: string[]) =>
      bracketView({ ...played.data(), provisional: new Set(provisional) }, section)
        .sides.flatMap((s) => s.nodes)
        .filter((n) => n.kind === "qualifier")
        .map((n) => (n.kind === "qualifier" ? n.entry.participant : null));

    // The winners of Round 1 are the Qualifiers when confirmed...
    const confirmed = qualifiers([]);
    expect(confirmed.some((p) => p !== null)).toBe(true);
    // ...and not drawn while the Matches that decide them are Provisional.
    expect(qualifiers([positionKey(W(1, 1)), positionKey(W(1, 2))]).every((p) => p === null)).toBe(true);
  });
});
