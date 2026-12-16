import { describe, expect, it } from "vitest";
import {
  poolStandings,
  validTieBreakers,
  type StandingsMatch,
  type TieBreaker,
} from "./round-robin-standings";

/** A played Match: `a` and `b` are the Participants, the Score is `a`'s Games then `b`'s. */
const played = (a: number, b: number, scoreA: number, scoreB: number): StandingsMatch => ({
  participantA: a,
  participantB: b,
  status: "completed",
  result: { winner: scoreA > scoreB ? a : b, scoreA, scoreB },
});
const dqLoss = (a: number, b: number, dq: number): StandingsMatch => ({
  participantA: a,
  participantB: b,
  status: "completed",
  result: { winner: dq === a ? b : a },
});

const order = (rows: ReturnType<typeof poolStandings>) => rows.map((r) => r.seed);
const reasons = (rows: ReturnType<typeof poolStandings>) => rows.map((r) => r.decidedBy);

describe("poolStandings: counting", () => {
  it("counts Matches and Games for confirmed results only", () => {
    const rows = poolStandings(
      [1, 2, 3],
      [
        played(1, 2, 2, 1),
        { participantA: 1, participantB: 3, status: "ready", result: null },
        { participantA: 2, participantB: 3, status: "inProgress", result: null },
      ],
    );
    expect(rows[0]).toMatchObject({
      seed: 1,
      matchesWon: 1,
      matchesLost: 0,
      gamesWon: 2,
      gamesLost: 1,
      gameDifference: 1,
    });
    expect(rows.find((r) => r.seed === 2)).toMatchObject({ matchesLost: 1, gamesWon: 1, gamesLost: 2 });
    expect(rows.find((r) => r.seed === 3)).toMatchObject({ matchesWon: 0, matchesLost: 0, gamesWon: 0 });
  });

  it("ignores a result that isn't Completed", () => {
    const rows = poolStandings(
      [1, 2],
      [
        {
          participantA: 1,
          participantB: 2,
          status: "inProgress",
          result: { winner: 2, scoreA: 0, scoreB: 2 },
        },
      ],
    );
    expect(rows.map((r) => r.matchesWon)).toEqual([0, 0]);
  });

  it("counts a DQ as a Match won and lost with no Games", () => {
    const rows = poolStandings([1, 2, 3], [dqLoss(1, 2, 1), played(2, 3, 2, 0)]);
    const two = rows.find((r) => r.seed === 2)!;
    expect(two).toMatchObject({ matchesWon: 2, matchesLost: 0, gamesWon: 2, gamesLost: 0 });
    const one = rows.find((r) => r.seed === 1)!;
    expect(one).toMatchObject({
      matchesWon: 0,
      matchesLost: 1,
      gamesWon: 0,
      gamesLost: 0,
      gameDifference: 0,
    });
  });

  it("orders by Matches won and numbers positions from 1", () => {
    const rows = poolStandings([1, 2, 3], [played(3, 1, 2, 0), played(3, 2, 2, 0), played(2, 1, 2, 0)]);
    expect(order(rows)).toEqual([3, 2, 1]);
    expect(rows.map((r) => r.position)).toEqual([1, 2, 3]);
    expect(rows.map((r) => r.tied)).toEqual([false, false, false]);
    expect(reasons(rows)).toEqual([null, null, null]);
  });

  it("starts with everyone level, decided by Seed", () => {
    const rows = poolStandings([30, 10, 20], []);
    expect(order(rows)).toEqual([10, 20, 30]);
    expect(reasons(rows)).toEqual(["seed", "seed", "seed"]);
    expect(rows.every((r) => r.tied)).toBe(true);
  });
});

