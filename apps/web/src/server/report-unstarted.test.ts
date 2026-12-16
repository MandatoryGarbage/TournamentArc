import type { NextStage, ReportUnstartedResultInput, UnstartedMatch } from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "./errors";
import { reportResult } from "./matches";
import { nextStage, reportUnstartedResult } from "./report-unstarted";
import { setSeeds } from "./seeds";
import { defineStages } from "./stages";
import { startStage } from "./start-stage";
import { expectRuleViolation } from "./testing/assertions";
import { db } from "./testing/db";
import {
  enterParticipants,
  playStage,
  setUpSeeded,
  setUpTournament,
  type StageInput,
} from "./testing/fixtures";

const singleStage = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];
const poolsThenTop4: StageInput[] = [
  { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
  { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
];

const seeded = (count = 4, stages: StageInput[] = singleStage) =>
  setUpSeeded({ format: "DOUBLE_ELIMINATION", count, stages });

type Ready = Extract<NextStage, { status: "ready" }>;

async function ready(userId: string, tournamentId: string): Promise<Ready> {
  const next = await nextStage(db, userId, { tournamentId });
  if (next?.status !== "ready") throw new Error(`Not ready: ${JSON.stringify(next)}`);
  return next;
}

/** A report of `match` as it was seen: a 2–0 for Participant A unless `result` says otherwise. */
function input(
  tournamentId: string,
  stageId: string,
  match: UnstartedMatch,
  result: ReportUnstartedResultInput["result"] = { outcome: "PLAYED", scoreA: match.firstTo, scoreB: 0 },
): ReportUnstartedResultInput {
  const { poolId, side, round, position, firstTo, participantA, participantB } = match;
  return {
    tournamentId,
    stageId,
    match: {
      poolId,
      side,
      round,
      position,
      firstTo,
      participantAId: participantA.participantId,
      participantBId: participantB.participantId,
    },
    result,
  };
}

/** Nothing about the Tournament has changed: still Draft, unpublished, with no Matches. */
async function expectUntouched(tournamentId: string) {
  const tournament = await db.tournament.findUniqueOrThrow({
    where: { id: tournamentId },
    include: { stages: true, matches: true },
  });
  expect(tournament).toMatchObject({ status: "DRAFT", published: false, matches: [] });
  expect(tournament.stages.every((s) => s.status === "DRAFT" && s.startedAt === null)).toBe(true);
}

describe("reportUnstartedResult", () => {
  it.each(["organizer", "admin"] as const)(
    "lets an %s start the Stage and record the first result",
    async (who) => {
      const setup = await seeded();
      const { tournament, stageIds } = setup;
      const user = setup[who];
      const next = await ready(user.id, tournament.id);
      expect(next).toMatchObject({ stageId: stageIds[0], stageNumber: 1, notCheckedIn: 0 });
      expect(next.matches.map((m) => [m.participantA.seed, m.participantB.seed])).toEqual([
        [1, 4],
        [2, 3],
      ]);

      const { report } = await reportUnstartedResult(
        db,
        user.id,
        input(tournament.id, next.stageId, next.matches[0]!),
      );

      expect(report.match).toMatchObject({ status: "COMPLETED", reportedById: user.id, scoreA: 2 });
      const after = await db.tournament.findUniqueOrThrow({
        where: { id: tournament.id },
        include: { stages: true },
      });
      expect(after).toMatchObject({ status: "STARTED", published: true });
      expect(after.stages[0]).toMatchObject({ status: "STARTED", startedById: user.id });
    },
  );

  it("records a DQ", async () => {
    const { tournament, organizer } = await seeded();
    const next = await ready(organizer.id, tournament.id);
    const match = next.matches[0]!;

    const { report } = await reportUnstartedResult(
      db,
      organizer.id,
      input(tournament.id, next.stageId, match, {
        outcome: "DQ",
        dqParticipantId: match.participantA.participantId,
      }),
    );

    expect(report.match).toMatchObject({
      status: "COMPLETED",
      outcome: "DQ",
      winnerId: match.participantB.participantId,
    });
  });

  it("refuses someone who isn't Staff, and Start Stage stays Admin only", async () => {
    const { tournament, admin, organizer, outsider, stageIds } = await seeded();
    const next = await ready(admin.id, tournament.id);

    await expect(nextStage(db, outsider.id, { tournamentId: tournament.id })).rejects.toThrow(ForbiddenError);
    await expect(
      reportUnstartedResult(db, outsider.id, input(tournament.id, next.stageId, next.matches[0]!)),
    ).rejects.toThrow(ForbiddenError);
    await expect(
      startStage(db, organizer.id, { tournamentId: tournament.id, stageId: stageIds[0]! }),
    ).rejects.toThrow(ForbiddenError);
    await expectUntouched(tournament.id);
  });

  it("starts nothing when the result is refused", async () => {
    const { tournament, organizer } = await seeded();
    const next = await ready(organizer.id, tournament.id);
    const match = next.matches[0]!;

    await expectRuleViolation(
      reportUnstartedResult(
        db,
        organizer.id,
        input(tournament.id, next.stageId, match, { outcome: "PLAYED", scoreA: 1, scoreB: 1 }),
      ),
      "INVALID_SCORE",
    );
    await expectRuleViolation(
      reportUnstartedResult(
        db,
        organizer.id,
        input(tournament.id, next.stageId, match, {
          outcome: "DQ",
          dqParticipantId: next.matches[1]!.participantA.participantId,
        }),
      ),
      "PARTICIPANT_NOT_IN_MATCH",
    );
    await expectUntouched(tournament.id);
  });

  it("never records against different Participants once the Seeds change", async () => {
    const { tournament, admin, organizer, participants } = await seeded();
    const next = await ready(organizer.id, tournament.id);
    const seen = input(tournament.id, next.stageId, next.matches[0]!);
    const [p1, p2, p3, p4] = participants.map((p) => p.id);
    await setSeeds(db, admin.id, { tournamentId: tournament.id, participantIds: [p1!, p2!, p4!, p3!] });

    await expectRuleViolation(reportUnstartedResult(db, organizer.id, seen), "STAGE_SETUP_CHANGED");
    await expectUntouched(tournament.id);
  });

  it("refuses with the reason when the Stage isn't ready any more", async () => {
    const { tournament, organizer } = await seeded();
    const next = await ready(organizer.id, tournament.id);
    const seen = input(tournament.id, next.stageId, next.matches[0]!);
    // A newcomer with no Seed.
    await enterParticipants(tournament.id, 1);

    await expectRuleViolation(reportUnstartedResult(db, organizer.id, seen), "PARTICIPANTS_UNSEEDED");
    expect(await nextStage(db, organizer.id, { tournamentId: tournament.id })).toMatchObject({
      status: "notReady",
      waiting: false,
      reason: expect.stringContaining("Every Participant needs a Seed"),
    });
    await expectUntouched(tournament.id);
  });

  it("leaves warnings to an Admin using Start, and tells an Organizer that", async () => {
    // Three Participants in a Double Elimination Bracket... with a Cut that only warns.
    // 6 Participants in 2 Pools of 3, each sending on 2: fewer than twice their Qualifiers.
    const { tournament, admin, organizer, stageIds } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 6,
      stages: poolsThenTop4,
    });
    const forOrganizer = await nextStage(db, organizer.id, { tournamentId: tournament.id });
    expect(forOrganizer).toMatchObject({
      status: "notReady",
      reason: expect.stringContaining("Ask an Admin to start it with Start."),
    });
    expect(await nextStage(db, admin.id, { tournamentId: tournament.id })).toMatchObject({
      reason: expect.stringContaining("Start in Setup"),
    });
    await expectUntouched(tournament.id);
    await startStage(db, admin.id, {
      tournamentId: tournament.id,
      stageId: stageIds[0]!,
      acceptWarnings: true,
    });
  });

  it("starts the Stage once when two devices submit at once", async () => {
    const { tournament, admin, organizer } = await seeded();
    const next = await ready(organizer.id, tournament.id);

    const results = await Promise.allSettled([
      reportUnstartedResult(db, admin.id, input(tournament.id, next.stageId, next.matches[0]!)),
      reportUnstartedResult(db, organizer.id, input(tournament.id, next.stageId, next.matches[1]!)),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const lost = results.find((r) => r.status === "rejected")!;
    expect((lost as PromiseRejectedResult).reason).toMatchObject({ rule: "STAGE_NOT_DRAFT" });
    const matches = await db.match.findMany({ where: { tournamentId: tournament.id } });
    expect(matches.filter((m) => m.status === "COMPLETED")).toHaveLength(1);
  });

  it("starts a later Stage once the one before it is Completed", async () => {
    const { tournament, admin, organizer, stageIds } = await seeded(8, poolsThenTop4);
    await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! });
    expect(await nextStage(db, organizer.id, { tournamentId: tournament.id })).toMatchObject({
      stageNumber: 2,
      status: "notReady",
      waiting: true,
      reason: "Top 4 can start once Pools is Completed.",
    });
    await playStage(tournament.id, 1, organizer.id);

    const next = await ready(organizer.id, tournament.id);
    expect(next).toMatchObject({ stageId: stageIds[1], stageNumber: 2, fromPools: false });
    expect(next.matches.every((m) => m.firstTo === 3)).toBe(true);
    const { report } = await reportUnstartedResult(
      db,
      organizer.id,
      input(tournament.id, next.stageId, next.matches[0]!),
    );

    expect(report.match).toMatchObject({ status: "COMPLETED", scoreA: 3 });
    expect(await db.stage.findUniqueOrThrow({ where: { id: stageIds[1]! } })).toMatchObject({
      status: "STARTED",
    });
    expect(await nextStage(db, organizer.id, { tournamentId: tournament.id })).toBeNull();
  });

  it("starts a round robin Stage, and then the Bracket after its Pools", async () => {
    const { tournament, admin, organizer } = await setUpTournament({
      format: "ROUND_ROBIN_DOUBLE_ELIMINATION",
    });
    const participants = await enterParticipants(tournament.id, 8);
    await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [
        { name: "Pools", cut: null, poolCount: 2, qualifiersPerPool: 2, defaultFirstTo: 2 },
        { name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 },
      ],
    });
    await setSeeds(db, admin.id, {
      tournamentId: tournament.id,
      participantIds: participants.map((p) => p.id),
    });
    const first = await ready(organizer.id, tournament.id);
    // Two Pools of four: six Matches each, all Ready.
    expect(first.matches).toHaveLength(12);
    const { report } = await reportUnstartedResult(
      db,
      organizer.id,
      input(tournament.id, first.stageId, first.matches[0]!),
    );
    expect(report.match).toMatchObject({ side: "ROUND_ROBIN", status: "COMPLETED" });

    const rest = await db.match.findMany({ where: { tournamentId: tournament.id, status: "READY" } });
    expect(rest).toHaveLength(11);
    for (const m of rest) {
      await reportResult(db, organizer.id, {
        tournamentId: tournament.id,
        matchId: m.id,
        version: m.version,
        scoreA: 2,
        scoreB: 0,
      });
    }

    const second = await ready(admin.id, tournament.id);
    expect(second).toMatchObject({ stageNumber: 2, fromPools: true });
    const semi = second.matches[0]!;
    const { report: played } = await reportUnstartedResult(
      db,
      admin.id,
      input(tournament.id, second.stageId, semi),
    );
    expect(played.match).toMatchObject({
      status: "COMPLETED",
      winnerId: semi.participantA.participantId,
    });
  });

  it("publishes the live updates, each Match as it was left", async () => {
    const { tournament, organizer } = await seeded();
    const next = await ready(organizer.id, tournament.id);
    const published: { type: string; match?: { id: string; status: string } }[] = [];

    const { report } = await reportUnstartedResult(
      db,
      organizer.id,
      input(tournament.id, next.stageId, next.matches[0]!),
      { publish: async (events) => void published.push(...(events as unknown as typeof published)) },
    );

    expect(published.map((e) => e.type)).toContain("stage.started");
    const reported = published.filter((e) => e.match?.id === report.match.id);
    expect(reported.map((e) => e.match!.status)).toEqual(["COMPLETED"]);
  });
});
