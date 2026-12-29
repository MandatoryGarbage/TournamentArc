import type { LiveUpdateEvent } from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError } from "./errors";
import { dqFromTournament } from "./dq-from-tournament";
import { matchPanel } from "./match-panel";
import { requireNotResetSince, resetTournament } from "./reset-tournament";
import { bracketSnapshot } from "./bracket-snapshot";
import { setupPage } from "./setup-page";
import { startStage } from "./start-stage";
import { reportResult } from "./matches";
import { defineStages } from "./stages";
import { rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { playStage, setUpStartedStage, type StageInput } from "./testing/fixtures";

// Reset Tournament (#330): a started Tournament returns to Draft, and everything produced by play goes.

const bracket: StageInput[] = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];

function recorder() {
  const events: LiveUpdateEvent[] = [];
  return { events, publish: async (sent: readonly LiveUpdateEvent[]) => void events.push(...sent) };
}

const started = () => setUpStartedStage({ format: "DOUBLE_ELIMINATION", count: 4, stages: bracket });

const stateOf = async (tournamentId: string) => ({
  tournament: await db.tournament.findUniqueOrThrow({
    where: { id: tournamentId },
    select: { status: true, published: true, resetCount: true, registrationOpen: true },
  }),
  matches: await db.match.count({ where: { tournamentId } }),
  placements: await db.placement.count({ where: { participant: { tournamentId } } }),
  dqs: await db.participant.count({ where: { tournamentId, tournamentDqAt: { not: null } } }),
  stages: await db.stage.findMany({
    where: { tournamentId },
    orderBy: { position: "asc" },
    select: { status: true, startedAt: true, startedById: true },
  }),
});

const participantsOf = (tournamentId: string) =>
  db.participant.findMany({
    where: { tournamentId },
    orderBy: { seed: "asc" },
    select: { id: true, entryName: true, seed: true, checkedInAt: true },
  });

describe("resetTournament", () => {
  it("returns a Completed Tournament to Draft and deletes everything produced by play", async () => {
    const { tournament, admin, organizer, participants } = await started();
    const tournamentId = tournament.id;
    await dqFromTournament(db, organizer.id, { tournamentId, participantId: participants[3]!.id });
    await playStage(tournamentId, 1, organizer.id);
    const before = await stateOf(tournamentId);
    expect(before.tournament.status).toBe("COMPLETED");
    expect(before.placements).toBeGreaterThan(0);
    expect((await setupPage(db, admin.id, { tournamentId })).resultCount).toBeGreaterThan(0);
    const entered = await participantsOf(tournamentId);
    const live = recorder();

    await resetTournament(db, admin.id, { tournamentId }, live);

    expect(await stateOf(tournamentId)).toEqual({
      tournament: { status: "DRAFT", published: true, resetCount: 1, registrationOpen: false },
      matches: 0,
      placements: 0,
      dqs: 0,
      stages: [{ status: "DRAFT", startedAt: null, startedById: null }],
    });
    expect(await participantsOf(tournamentId)).toEqual(entered);
    expect(live.events).toEqual([{ type: "tournament.reset", tournamentId }]);
    expect(await bracketSnapshot(db, organizer.id, { tournamentId })).toBeNull();

    // Editable again, and Stage 1 starts with new Matches under the new First To.
    const { stages } = await defineStages(db, admin.id, {
      tournamentId,
      stages: [{ ...bracket[0]!, defaultFirstTo: 3 }],
    });
    const { matches } = await startStage(db, admin.id, { tournamentId, stageId: stages[0]!.id }, recorder());
    expect(matches.length).toBeGreaterThan(0);
    expect(matches.every((m) => m.firstTo === 3 && m.winnerId === null)).toBe(true);
    expect((await bracketSnapshot(db, organizer.id, { tournamentId }))?.resetCount).toBe(1);
  });

  it("refuses an Organizer and an outsider, leaving the Tournament as it was", async () => {
    const { tournament, organizer, outsider } = await started();
    const before = await stateOf(tournament.id);

    for (const user of [organizer, outsider]) {
      const error = await rejectionOf(resetTournament(db, user.id, { tournamentId: tournament.id }));
      expect(error).toBeInstanceOf(ForbiddenError);
    }

    expect(await stateOf(tournament.id)).toEqual(before);
  });

  it("refuses a Tournament in Draft", async () => {
    const { tournament, admin } = await started();
    await resetTournament(db, admin.id, { tournamentId: tournament.id }, recorder());

    await expect(resetTournament(db, admin.id, { tournamentId: tournament.id })).rejects.toMatchObject({
      rule: "TOURNAMENT_NOT_STARTED",
    });
  });

  it("refuses a Queued report entered before a reset, and takes one entered after", async () => {
    const { tournament, admin, organizer } = await started();
    const tournamentId = tournament.id;
    await requireNotResetSince(db, organizer.id, tournamentId);

    await resetTournament(db, admin.id, { tournamentId }, recorder());

    await expect(requireNotResetSince(db, organizer.id, tournamentId)).rejects.toMatchObject({
      rule: "TOURNAMENT_RESET",
    });
    await requireNotResetSince(db, organizer.id, tournamentId, 1);
  });

  it("tells a Match panel left open on a deleted Match that the Tournament was reset", async () => {
    const { tournament, admin, organizer, stageIds, match } = await started();
    const tournamentId = tournament.id;
    const { id: matchId } = await match("WINNERS", 1, 1);
    await resetTournament(db, admin.id, { tournamentId }, recorder());

    await expect(matchPanel(db, organizer.id, { tournamentId, matchId })).rejects.toMatchObject({
      rule: "TOURNAMENT_RESET",
    });

    await startStage(db, admin.id, { tournamentId, stageId: stageIds[0]! }, recorder());
    await expect(
      matchPanel(db, organizer.id, { tournamentId, matchId, resetCount: 0 }),
    ).rejects.toMatchObject({ rule: "TOURNAMENT_RESET" });
    // A Match that's gone for another reason is still just not found.
    const error = await rejectionOf(matchPanel(db, organizer.id, { tournamentId, matchId, resetCount: 1 }));
    expect(error).toBeInstanceOf(NotFoundError);
  });

  it("clears a round robin Tournament's Pool Matches", async () => {
    const { tournament, admin, organizer, stageIds } = await setUpStartedStage({
      format: "ROUND_ROBIN",
      count: 4,
      stages: [{ name: "Pools", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    } as unknown as Parameters<typeof setUpStartedStage>[0]);
    const tournamentId = tournament.id;
    const first = await db.match.findFirstOrThrow({ where: { tournamentId, status: "READY" } });
    await reportResult(db, organizer.id, {
      tournamentId,
      matchId: first.id,
      version: first.version,
      scoreA: 2,
      scoreB: 0,
    });

    await resetTournament(db, admin.id, { tournamentId }, recorder());
    expect((await stateOf(tournamentId)).matches).toBe(0);

    const { matches } = await startStage(db, admin.id, { tournamentId, stageId: stageIds[0]! }, recorder());
    expect(matches).toHaveLength(6);
  });
});