describe("poolStandings: two-way ties", () => {
  it("breaks it by Head-to-head", () => {
    // 4 beats everyone but 1... Seeds 2 and 3 have one win each and 3 beat 2.
    const rows = poolStandings(
      [1, 2, 3, 4],
      [played(2, 1, 2, 0), played(3, 2, 2, 1), played(4, 2, 2, 0), played(4, 3, 2, 0)],
    );
    expect(order(rows)).toEqual([4, 3, 2, 1]);
    expect(rows.find((r) => r.seed === 3)).toMatchObject({ tied: true, decidedBy: "headToHead" });
    expect(rows.find((r) => r.seed === 2)).toMatchObject({ tied: true, decidedBy: "headToHead" });
    expect(rows.find((r) => r.seed === 4)).toMatchObject({ tied: false, decidedBy: null });
  });

  it("breaks it by Game difference when they haven't met", () => {
    const rows = poolStandings([1, 2, 3], [played(2, 1, 2, 0), played(3, 1, 2, 1)]);
    expect(order(rows)).toEqual([2, 3, 1]);
    expect(reasons(rows)).toEqual(["gameDifference", "gameDifference", null]);
  });

  it("breaks it by Games won when Game difference is level", () => {
    // First To 3. 2 beat 1 3-0 and lost to 4 0-3: gw 3, gl 3. 3 beat 1 3-1 and lost to 4 1-3... gd 0 but gw 4.
    const rows = poolStandings(
      [1, 2, 3, 4],
      [played(2, 1, 3, 0), played(2, 4, 0, 3), played(3, 1, 3, 1), played(3, 4, 1, 3)],
    );
    expect(rows.find((r) => r.seed === 2)).toMatchObject({ gameDifference: 0, gamesWon: 3 });
    expect(rows.find((r) => r.seed === 3)).toMatchObject({ gameDifference: 0, gamesWon: 4 });
    expect(order(rows).slice(0, 3)).toEqual([4, 3, 2]);
    expect(rows.find((r) => r.seed === 3)!.decidedBy).toBe("gamesWon");
  });

  it("breaks it by Seed when nothing else does", () => {
    const rows = poolStandings([1, 2, 3], [played(2, 1, 2, 0), played(3, 1, 2, 0)]);
    expect(order(rows)).toEqual([2, 3, 1]);
    expect(rows.find((r) => r.seed === 2)).toMatchObject({ tied: true, decidedBy: "seed" });
    expect(rows.find((r) => r.seed === 3)).toMatchObject({ tied: true, decidedBy: "seed" });
  });

  it("follows the Admin's order of Tie-breakers", () => {
    // 1, 2 and 3 have one win each. Head-to-head puts 3 (who beat 2) above 2, but 2's Game
    // difference (+2) is better than 3's (-2).
    const matches = [played(2, 3, 2, 3), played(1, 3, 3, 0), played(2, 4, 3, 0)];
    const byHeadToHead = poolStandings([1, 2, 3, 4], matches);
    expect(order(byHeadToHead)).toEqual([1, 3, 2, 4]);
    const byGameDifference = poolStandings([1, 2, 3, 4], matches, ["gameDifference", "seed"]);
    expect(order(byGameDifference)).toEqual([1, 2, 3, 4]);
    expect(reasons(byGameDifference).slice(0, 3)).toEqual([
      "gameDifference",
      "gameDifference",
      "gameDifference",
    ]);
  });
});

