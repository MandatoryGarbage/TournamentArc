import { describe, expect, it } from "vitest";
import { changedMatches, noteMatch, noteRead, readIsBehind, type MatchVersions } from "./versions";

describe("keeping the newest copy of a Match", () => {
  it("never lets an older version replace a newer one", () => {
    const seen: MatchVersions = new Map();
    expect(noteMatch(seen, { id: "m1", version: 3 })).toBe(true);
    expect(noteMatch(seen, { id: "m1", version: 2 })).toBe(false);
    expect(noteMatch(seen, { id: "m1", version: 3 })).toBe(false);
    expect(seen.get("m1")).toBe(3);
    expect(noteMatch(seen, { id: "m1", version: 4 })).toBe(true);
    expect(seen.get("m1")).toBe(4);
  });

  it("tracks each Match on its own", () => {
    const seen: MatchVersions = new Map();
    noteMatch(seen, { id: "m1", version: 5 });
    expect(noteMatch(seen, { id: "m2", version: 1 })).toBe(true);
  });

  it("ignores events older than a page read", () => {
    const seen: MatchVersions = new Map();
    noteRead(seen, [{ matchId: "m1", version: 4 }]);
    expect(noteMatch(seen, { id: "m1", version: 3 })).toBe(false);
  });

  it("notices a page read that's older than an event already seen", () => {
    const seen: MatchVersions = new Map();
    noteMatch(seen, { id: "m1", version: 5 });
    expect(readIsBehind(seen, [{ matchId: "m1", version: 4 }])).toBe(true);
    expect(readIsBehind(seen, [{ matchId: "m1", version: 5 }])).toBe(false);
    expect(readIsBehind(seen, [{ matchId: "other", version: 1 }])).toBe(false);
  });

  it("lists the Matches whose version went up, and new ones", () => {
    const before = [
      { matchId: "m1", version: 1 },
      { matchId: "m2", version: 3 },
    ];
    const after = [
      { matchId: "m1", version: 1 },
      { matchId: "m2", version: 4 },
      { matchId: "m3", version: 1 },
    ];
    expect(changedMatches(before, after).map((m) => m.matchId)).toEqual(["m2", "m3"]);
  });
});
