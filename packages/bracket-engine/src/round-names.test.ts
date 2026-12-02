import { describe, expect, it } from "vitest";
import { roundName, type RoundNaming } from "./round-names";
import { bracketSize } from "./seeding";
import type { Format } from "./stages";

/** Every Round's label for `participants`, Winners Bracket, then Losers Bracket, then Grand Finals. */
function names(format: Format, participants: number, nameRoundsFrom = 8) {
  const size = bracketSize(participants);
  const naming: RoundNaming = { format, size, nameRoundsFrom };
  const rounds = Math.log2(size);
  const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  return {
    winners: range(rounds).map((round) => roundName(naming, { side: "winners", round })),
    losers:
      format === "doubleElimination"
        ? range(2 * (rounds - 1)).map((round) => roundName(naming, { side: "losers", round }))
        : [],
  };
}

describe("roundName, Double Elimination", () => {
  it("names the Top 8 Rounds of 16 Participants by default", () => {
    expect(names("doubleElimination", 16)).toEqual({
      winners: ["Round 1", "Round 2", "Winners Semis", "Winners Finals"],
      losers: [
        "Losers Round 1",
        "Losers Round 2",
        "Losers Top 8",
        "Losers Quarters",
        "Losers Semis",
        "Losers Finals",
      ],
    });
  });

  it("names Top 16 Rounds with Name Rounds from Top 16", () => {
    expect(names("doubleElimination", 16, 16)).toEqual({
      winners: ["Round 1", "Winners Top 16", "Winners Semis", "Winners Finals"],
      losers: [
        "Losers Top 16",
        "Losers Top 12",
        "Losers Top 8",
        "Losers Quarters",
        "Losers Semis",
        "Losers Finals",
      ],
    });
  });

  it("numbers every Round when naming is Off", () => {
    expect(names("doubleElimination", 16, 0)).toEqual({
      winners: ["Round 1", "Round 2", "Round 3", "Round 4"],
      losers: range(6).map((r) => `Losers Round ${r}`),
    });
  });

  it("names 8 Participants", () => {
    expect(names("doubleElimination", 8)).toEqual({
      winners: ["Round 1", "Winners Semis", "Winners Finals"],
      losers: ["Losers Top 8", "Losers Quarters", "Losers Semis", "Losers Finals"],
    });
  });

  it("names 8 Participants the same with Top 16 or Top 32: Round 1 isn't Winners Top 16", () => {
    expect(names("doubleElimination", 8, 32)).toEqual(names("doubleElimination", 8));
  });

  it("names 12 Participants as the 16-slot Bracket they're in", () => {
    expect(names("doubleElimination", 12)).toEqual(names("doubleElimination", 16));
    expect(names("doubleElimination", 12, 16)).toEqual(names("doubleElimination", 16, 16));
  });

  it("names 24 and 32 Participants with Top 32", () => {
    const expected = {
      winners: ["Round 1", "Winners Top 32", "Winners Top 16", "Winners Semis", "Winners Finals"],
      losers: [
        "Losers Top 32",
        "Losers Top 24",
        "Losers Top 16",
        "Losers Top 12",
        "Losers Top 8",
        "Losers Quarters",
        "Losers Semis",
        "Losers Finals",
      ],
    };
    expect(names("doubleElimination", 32, 32)).toEqual(expected);
    expect(names("doubleElimination", 24, 32)).toEqual(expected);
  });

  it("numbers the Rounds before Top 8 for 32 Participants by default", () => {
    expect(names("doubleElimination", 32)).toEqual({
      winners: ["Round 1", "Round 2", "Round 3", "Winners Semis", "Winners Finals"],
      losers: [
        "Losers Round 1",
        "Losers Round 2",
        "Losers Round 3",
        "Losers Round 4",
        "Losers Top 8",
        "Losers Quarters",
        "Losers Semis",
        "Losers Finals",
      ],
    });
  });

  it("names the smallest Brackets", () => {
    expect(names("doubleElimination", 4)).toEqual({
      winners: ["Winners Semis", "Winners Finals"],
      losers: ["Losers Semis", "Losers Finals"],
    });
    expect(names("doubleElimination", 2)).toEqual({ winners: ["Winners Finals"], losers: [] });
  });

  it("always names Grand Finals and its Reset, even when naming is Off", () => {
    const naming: RoundNaming = { format: "doubleElimination", size: 16, nameRoundsFrom: 0 };
    expect(roundName(naming, { side: "grandFinals", round: 1 })).toBe("Grand Finals");
    expect(roundName(naming, { side: "grandFinals", round: 2 })).toBe("Grand Finals Reset");
  });

  it("drops the Losers prefix from a numbered Round's column heading", () => {
    const naming: RoundNaming = { format: "doubleElimination", size: 16, nameRoundsFrom: 8 };
    expect(roundName(naming, { side: "losers", round: 2 }, "heading")).toBe("Round 2");
    expect(roundName(naming, { side: "losers", round: 3 }, "heading")).toBe("Losers Top 8");
  });
});

describe("roundName, Single Elimination", () => {
  it("names Quarters, Semis and Finals by default", () => {
    expect(names("singleElimination", 16).winners).toEqual(["Round 1", "Quarters", "Semis", "Finals"]);
    expect(names("singleElimination", 8).winners).toEqual(["Quarters", "Semis", "Finals"]);
    expect(names("singleElimination", 12).winners).toEqual(["Round 1", "Quarters", "Semis", "Finals"]);
  });

  it("names Top 16 and Top 32 within the setting", () => {
    expect(names("singleElimination", 32, 32).winners).toEqual([
      "Top 32",
      "Top 16",
      "Quarters",
      "Semis",
      "Finals",
    ]);
    expect(names("singleElimination", 24, 16).winners).toEqual([
      "Round 1",
      "Top 16",
      "Quarters",
      "Semis",
      "Finals",
    ]);
  });

  it("numbers every Round when naming is Off", () => {
    expect(names("singleElimination", 8, 0).winners).toEqual(["Round 1", "Round 2", "Round 3"]);
  });
});

function range(n: number) {
  return Array.from({ length: n }, (_, i) => i + 1);
}

describe("custom Round names", () => {
  const naming: RoundNaming = {
    format: "doubleElimination",
    size: 16,
    nameRoundsFrom: 8,
    custom: { "winners:1": "Pools Opener", "winners:3": "Top 8 Opener", "grandFinals:1": "The Big One" },
  };

  it("replaces generated names, numbered or named, and Grand Finals", () => {
    expect(roundName(naming, { side: "winners", round: 1 })).toBe("Pools Opener");
    expect(roundName(naming, { side: "winners", round: 1 }, "heading")).toBe("Pools Opener");
    expect(roundName(naming, { side: "winners", round: 3 })).toBe("Top 8 Opener");
    expect(roundName(naming, { side: "grandFinals", round: 1 })).toBe("The Big One");
  });

  it("leaves other Rounds on their generated names", () => {
    expect(roundName(naming, { side: "winners", round: 2 })).toBe("Round 2");
    expect(roundName(naming, { side: "winners", round: 4 })).toBe("Winners Finals");
    expect(roundName(naming, { side: "grandFinals", round: 2 })).toBe("Grand Finals Reset");
  });

  it("applies with Name Rounds from set to Off", () => {
    expect(roundName({ ...naming, nameRoundsFrom: 0 }, { side: "winners", round: 3 })).toBe("Top 8 Opener");
  });
});
