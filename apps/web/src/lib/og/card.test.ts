import type { BracketData } from "@/components/bracket/types";
import type { RoundRobinData } from "@/components/round-robin/model";
import { roundRobinAt } from "@/lib/page-segments";
import { legacyPage } from "@/test/legacy-page";
import { describe, expect, it } from "vitest";
import type { PageMatch, PagePlacement, PageStage, TournamentPage } from "@/server/tournament-page";
import {
  cardPath,
  cardVersion,
  maxMatchVersion,
  participantsStillIn,
  recentResults,
  selectCard,
  type Card,
} from "./card";
import { fitText, renderable } from "./font-coverage";
import { played, roundRobinData } from "@/components/round-robin/fixtures";

const participant = (id: string, name = id) => ({ participantId: id, entryName: name, seed: 1 });

function match(id: string, over: Partial<PageMatch> = {}): PageMatch {
  return {
    matchId: id,
    version: 1,
    stageId: "s1",
    poolId: "p1",
    bracketId: "s1",
    position: { side: "winners", round: 1, position: 1 },
    side: "WINNERS",
    round: 1,
    status: "COMPLETED",
    firstTo: 2,
    participantA: participant("a", "Alpha"),
    participantB: participant("b", "Bravo"),
    result: { outcome: "PLAYED", winnerId: "a", scoreA: 2, scoreB: 1 },
    ...over,
  };
}

const stage = (over: Partial<PageStage> = {}): PageStage =>
  ({
    stageId: "s1",
    name: "Bracket",
    slug: "bracket",
    number: 1,
    status: "STARTED",
    cut: null,
    pools: [],
    ...over,
  }) as PageStage;

type Legacy = { bracket?: BracketData | null; roundRobin?: RoundRobinData | null };

function page(over: Partial<TournamentPage> & Legacy = {}): TournamentPage {
  return legacyPage({
    format: "SINGLE_ELIMINATION",
    tournamentId: "t1",
    name: "Weekly #12",
    title: { titleId: "x", name: "Tekken 8" },
    eventName: null,
    status: "STARTED",
    schedule: null,
    stages: [stage()],
    participants: ["a", "b", "c", "d"].map((id) => ({
      participantId: id,
      playerId: id,
      entryName: id,
      seed: 1,
      dqFromTournament: false,
    })),
    matches: [],
    placements: [],
    ...over,
  } as never);
}

const placement = (id: string, number: number): PagePlacement => ({
  participantId: id,
  entryName: id.toUpperCase(),
  seed: number,
  number,
  byDq: false,
});