describe("poolStandings: three-way ties", () => {
  it("breaks it by Head-to-head, one Participant at a time", () => {
    // 1, 2 and 3 all have 2 wins. Among them 3 beat 1 and 2, and 2 beat 1.
    const rows = poolStandings(
      [1, 2, 3, 4, 5],
      [
        played(3, 1, 2, 0),
        played(3, 2, 2, 0),
        played(2, 1, 2, 0),
        played(1, 4, 2, 0),
        played(1, 5, 2, 0),
        played(2, 4, 2, 0),
        played(4, 3, 2, 0),
        played(5, 3, 2, 0),
      ],
    );
    // 3: 2 wins in group, 0 outside -> lost to 4 and 5. Totals: 1: 2, 2: 2, 3: 2, 4: 1, 5: 1.
    expect(order(rows).slice(0, 3)).toEqual([3, 2, 1]);
    expect(reasons(rows).slice(0, 3)).toEqual(["headToHead", "headToHead", "headToHead"]);
  });

  it("breaks it by Game difference, restarting the pair that is still tied", () => {
    // Circular among 1, 2, 3 (Head-to-head level), all beat 4. First To 3.
    const rows = poolStandings(
      [1, 2, 3, 4],
      [
        played(1, 2, 3, 0),
        played(2, 3, 3, 1),
        played(3, 1, 3, 2),
        played(1, 4, 3, 0),
        played(2, 4, 3, 0),
        played(3, 4, 3, 0),
      ],
    );
    // Game difference: 1 is +5, 2 and 3 are +2, so 2 and 3 start again from Head-to-head, which 2 won.
    expect(order(rows)).toEqual([1, 2, 3, 4]);
    expect(reasons(rows)).toEqual(["gameDifference", "headToHead", "headToHead", null]);
    // With Game difference first, the pair starts again from it, stays tied, and falls to Seed.
    const gdFirst = poolStandings(
      [1, 2, 3, 4],
      [
        played(1, 2, 3, 0),
        played(2, 3, 3, 1),
        played(3, 1, 3, 2),
        played(1, 4, 3, 0),
        played(2, 4, 3, 0),
        played(3, 4, 3, 0),
      ],
      ["gameDifference", "seed"],
    );
    expect(order(gdFirst)).toEqual([1, 2, 3, 4]);
    expect(reasons(gdFirst)).toEqual(["gameDifference", "seed", "seed", null]);
  });

  it("breaks it by Games won", () => {
    const rows = poolStandings(
      [1, 2, 3, 4],
      [
        played(1, 2, 3, 0),
        played(2, 3, 3, 1),
        played(3, 1, 3, 2),
        played(1, 4, 3, 0),
        played(2, 4, 3, 0),
        played(3, 4, 3, 0),
      ],
      ["gamesWon", "seed"],
    );
    // Games won: 1 has 3+2+3 = 8, 3 has 1+3+3 = 7, 2 has 0+3+3 = 6.
    expect(order(rows)).toEqual([1, 3, 2, 4]);
    expect(reasons(rows).slice(0, 3)).toEqual(["gamesWon", "gamesWon", "gamesWon"]);
  });

  it("breaks it by Seed when everything is level", () => {
    const rows = poolStandings([1, 2, 3], [played(1, 2, 3, 0), played(2, 3, 3, 0), played(3, 1, 3, 0)]);
    expect(order(rows)).toEqual([1, 2, 3]);
    expect(reasons(rows)).toEqual(["seed", "seed", "seed"]);
  });

  it("falls through a circular three-way Head-to-head to Seed, whatever the Scores", () => {
    const rows = poolStandings(
      [1, 2, 3],
      [played(1, 2, 3, 0), played(2, 3, 3, 0), played(3, 1, 3, 2)],
      ["headToHead", "seed"],
    );
    expect(order(rows)).toEqual([1, 2, 3]);
    expect(reasons(rows)).toEqual(["seed", "seed", "seed"]);
  });

  it("restarts a smaller group from the first Tie-breaker with only its members", () => {
    // 1, 2, 3, 4 level on 2 wins. Overall Head-to-head among all four is level; Game difference
    // puts 4 ahead; the remaining 1, 2, 3 restart from Head-to-head, where 3 beat 1 and 2 ... see below.
    const rows = poolStandings(
      [1, 2, 3, 4, 5],
      [
        // Among 1-4: 1>2, 2>3, 3>1 (a triangle) and 4 beat nobody of them... 4 has outside wins.
        played(1, 2, 2, 0),
        played(2, 3, 2, 0),
        played(3, 1, 2, 0),
        played(5, 4, 0, 2), // 4 beats 5
        played(4, 1, 2, 1), // 4 beats 1
        played(5, 1, 0, 2), // 1 beats 5
        played(2, 5, 2, 0), // 2 beats 5
        played(3, 5, 2, 0), // 3 beats 5
        played(4, 2, 0, 2), // 2 beats 4
        played(4, 3, 0, 2), // 3 beats 4
      ],
    );
    // Wins: 1: 2 (2, 5), 2: 3 (3, 5, 4), 3: 3 (1, 5, 4), 4: 2 (5, 1), 5: 0.
    expect(rows.map((r) => r.matchesWon)).toEqual([3, 3, 2, 2, 0].sort((a, b) => b - a));
    // 2 and 3 are level on 3 wins and haven't... 2 beat 3, so Head-to-head puts 2 first.
    expect(order(rows).slice(0, 2)).toEqual([2, 3]);
    expect(reasons(rows).slice(0, 2)).toEqual(["headToHead", "headToHead"]);
  });
});

