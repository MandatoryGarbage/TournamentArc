import {
  reportResult as engineReportResult,
  tournamentPlacements,
  type MatchState,
} from "@tournamentarc/bracket-engine";
import type { EliminationFormat as Format } from "./tournament-format";
import { describe, expect, it } from "vitest";
import { positionKey, saveProgression, type LoadedBracket } from "./bracket-state";
import { loadBracket } from "./sequence-state";
import { InvalidInputError, NotFoundError } from "./errors";
import { reportResult } from "./matches";
import { placementsForPlayer, placementsForTournament, syncPlacements } from "./placements";
import { startStage } from "./start-stage";
import { rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import {
  createPlayer,
  playStage,
  setTournamentStatus,
  setUpSeeded,
  type StageInput,
} from "./testing/fixtures";

const singleStage: StageInput[] = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];
const poolsThenTop4: StageInput[] = [
  { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
  { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 2 },
];

async function loaded(tournamentId: string): Promise<LoadedBracket> {
  const bracket = await loadBracket(db, tournamentId);
  if (bracket.status !== "ok") throw new Error("The Stages are blocked");
  return bracket;
}

/** Sets up a Tournament ("Player 1" is Seed 1) and starts each Stage once the one before is played. */
async function setUpTournament(options: { format: Format; count: number; stages: StageInput[] }) {
  const setup = await setUpSeeded(options);
  const { tournament, admin, stageIds } = setup;
  const startNext = (stage: number) =>
    startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[stage - 1]! });
  return { ...setup, startNext };
}

/** Plays every Stage of the Tournament with Report result, Participant A winning every Match. */
async function playTournament(started: Awaited<ReturnType<typeof setUpTournament>>) {
  const { tournament, organizer, stageIds, startNext } = started;
  for (let stage = 1; stage <= stageIds.length; stage++) {
    await startNext(stage);
    await playStage(tournament.id, stage, organizer.id);
  }
}

/** The engine's Placements for the Tournament as stored now, by Participant id. */
async function enginePlacements(tournamentId: string) {
  const bracket = await loaded(tournamentId);
  return tournamentPlacements(bracket.running, bracket.matches)
    .filter((p) => p.placement !== null)
    .map((p) => ({
      participantId: bracket.seeds.participantIdOf(p.seed),
      number: p.placement,
      byDq: p.byDq,
    }));
}

/** The stored Placement rows of the Tournament, by Placement then Seed. */
function storedPlacements(tournamentId: string) {
  return db.placement.findMany({
    where: { participant: { tournamentId } },
    select: { participantId: true, number: true, byDq: true },
    orderBy: [{ number: "asc" }, { participant: { seed: "asc" } }],
  });
}

/** The Ready Match between the Participants with Seeds `a` and `b`. */
function readyMatch(bracket: LoadedBracket, a: number, b: number): MatchState {
  const match = bracket.matches.find(
    (m) => m.status === "ready" && [a, b].includes(m.participantA!) && [a, b].includes(m.participantB!),
  );
  if (!match) throw new Error(`No Ready Match between Seeds ${a} and ${b}`);
  return match;
}

/** Reports a Score for the Ready Match between Seeds `a` and `b`, `a` winning, with Report result. */
async function reportWin(tournamentId: string, userId: string, a: number, b: number) {
  const bracket = await loaded(tournamentId);
  const match = readyMatch(bracket, a, b);
  const row = bracket.rows.get(positionKey(match.position))!;
  const aIsA = match.participantA === a;
  return reportResult(db, userId, {
    tournamentId,
    matchId: row.id,
    version: row.version,
    scoreA: aIsA ? match.firstTo : 0,
    scoreB: aIsA ? 0 : match.firstTo,
  });
}

/**
 * Completes the Ready Match between the Participants with Seeds `a` and `b` as a DQ of `dq`, the way
 * a DQ operation (#14) would: through the engine, then saving the Matches and storing Placements.
 */
async function reportDq(tournamentId: string, a: number, b: number, dq: number) {
  await db.$transaction(async (tx) => {
    const bracket = await loadBracket(tx, tournamentId);
    if (bracket.status !== "ok") throw new Error("The Stages are blocked");
    const match = readyMatch(bracket, a, b);
    const progression = engineReportResult(bracket.running, bracket.matches, match.position, {
      outcome: "dq",
      dq,
    });
    if (progression.status !== "ok") throw new Error(progression.message);
    await saveProgression(tx, bracket, progression);
    await syncPlacements(tx, bracket.sequence, bracket.segment, progression.matches);
  });
}