describe("selectCard", () => {
  it("before the start: name, Title, start in the venue's zone and the Participant count", () => {
    const card = selectCard(
      page({
        status: "DRAFT",
        schedule: {
          startsAt: "2027-03-13T19:00:00.000Z",
          timeZone: "America/New_York",
        } as TournamentPage["schedule"],
      }),
      null,
      null,
    );
    expect(card).toMatchObject({ name: "Weekly #12", title: "Tekken 8", context: null });
    expect(card.body).toEqual({ kind: "upcoming", start: "Sat, Mar 13 · 2:00 PM EST", participants: 4 });
  });

  it("before the start with no start time set: no start", () => {
    expect(selectCard(page({ status: "DRAFT" }), null, null).body).toMatchObject({
      kind: "upcoming",
      start: null,
    });
  });

  it("running: the current Stage, the last three Completed Matches and who's still in", () => {
    const matches = [match("m1"), match("m2"), match("m3"), match("m4")];
    const completedAt = new Map([
      ["m1", 4],
      ["m2", 1],
      ["m3", 3],
      ["m4", 2],
    ]);
    const card = selectCard(
      page({
        stages: [stage({ name: "Pools", status: "COMPLETED" }), stage({ name: "Top 8", status: "STARTED" })],
        matches,
        placements: [placement("c", 9)],
      }),
      null,
      null,
      completedAt,
    );
    expect(card.body).toMatchObject({ kind: "running", stage: "Top 8", stillIn: 3, participants: 4 });
    if (card.body.kind !== "running") throw new Error();
    expect(card.body.recent).toHaveLength(3);
    expect(card.body.recent[0]).toMatchObject({
      a: { name: "Alpha", score: 2, won: true },
      b: { name: "Bravo", score: 1, won: false },
    });
  });

  it("completed: the top three Placements, in order", () => {
    const card = selectCard(
      page({
        status: "COMPLETED",
        placements: [placement("d", 5), placement("c", 3), placement("a", 1), placement("b", 2)],
      }),
      null,
      null,
    );
    expect(card.body).toEqual({
      kind: "completed",
      podium: [
        { place: 1, name: "A" },
        { place: 2, name: "B" },
        { place: 3, name: "C" },
      ],
    });
  });

  it("names the Stage on a Stage page, and shows the Draft card while that Stage hasn't started", () => {
    const draft = stage({ name: "Top 8", status: "DRAFT" });
    const card = selectCard(page({ stages: [draft] }), draft, null);
    expect(card.context).toBe("Top 8");
    expect(card.body.kind).toBe("upcoming");
  });

  it("summarises a Stage with several Pools instead of drawing one", () => {
    const pools = [
      { poolId: "p1", number: 1, label: null },
      { poolId: "p2", number: 2, label: null },
    ] as PageStage["pools"];
    const started = stage({ name: "Pools", pools });
    const withBracket = page({ stages: [started], bracket: {} as BracketData });
    expect(selectCard(withBracket, started, null).body).toEqual({
      kind: "stage",
      status: "Started",
      pools: 2,
      participants: 4,
    });
  });

  it("truncates long names and swaps what the fonts can't draw", () => {
    const card = selectCard(page({ name: "x".repeat(100), status: "DRAFT" }), null, null);
    expect(Array.from(card.name)).toHaveLength(60);
    expect(card.name.endsWith("\u2026")).toBe(true);
    expect(renderable("Ace \ud83d\udd25 \u30a8\u30fc\u30b9 \u0416\u03a9")).toBe(
      "Ace ? \u30a8\u30fc\u30b9 \u0416\u03a9",
    );
    expect(fitText("\ud83d\udd25\ud83d\udd25", 5)).toBe("?");
  });
});

describe("recentResults and participantsStillIn", () => {
  it("shows a DQ as a DQ, not a Score, and leaves out Matches that aren't decided", () => {
    const dq = match("dq", {
      result: { outcome: "DQ", winnerId: "a", dqParticipantId: "b" },
    });
    const pending = match("p", { status: "PENDING", result: null, participantB: null });
    const results = recentResults(page({ matches: [dq, pending] }), new Map());
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ a: { won: true, score: null }, b: { dq: true, score: null } });
  });

  it("doesn't count Participants DQ'd from the Tournament or knocked out", () => {
    const p = page({ placements: [placement("a", 1), placement("b", 5)] });
    p.participants[2]!.dqFromTournament = true;
    expect(participantsStillIn(p)).toBe(2);
  });
});

describe("maxMatchVersion", () => {
  const matches = [
    match("m1", { version: 3 }),
    match("m2", { version: 7, poolId: "p2", stageId: "s2" }),
    match("m3", { version: 5, poolId: "p3", stageId: "s1" }),
  ];
  it("is the highest version in scope: the Tournament, the Stage or the Pool", () => {
    const p = page({ matches });
    const s1 = stage();
    expect(maxMatchVersion(p, null, null)).toBe(7);
    expect(maxMatchVersion(p, s1, null)).toBe(5);
    expect(maxMatchVersion(p, s1, { poolId: "p1" } as PageStage["pools"][number])).toBe(3);
    expect(maxMatchVersion(page(), null, null)).toBe(0);
  });
});