describe("poolStandings: Participants DQ'd from the Tournament", () => {
  it("ranks them below everyone who wasn't, whatever their Matches won", () => {
    const rows = poolStandings(
      [1, 2, 3],
      [played(1, 2, 2, 0), played(1, 3, 2, 0), played(2, 3, 2, 0)],
      undefined,
      [1],
    );
    expect(order(rows)).toEqual([2, 3, 1]);
    expect(rows.map((r) => r.dqFromTournament)).toEqual([false, false, true]);
    // Their results stand.
    expect(rows[2]).toMatchObject({ seed: 1, matchesWon: 2 });
  });

  it("orders several of them among themselves by the same rules", () => {
    const rows = poolStandings(
      [1, 2, 3, 4],
      [
        played(1, 2, 2, 0),
        played(1, 3, 2, 0),
        played(1, 4, 2, 0),
        played(2, 3, 2, 0),
        played(2, 4, 2, 0),
        played(3, 4, 2, 0),
      ],
      undefined,
      [1, 2],
    );
    expect(order(rows)).toEqual([3, 4, 1, 2]);
    expect(rows.slice(2).map((r) => r.dqFromTournament)).toEqual([true, true]);
  });

  it("ties DQ'd Participants only with each other", () => {
    const rows = poolStandings([1, 2, 3], [], undefined, [2]);
    expect(order(rows)).toEqual([1, 3, 2]);
    expect(rows.map((r) => r.tied)).toEqual([true, true, false]);
  });

  it("counts DQ wins as wins with no Games when ranking", () => {
    // 2 beat 1 by DQ and 3 won on Score: level on 1 win each, so Game difference separates them.
    const rows = poolStandings([1, 2, 3, 4], [dqLoss(1, 2, 1), played(3, 4, 2, 1)]);
    expect(rows.find((r) => r.seed === 2)).toMatchObject({ matchesWon: 1, gamesWon: 0, gameDifference: 0 });
    expect(order(rows).slice(0, 2)).toEqual([3, 2]);
    expect(rows[0]!.decidedBy).toBe("gameDifference");
  });
});

describe("validTieBreakers", () => {
  it("accepts any order of the chosen Tie-breakers, ending in Seed", () => {
    expect(validTieBreakers(["seed"])).toBe(true);
    expect(validTieBreakers(["gamesWon", "headToHead", "seed"])).toBe(true);
    expect(validTieBreakers(["headToHead", "gameDifference", "gamesWon", "seed"])).toBe(true);
  });

  it("rejects a list without Seed last, with repeats or with unknown entries", () => {
    const bad: TieBreaker[][] = [
      [],
      ["headToHead"],
      ["seed", "headToHead"],
      ["headToHead", "headToHead", "seed"],
      ["seed", "seed"],
    ];
    for (const list of bad) expect(validTieBreakers(list)).toBe(false);
    expect(validTieBreakers(["nonsense", "seed"])).toBe(false);
  });
});