describe("storing Placements when the Tournament completes", () => {
  it("stores the engine's Placements when Report result completes a Single Elimination Tournament", async () => {
    const started = await setUpTournament({ format: "SINGLE_ELIMINATION", count: 8, stages: singleStage });
    await playTournament(started);
    const { tournament, participants } = started;

    const stored = await storedPlacements(tournament.id);
    expect(stored).toEqual(await enginePlacements(tournament.id));
    // Participant A (the better Seed) won every Match.
    expect(stored).toEqual(
      [1, 2, 3, 3, 5, 5, 5, 5].map((number, i) => ({
        participantId: participants[i]!.id,
        number,
        byDq: false,
      })),
    );
  });

  it("gives everyone knocked out in the same Round one Placement across every Pool", async () => {
    const started = await setUpTournament({ format: "DOUBLE_ELIMINATION", count: 16, stages: poolsThenTop4 });
    await playTournament(started);
    const { tournament } = started;

    expect(await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).toMatchObject({
      status: "COMPLETED",
    });
    const stored = await storedPlacements(tournament.id);
    expect(stored).toEqual(await enginePlacements(tournament.id));
    expect(stored.map((p) => p.number)).toEqual([1, 2, 3, 4, 5, 5, 7, 7, 9, 9, 9, 9, 13, 13, 13, 13]);
  });

  it("stores nothing before the Tournament completes", async () => {
    const started = await setUpTournament({ format: "SINGLE_ELIMINATION", count: 4, stages: singleStage });
    await started.startNext(1);
    const { tournament, organizer } = started;
    // Everything but the final: Seeds 3 and 4 are already knocked out.
    await reportWin(tournament.id, organizer.id, 1, 4);
    await reportWin(tournament.id, organizer.id, 2, 3);

    expect(await storedPlacements(tournament.id)).toEqual([]);
    expect(await placementsForTournament(db, { tournamentId: tournament.id })).toEqual([]);
  });

  it("keeps DQ-decided Placements distinguishable, and gives no Placement to a Participant who never played", async () => {
    const started = await setUpTournament({ format: "SINGLE_ELIMINATION", count: 4, stages: singleStage });
    await started.startNext(1);
    const { tournament, participants, organizer } = started;
    const [seed1, seed2, seed3] = participants;

    await reportDq(tournament.id, 1, 4, 4); // Seed 4 never plays a Match.
    await reportWin(tournament.id, organizer.id, 2, 3);
    await reportDq(tournament.id, 1, 2, 2); // Seed 2 played a Match before this one.

    expect(await storedPlacements(tournament.id)).toEqual([
      { participantId: seed1!.id, number: 1, byDq: true },
      { participantId: seed2!.id, number: 2, byDq: true },
      { participantId: seed3!.id, number: 3, byDq: false },
    ]);
    expect(await storedPlacements(tournament.id)).toEqual(await enginePlacements(tournament.id));
    // reportDq doesn't store completion, which Report result and the DQ operations do.
    await setTournamentStatus(tournament.id, "COMPLETED");
    expect(
      (await placementsForTournament(db, { tournamentId: tournament.id })).map((p) => [p.number, p.byDq]),
    ).toEqual([
      [1, true],
      [2, true],
      [3, false],
    ]);
  });

  it("replaces the stored Placements when run again, and clears them if the Tournament is no longer complete", async () => {
    const started = await setUpTournament({ format: "SINGLE_ELIMINATION", count: 4, stages: singleStage });
    await playTournament(started);
    const { tournament } = started;
    const before = await storedPlacements(tournament.id);
    const bracket = await loaded(tournament.id);

    await db.$transaction((tx) => syncPlacements(tx, bracket.sequence, bracket.segment, bracket.matches));
    expect(await storedPlacements(tournament.id)).toEqual(before);

    // As a correction that clears the final's result would leave it.
    const reopened: MatchState[] = bracket.matches.map((m) =>
      m.position.round === 2 ? { ...m, status: "ready", result: null } : m,
    );
    expect(
      await db.$transaction((tx) => syncPlacements(tx, bracket.sequence, bracket.segment, reopened)),
    ).toEqual([]);
    expect(await storedPlacements(tournament.id)).toEqual([]);

    await db.$transaction((tx) => syncPlacements(tx, bracket.sequence, bracket.segment, bracket.matches));
    expect(await storedPlacements(tournament.id)).toEqual(before);
  });
});

