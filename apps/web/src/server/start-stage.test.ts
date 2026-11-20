import type { MatchSource, MatchState } from "@tournamentarc/bracket-engine";
import type { Match } from "@tournamentarc/db";
import { describe, expect, it } from "vitest";
import { loadBracket, seedMap, toMatchColumns, toMatchState } from "./bracket-state";
import { ForbiddenError, NotFoundError, StagesBlockedError, StageWarningsNotAcceptedError } from "./errors";
import { addParticipant, editParticipant, removeParticipant } from "./participants";
import { setSeeds, shuffleSeeds } from "./seeds";
import { defineStages } from "./stages";
import { startStage } from "./start-stage";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { enterParticipants, playStage, setUpTournament } from "./testing/fixtures";
import { editTournamentSettings } from "./tournaments";

type StageInput = { name: string; cut: number | null; poolCount: number; defaultFirstTo: number };

/**
 * A Draft Tournament with `count` Participants seeded in the order entered ("Player 1" is Seed 1)
 * and the given Stages. Returns the Stage ids in play order.
 */
async function setUpSeeded(options: {
  format: "SINGLE_ELIMINATION" | "DOUBLE_ELIMINATION";
  count: number;
  stages: StageInput[];
}) {
  const setup = await setUpTournament({ format: options.format });
  const { tournament, admin } = setup;
  const participants = await enterParticipants(tournament.id, options.count);
  const { stages } = await defineStages(db, admin.id, {
    tournamentId: tournament.id,
    stages: options.stages,
  });
  await setSeeds(db, admin.id, {
    tournamentId: tournament.id,
    participantIds: participants.map((p) => p.id),
  });
  return { ...setup, participants, stageIds: stages.map((s) => s.id) };
}

/** `side round.position: A v B (status)`, with Participants by Entry Name, in Bracket order. */
async function describeMatches(tournamentId: string, poolIds?: string[]): Promise<string[]> {
  const matches = await db.match.findMany({
    where: { tournamentId, ...(poolIds && { poolId: { in: poolIds } }) },
    include: { participantA: true, participantB: true },
    orderBy: [{ side: "asc" }, { round: "asc" }, { position: "asc" }],
  });
  return matches.map(
    (m) =>
      `${m.side} ${m.round}.${m.position}: ${m.participantA?.entryName ?? "?"} v ` +
      `${m.participantB?.entryName ?? "?"} (${m.status})`,
  );
}

