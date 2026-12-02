import { describe, expect, it } from "vitest";
import { scoreProblem, tapGames } from "./score";

const empty = { A: null, B: null };

describe("tapGames", () => {
  it("fills an empty other side with 0 when First To is tapped", () => {
    expect(tapGames(empty, "A", 2, 2)).toEqual({ A: 2, B: 0 });
    expect(tapGames(empty, "B", 3, 3)).toEqual({ A: 0, B: 3 });
  });

  it("keeps a loser's count already entered", () => {
    expect(tapGames({ A: null, B: 1 }, "A", 3, 3)).toEqual({ A: 3, B: 1 });
    expect(tapGames({ A: 0, B: 2 }, "A", 3, 3)).toEqual({ A: 3, B: 2 });
  });

  it("drops the other side to 0 when it also had First To", () => {
    expect(tapGames({ A: 1, B: 3 }, "A", 3, 3)).toEqual({ A: 3, B: 0 });
  });

  it("just sets that side for a number lower than First To", () => {
    expect(tapGames(empty, "A", 1, 3)).toEqual({ A: 1, B: null });
    expect(tapGames({ A: 3, B: 0 }, "B", 2, 3)).toEqual({ A: 3, B: 2 });
    expect(tapGames({ A: 3, B: 0 }, "A", 1, 3)).toEqual({ A: 1, B: 0 });
  });
});

describe("scoreProblem", () => {
  it("accepts the winner on exactly First To and the loser fewer, either side", () => {
    expect(scoreProblem(2, 0, 2)).toBeNull();
    expect(scoreProblem(1, 3, 3)).toBeNull();
    expect(scoreProblem(3, 2, 3)).toBeNull();
  });

  it("refuses a Score with no winner", () => {
    expect(scoreProblem(null, null, 3)).toBe("The winner needs exactly 3 Games");
    expect(scoreProblem(2, 1, 3)).toBe("The winner needs exactly 3 Games");
  });

  it("refuses a missing loser's count or two winners", () => {
    expect(scoreProblem(3, null, 3)).toBe("Enter the loser's Games");
    expect(scoreProblem(3, 3, 3)).toBe("Only one side can win");
  });
});