describe("placementsForTournament", () => {
  it("lists a completed Tournament's Placements with each Participant's Player and Entry Name", async () => {
    const started = await setUpTournament({ format: "SINGLE_ELIMINATION", count: 4, stages: singleStage });
    await playTournament(started);
    const { tournament, participants } = started;

    expect(await placementsForTournament(db, { tournamentId: tournament.id })).toEqual(
      [1, 2, 3, 3].map((number, i) => ({
        participantId: participants[i]!.id,
        playerId: participants[i]!.playerId,
        entryName: participants[i]!.entryName,
        number,
        byDq: false,
      })),
    );
  });

  it("lists nothing for a Tournament that isn't completed", async () => {
    const started = await setUpTournament({ format: "SINGLE_ELIMINATION", count: 4, stages: singleStage });
    await playTournament(started);
    // As a correction reopening it would leave the status, before its Placements are replaced.
    await setTournamentStatus(started.tournament.id, "STARTED");

    expect(await placementsForTournament(db, { tournamentId: started.tournament.id })).toEqual([]);
  });

  it("rejects an unknown Tournament and invalid input", async () => {
    expect(await rejectionOf(placementsForTournament(db, { tournamentId: "missing" }))).toBeInstanceOf(
      NotFoundError,
    );
    expect(await rejectionOf(placementsForTournament(db, { tournamentId: "" }))).toBeInstanceOf(
      InvalidInputError,
    );
  });
});

describe("placementsForPlayer", () => {
  it("returns a Player's Placements across two Tournaments", async () => {
    const player = await createPlayer("Traveller");
    const first = await setUpTournament({ format: "SINGLE_ELIMINATION", count: 4, stages: singleStage });
    const second = await setUpTournament({ format: "DOUBLE_ELIMINATION", count: 4, stages: singleStage });
    // The Player is Seed 1 in the first Tournament and Seed 3 in the second, under different Entry Names.
    const entries = [
      { started: first, participant: first.participants[0]!, entryName: "Traveller" },
      { started: second, participant: second.participants[2]!, entryName: "Traveller (new main)" },
    ];
    for (const { participant, entryName } of entries) {
      await db.participant.update({
        where: { id: participant.id },
        data: { playerId: player.id, entryName },
      });
    }
    // A third Tournament the Player entered that isn't completed isn't listed.
    const unfinished = await setUpTournament({ format: "SINGLE_ELIMINATION", count: 4, stages: singleStage });
    await db.participant.update({
      where: { id: unfinished.participants[0]!.id },
      data: { playerId: player.id },
    });
    await unfinished.startNext(1);

    await playTournament(first);
    await playTournament(second);
    const inSecond = (await enginePlacements(second.tournament.id)).find(
      (p) => p.participantId === second.participants[2]!.id,
    )!;

    expect(await placementsForPlayer(db, { playerId: player.id })).toEqual([
      {
        tournamentId: first.tournament.id,
        tournamentName: first.tournament.name,
        titleId: first.title.id,
        titleName: first.title.name,
        format: "SINGLE_ELIMINATION",
        participantCount: 4,
        participantId: first.participants[0]!.id,
        entryName: "Traveller",
        number: 1,
        byDq: false,
      },
      {
        tournamentId: second.tournament.id,
        tournamentName: second.tournament.name,
        titleId: second.title.id,
        titleName: second.title.name,
        format: "DOUBLE_ELIMINATION",
        participantCount: 4,
        participantId: second.participants[2]!.id,
        entryName: "Traveller (new main)",
        number: inSecond.number,
        byDq: false,
      },
    ]);
  });

  it("returns nothing for a Player with no Placements, and rejects an unknown Player", async () => {
    const player = await createPlayer();
    expect(await placementsForPlayer(db, { playerId: player.id })).toEqual([]);
    expect(await rejectionOf(placementsForPlayer(db, { playerId: "missing" }))).toBeInstanceOf(NotFoundError);
  });
});