const singleStage = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];
const poolsThenTop4 = [
  { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
  { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
];

describe("startStage", () => {
  describe("Stage 1", () => {
    it("creates every Match of the Stage, with Ready ones where both Participants are known", async () => {
      const { tournament, admin, stageIds } = await setUpSeeded({
        format: "SINGLE_ELIMINATION",
        count: 8,
        stages: singleStage,
      });

      const result = await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! });

      expect(await describeMatches(tournament.id)).toEqual([
        "WINNERS 1.1: Player 1 v Player 8 (READY)",
        "WINNERS 1.2: Player 4 v Player 5 (READY)",
        "WINNERS 1.3: Player 2 v Player 7 (READY)",
        "WINNERS 1.4: Player 3 v Player 6 (READY)",
        "WINNERS 2.1: ? v ? (PENDING)",
        "WINNERS 2.2: ? v ? (PENDING)",
        "WINNERS 3.1: ? v ? (PENDING)",
      ]);
      expect(result.matches).toHaveLength(7);
      expect(result.matches.every((m) => m.firstTo === 2 && m.version === 0)).toBe(true);
      expect(result.acceptedWarnings).toEqual([]);
      expect(result.stage).toMatchObject({ status: "STARTED", startedById: admin.id });
      expect(result.stage.startedAt).toBeInstanceOf(Date);
    });

    it("never creates a Match against a Bye: the Participant facing it moves straight on", async () => {
      // 6 Participants in an 8-slot Bracket: Seeds 1 and 2 face Byes in Winners Bracket Round 1.
      const { tournament, admin, stageIds } = await setUpSeeded({
        format: "DOUBLE_ELIMINATION",
        count: 6,
        stages: singleStage,
      });

      await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! });

      const winners = (await describeMatches(tournament.id)).filter((m) => m.startsWith("WINNERS"));
      expect(winners).toEqual([
        "WINNERS 1.2: Player 4 v Player 5 (READY)",
        "WINNERS 1.4: Player 3 v Player 6 (READY)",
        "WINNERS 2.1: Player 1 v ? (PENDING)",
        "WINNERS 2.2: Player 2 v ? (PENDING)",
        "WINNERS 3.1: ? v ? (PENDING)",
      ]);
    });

    it("puts each Match in its Pool and works out its First To", async () => {
      const { tournament, admin, stageIds } = await setUpSeeded({
        format: "SINGLE_ELIMINATION",
        count: 8,
        stages: poolsThenTop4,
      });
      const pools = await db.pool.findMany({ where: { stageId: stageIds[0]! }, orderBy: { number: "asc" } });

      await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! });

      expect(await describeMatches(tournament.id, [pools[0]!.id])).toEqual([
        "WINNERS 1.1: Player 1 v Player 8 (READY)",
        "WINNERS 1.2: Player 4 v Player 5 (READY)",
      ]);
      expect(await describeMatches(tournament.id, [pools[1]!.id])).toEqual([
        "WINNERS 1.3: Player 2 v Player 7 (READY)",
        "WINNERS 1.4: Player 3 v Player 6 (READY)",
      ]);
    });

    it("starts the Tournament, after which every setup edit is rejected", async () => {
      const { tournament, admin, participants, stageIds } = await setUpSeeded({
        format: "SINGLE_ELIMINATION",
        count: 4,
        stages: singleStage,
      });
      const id = tournament.id;

      await startStage(db, admin.id, { tournamentId: id, stageId: stageIds[0]! });

      expect(await db.tournament.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "STARTED" });
      const edits: (() => Promise<unknown>)[] = [
        () => addParticipant(db, admin.id, { tournamentId: id, player: { name: "Late" }, entryName: "Late" }),
        () =>
          editParticipant(db, admin.id, {
            tournamentId: id,
            participantId: participants[0]!.id,
            entryName: "Renamed",
          }),
        () => removeParticipant(db, admin.id, { tournamentId: id, participantId: participants[0]!.id }),
        () =>
          setSeeds(db, admin.id, {
            tournamentId: id,
            participantIds: participants.map((p) => p.id).reverse(),
          }),
        () => shuffleSeeds(db, admin.id, { tournamentId: id }),
        () => defineStages(db, admin.id, { tournamentId: id, stages: singleStage }),
        () => editTournamentSettings(db, admin.id, { tournamentId: id, name: "Renamed" }),
      ];
      for (const edit of edits) await expectRuleViolation(edit(), "TOURNAMENT_NOT_DRAFT");
    });

    it("requires every Participant to be seeded", async () => {
      const { tournament, admin } = await setUpTournament({ format: "SINGLE_ELIMINATION" });
      await enterParticipants(tournament.id, 4);
      const { stages } = await defineStages(db, admin.id, {
        tournamentId: tournament.id,
        stages: singleStage,
      });

      await expectRuleViolation(
        startStage(db, admin.id, { tournamentId: tournament.id, stageId: stages[0]!.id }),
        "PARTICIPANTS_UNSEEDED",
      );
      expect(await db.match.count({ where: { tournamentId: tournament.id } })).toBe(0);
    });

    it("rejects Stages blocked for the actual Participants", async () => {
      // A Top 4 Cut needs more than 4 Participants. Define Stages saves it, since more may register.
      const { tournament, admin, stageIds } = await setUpSeeded({
        format: "SINGLE_ELIMINATION",
        count: 4,
        stages: [
          { name: "Pools", cut: 4, poolCount: 1, defaultFirstTo: 2 },
          { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 2 },
        ],
      });

      const error = await rejectionOf(
        startStage(db, admin.id, {
          tournamentId: tournament.id,
          stageId: stageIds[0]!,
          acceptWarnings: true,
        }),
      );

      expect(error).toBeInstanceOf(StagesBlockedError);
      expect((error as StagesBlockedError).problems.map((p) => p.code)).toContain("cutTooLarge");
      expect(await db.match.count({ where: { tournamentId: tournament.id } })).toBe(0);
    });

    describe("with warnings", () => {
      // 6 Participants in 2 Pools of 3, each sending on 2: fewer than twice their Qualifiers.
      const setUp = () => setUpSeeded({ format: "SINGLE_ELIMINATION", count: 6, stages: poolsThenTop4 });

      it("refuses until the Admin accepts them, saying what they are", async () => {
        const { tournament, admin, stageIds } = await setUp();

        const error = await rejectionOf(
          startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! }),
        );

        expect(error).toBeInstanceOf(StageWarningsNotAcceptedError);
        expect(error).not.toBeInstanceOf(StagesBlockedError);
        const { warnings, rule } = error as StageWarningsNotAcceptedError;
        expect(rule).toBe("STAGE_WARNINGS_NOT_ACCEPTED");
        expect(warnings.map((w) => [w.code, w.stage, w.pool])).toEqual([
          ["poolUnderTwiceQualifiers", 1, 1],
          ["poolUnderTwiceQualifiers", 1, 2],
        ]);
        expect(await db.match.count({ where: { tournamentId: tournament.id } })).toBe(0);
        expect(await db.stage.findUniqueOrThrow({ where: { id: stageIds[0]! } })).toMatchObject({
          status: "DRAFT",
        });
      });

      it("starts once the Admin accepts them", async () => {
        const { tournament, admin, stageIds } = await setUp();

        const result = await startStage(db, admin.id, {
          tournamentId: tournament.id,
          stageId: stageIds[0]!,
          acceptWarnings: true,
        });

        expect(result.acceptedWarnings.map((w) => w.code)).toEqual([
          "poolUnderTwiceQualifiers",
          "poolUnderTwiceQualifiers",
        ]);
        expect(result.stage.status).toBe("STARTED");
      });
    });
  });

  it("rejects a Stage that has already started", async () => {
    const { tournament, admin, stageIds } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! });

    await expectRuleViolation(
      startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! }),
      "STAGE_NOT_DRAFT",
    );
    expect(await db.match.count({ where: { tournamentId: tournament.id } })).toBe(3);
  });

  describe("a later Stage", () => {
    it("can't start before the Stage before it is Completed", async () => {
      const { tournament, admin, stageIds } = await setUpSeeded({
        format: "SINGLE_ELIMINATION",
        count: 8,
        stages: poolsThenTop4,
      });
      const startStage2 = () =>
        startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[1]! });

      await expectRuleViolation(startStage2(), "PREVIOUS_STAGE_NOT_COMPLETED");
      await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! });
      await expectRuleViolation(startStage2(), "PREVIOUS_STAGE_NOT_COMPLETED");
    });

    it("starts each Qualifier in the Bracket slot they qualified into, with no re-seeding", async () => {
      const { tournament, admin, stageIds } = await setUpSeeded({
        format: "SINGLE_ELIMINATION",
        count: 8,
        stages: poolsThenTop4,
      });
      await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! });
      // Seed 5 beats Seed 4. Everyone else wins as the higher Seed.
      await playStage(tournament.id, 1, admin.id, (m) =>
        m.participantA === 4
          ? { outcome: "played", scoreA: 0, scoreB: 2 }
          : { outcome: "played", scoreA: 2, scoreB: 1 },
      );

      const result = await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[1]! });

      const top4 = await db.pool.findMany({ where: { stageId: stageIds[1]! } });
      expect(
        await describeMatches(
          tournament.id,
          top4.map((p) => p.id),
        ),
      ).toEqual([
        "WINNERS 2.1: Player 1 v Player 5 (READY)",
        "WINNERS 2.2: Player 2 v Player 3 (READY)",
        "WINNERS 3.1: ? v ? (PENDING)",
      ]);
      expect(result.matches.every((m) => m.firstTo === 3)).toBe(true);
      expect(result.acceptedWarnings).toEqual([]);
      // The Tournament was already started by Stage 1.
      expect(await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).toMatchObject({
        status: "STARTED",
      });
    });

    it("completes the Match of a Qualifier DQ'd from the Tournament as a DQ loss", async () => {
      const { tournament, admin, participants, stageIds } = await setUpSeeded({
        format: "SINGLE_ELIMINATION",
        count: 8,
        stages: poolsThenTop4,
      });
      await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! });
      await playStage(tournament.id, 1, admin.id);
      // Seed 4 qualified, then was DQ'd from the Tournament.
      const seed4 = participants[3]!;
      await db.participant.update({ where: { id: seed4.id }, data: { tournamentDqAt: new Date() } });

      await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[1]! });

      const top4 = await db.pool.findMany({ where: { stageId: stageIds[1]! } });
      expect(
        await describeMatches(
          tournament.id,
          top4.map((p) => p.id),
        ),
      ).toEqual([
        "WINNERS 2.1: Player 1 v Player 4 (COMPLETED)",
        "WINNERS 2.2: Player 2 v Player 3 (READY)",
        "WINNERS 3.1: Player 1 v ? (PENDING)",
      ]);
      const dq = await db.match.findFirstOrThrow({
        where: { tournamentId: tournament.id, side: "WINNERS", round: 2, position: 1 },
      });
      expect(dq).toMatchObject({
        outcome: "DQ",
        winnerId: participants[0]!.id,
        dqParticipantId: seed4.id,
        reportedById: null,
      });
      expect(dq.reportedAt).toBeInstanceOf(Date);
      // Results reported by a User keep their reporter.
      const stage1 = await db.match.findMany({ where: { tournamentId: tournament.id, round: 1 } });
      expect(stage1.map((m) => m.reportedById)).toEqual([admin.id, admin.id, admin.id, admin.id]);
    });

    it("in Double Elimination, starts Qualifiers on the side they qualified from", async () => {
      // Top 8 is 4 still in the Winners Bracket plus 4 in the Losers Bracket.
      const { tournament, admin, stageIds } = await setUpSeeded({
        format: "DOUBLE_ELIMINATION",
        count: 16,
        stages: [
          { name: "Pools", cut: 8, poolCount: 2, defaultFirstTo: 2 },
          { name: "Top 8", cut: null, poolCount: 1, defaultFirstTo: 3 },
        ],
      });
      await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! });
      await playStage(tournament.id, 1, admin.id);

      await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[1]! });

      const bracket = await loadBracket(db, tournament.id);
      if (bracket.status !== "ok") throw new Error("blocked");
      const byPosition = new Map(bracket.matches.map((m) => [JSON.stringify(m.position), m]));
      const supplied = (source: MatchSource): number | null => {
        if (source.kind === "seed") return source.seed;
        const from = byPosition.get(JSON.stringify(source.of));
        if (!from?.result) return null;
        const { winner } = from.result;
        return source.kind === "winner"
          ? winner
          : winner === from.participantA
            ? from.participantB
            : from.participantA;
      };
      // Every Stage 2 Match fed by a Stage 1 Match holds the Participant that Match sent on.
      const fedByStage1 = bracket.running.layout.matches.filter(
        (m) =>
          m.stage === 2 &&
          [m.participantA, m.participantB].some(
            (s) =>
              s.kind !== "seed" &&
              bracket.running.layout.matches.some(
                (p) => p.stage === 1 && JSON.stringify(p.position) === JSON.stringify(s.of),
              ),
          ),
      );
      expect(fedByStage1.map((m) => m.position.side)).toEqual(expect.arrayContaining(["winners", "losers"]));
      for (const m of fedByStage1) {
        const state = byPosition.get(JSON.stringify(m.position))!;
        expect([state.participantA, state.participantB]).toEqual([
          supplied(m.participantA),
          supplied(m.participantB),
        ]);
      }
      expect(bracket.matches.filter((m) => m.status === "ready").length).toBeGreaterThan(0);
    });
  });

  it("rejects Organizers and Users who aren't staff", async () => {
    const { tournament, organizer, outsider, stageIds } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });

    for (const user of [organizer, outsider]) {
      expect(
        await rejectionOf(startStage(db, user.id, { tournamentId: tournament.id, stageId: stageIds[0]! })),
      ).toBeInstanceOf(ForbiddenError);
    }
  });

  it("rejects a Stage from another Tournament", async () => {
    const first = await setUpSeeded({ format: "SINGLE_ELIMINATION", count: 4, stages: singleStage });
    const second = await setUpSeeded({ format: "SINGLE_ELIMINATION", count: 4, stages: singleStage });

    const error = await rejectionOf(
      startStage(db, first.admin.id, { tournamentId: first.tournament.id, stageId: second.stageIds[0]! }),
    );

    expect(error).toBeInstanceOf(NotFoundError);
    expect(await db.match.count({ where: { tournamentId: second.tournament.id } })).toBe(0);
  });
});