describe("cardVersion", () => {
  const card = selectCard(page({ status: "DRAFT" }), null, null);
  const input = { card, status: "DRAFT", participantCount: 4, maxMatchVersion: 0, branding: null };
  const branding = { mainColor: "#112233", accentColor: null, bannerImageId: "b1", logoImageId: null };

  it("is the same for the same picture", () => {
    expect(cardVersion(input)).toBe(cardVersion({ ...input, card: { ...card } as Card }));
    expect(cardVersion(input)).toMatch(/^[A-Za-z0-9_-]{11}$/);
  });

  it.each([
    ["status", { status: "STARTED" }],
    ["Participant count", { participantCount: 5 }],
    ["highest Match version", { maxMatchVersion: 1 }],
    ["branding", { branding }],
    ["a color", { branding: { ...branding, mainColor: "#112234" } }],
    ["an image", { branding: { ...branding, bannerImageId: "b2" } }],
    ["the content", { card: { ...card, name: "Other" } }],
  ])("changes with the %s", (_what, change) => {
    expect(cardVersion({ ...input, ...change })).not.toBe(cardVersion(input));
  });
});

describe("cardPath", () => {
  it("addresses a standalone Tournament, Stage and Pool", () => {
    expect(cardPath({ tournament: "weekly" })).toBe("/og/t/weekly");
    expect(cardPath({ tournament: "weekly", stage: "top-8", pool: "Pool A" })).toBe(
      "/og/t/weekly/top-8/Pool%20A",
    );
  });
  it("addresses a Tournament in an Event under the Event", () => {
    expect(cardPath({ event: "monthly", tournament: "sf6", stage: "bracket" })).toBe(
      "/og/e/monthly/sf6/bracket",
    );
  });
});

describe("a round robin Pool's card (round-robin spec §7.3)", () => {
  const pools = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      poolId: `p${i + 1}`,
      number: i + 1,
      label: null,
      complete: false,
      qualifierCount: null,
      qualifiers: [],
      section: { kind: "pool", stage: 1, pool: i + 1 },
    }));
  const rr = (data = roundRobinData(5, [played(1, 2), played(1, 3, 1), played(2, 3)])) =>
    page({
      format: "ROUND_ROBIN",
      roundRobin: data,
      stages: [stage({ pools: pools(data.stage.pools.length) as PageStage["pools"] })],
    });

  it("shows the top four Standings with Matches W–L, so far, instead of a mini Bracket", () => {
    const p = rr();
    const card = selectCard(p, p.stages[0]!, null);
    expect(card.body.kind).toBe("standings");
    if (card.body.kind !== "standings") return;
    expect(card.body.soFar).toBe(true);
    expect(card.body.rows).toHaveLength(4);
    expect(card.body.rows[0]).toMatchObject({ position: 1, name: "Alder", won: 2, lost: 0 });
  });

  it("is final once the Pool is complete", () => {
    const p = rr(roundRobinData(3, [played(1, 2), played(1, 3), played(2, 3)]));
    const card = selectCard(p, p.stages[0]!, p.stages[0]!.pools[0]!);
    expect(card.body).toMatchObject({ kind: "standings", soFar: false });
  });

  it("a Stage with several Pools gets the one-line summary, and one that hasn't started the Draft card", () => {
    const several = rr(roundRobinData([3, 3]));
    expect(selectCard(several, several.stages[0]!, null).body.kind).toBe("stage");
    const draft = rr();
    draft.stages[0]!.status = "DRAFT";
    expect(selectCard(draft, draft.stages[0]!, null).body.kind).toBe("upcoming");
  });

  it("changes its version with the results", () => {
    const version = (p: TournamentPage) => {
      const s = p.stages[0]!;
      return cardVersion({
        card: selectCard(p, s, null),
        status: s.status,
        participantCount: 5,
        maxMatchVersion: maxMatchVersion(p, s, null),
        branding: null,
      });
    };
    const before = rr();
    const after = rr(roundRobinData(5, [played(1, 2), played(1, 3, 1), played(2, 3), played(4, 1)]));
    roundRobinAt(after)!.matches.forEach((m) => (m.version += m.status === "completed" ? 1 : 0));
    expect(version(after)).not.toBe(version(before));
  });

  it("the Tournament card's recent results include round robin Matches", () => {
    const p = rr();
    const recent = recentResults(p, new Map());
    expect(recent).toHaveLength(3);
    expect(recent[0]!.round).toMatch(/^Round \d$/);
  });
});