describe("Match state mapping", () => {
  const participants = [1, 2, 3].map((seed) => ({
    participantId: `p${seed}`,
    entryName: `Player ${seed}`,
    seed,
    seeded: true,
  }));
  const seeds = seedMap(participants);
  const row = (state: MatchState) => toMatchColumns(state, seeds) as Match;

  it.each<MatchState>([
    {
      position: { side: "winners", round: 2, position: 1 },
      participantA: 1,
      participantB: null,
      status: "pending",
      firstTo: 2,
      result: null,
    },
    {
      position: { side: "losers", round: 1, position: 2 },
      participantA: 2,
      participantB: 3,
      status: "inProgress",
      firstTo: 2,
      result: null,
    },
    {
      position: { side: "grandFinals", round: 1, position: 1 },
      participantA: 1,
      participantB: 3,
      status: "completed",
      firstTo: 3,
      result: { outcome: "played", winner: 3, scoreA: 1, scoreB: 3 },
    },
    {
      position: { side: "winners", round: 1, position: 1 },
      participantA: 1,
      participantB: 2,
      status: "completed",
      firstTo: 2,
      result: { outcome: "dq", winner: 2, dq: 1 },
    },
  ])("round-trips $status $position.side Matches", (state) => {
    expect(toMatchState(row(state), seeds)).toEqual(state);
  });

  it("stores Participants by id", () => {
    expect(
      toMatchColumns(
        {
          position: { side: "winners", round: 1, position: 1 },
          participantA: 1,
          participantB: 2,
          status: "completed",
          firstTo: 2,
          result: { outcome: "dq", winner: 2, dq: 1 },
        },
        seeds,
      ),
    ).toMatchObject({
      side: "WINNERS",
      participantAId: "p1",
      participantBId: "p2",
      status: "COMPLETED",
      winnerId: "p2",
      outcome: "DQ",
      dqParticipantId: "p1",
      scoreA: null,
      scoreB: null,
    });
  });
});
