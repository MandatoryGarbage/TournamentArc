import { describe, expect, it, vi } from "vitest";
import {
  dqFromTournamentPanelAction,
  loadParticipantPanelAction,
  undoDqPanelAction,
  undoDqPreviewPanelAction,
} from "@/components/participant-panel/actions";
import { reportResult } from "./matches";
import { participantsList } from "./participant-panel";
import { startStage } from "./start-stage";
import { db } from "./testing/db";
import { createUser, playStage, setUpStartedStage, setUpSeeded } from "./testing/fixtures";

// The Participants page read and the Participant panel's Server Actions against the test database,
// as the signed-in Organizer.
const session = vi.hoisted(() => ({ userId: "" }));
const revalidated = vi.hoisted(() => [] as string[]);
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => revalidated.push(path) }));
vi.mock("@/server/auth", () => ({ requireUser: async () => ({ id: session.userId }) }));
vi.mock("./db", async () => {
  const { db } = await import("./testing/db");
  return { getDb: () => db };
});

const singleStage = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];

async function setUp() {
  const started = await setUpStartedStage({ format: "SINGLE_ELIMINATION", count: 4, stages: singleStage });
  session.userId = started.organizer.id;
  const [p1, p2, p3, p4] = started.participants;
  const input = (participantId: string) => ({ tournamentId: started.tournament.id, participantId });
  return { ...started, p1: p1!, p2: p2!, p3: p3!, p4: p4!, input };
}

describe("the Participants list read", () => {
  it("lists Participants in Seed order with their DQ state", async () => {
    const { tournament, p1, p3, input } = await setUp();
    await dqFromTournamentPanelAction({ ...input(p3.id), slug: tournament.slug });

    const rows = await participantsList(db, session.userId, { tournamentId: tournament.id });
    expect(rows.map((r) => [r.entryName, r.seed, r.dqFromTournament])).toEqual([
      [p1.entryName, 1, false],
      ["Player 2", 2, false],
      [p3.entryName, 3, true],
      ["Player 4", 4, false],
    ]);
  });

  it("is refused for a User who isn't staff", async () => {
    const { tournament } = await setUp();
    const outsider = await createUser("Outsider");
    await expect(participantsList(db, outsider.id, { tournamentId: tournament.id })).rejects.toMatchObject({
      name: "ForbiddenError",
    });
  });
});

describe("the Participant panel read and actions", () => {
  it("reads Entry Name, Seed, DQ state and the Tournament's status", async () => {
    const { p2, input } = await setUp();
    expect(await loadParticipantPanelAction(input(p2.id))).toMatchObject({
      ok: true,
      value: {
        participantId: p2.id,
        entryName: p2.entryName,
        seed: 2,
        dqFromTournament: false,
        tournamentStatus: "STARTED",
        dqAt: null,
      },
    });
  });

  it("refuses a Participant of another Tournament and a User who isn't staff", async () => {
    const { tournament, p1 } = await setUp();
    const other = await setUpSeeded({ format: "SINGLE_ELIMINATION", count: 2, stages: singleStage });
    expect(
      await loadParticipantPanelAction({
        tournamentId: tournament.id,
        participantId: other.participants[0]!.id,
      }),
    ).toMatchObject({ ok: false, error: { kind: "NotFoundError", entity: "Participant" } });

    session.userId = (await createUser("Outsider")).id;
    expect(
      await loadParticipantPanelAction({ tournamentId: tournament.id, participantId: p1.id }),
    ).toMatchObject({ ok: false, error: { kind: "ForbiddenError" } });
  });

  it("DQs from the Tournament, ending their Match as a DQ, and revalidates the staff area", async () => {
    const { tournament, p1, p4, input, match } = await setUp();
    const result = await dqFromTournamentPanelAction({ ...input(p1.id), slug: tournament.slug });
    expect(result.ok).toBe(true);
    expect(revalidated).toContain(`/t/${tournament.slug}/manage`);
    expect(await match("WINNERS", 1, 1)).toMatchObject({
      status: "COMPLETED",
      outcome: "DQ",
      winnerId: p4.id,
      dqParticipantId: p1.id,
    });
    expect(await loadParticipantPanelAction(input(p1.id))).toMatchObject({
      value: { dqFromTournament: true, dqAt: expect.any(String) },
    });

    expect(await dqFromTournamentPanelAction({ ...input(p1.id), slug: tournament.slug })).toMatchObject({
      ok: false,
      error: { kind: "RuleViolationError", rule: "ALREADY_DQ_FROM_TOURNAMENT" },
    });
  });

  it("is refused before the Tournament has started", async () => {
    const draft = await setUpSeeded({ format: "SINGLE_ELIMINATION", count: 4, stages: singleStage });
    session.userId = draft.organizer.id;
    expect(
      await dqFromTournamentPanelAction({
        tournamentId: draft.tournament.id,
        participantId: draft.participants[0]!.id,
        slug: draft.tournament.slug,
      }),
    ).toMatchObject({ ok: false, error: { kind: "RuleViolationError", rule: "TOURNAMENT_NOT_STARTED" } });
  });

  it("previews what Undo clears with named Matches, then undoes it", async () => {
    const { tournament, p1, p4, input, match } = await setUp();
    await dqFromTournamentPanelAction({ ...input(p1.id), slug: tournament.slug });
    // The final, where the DQ put Player 4, is cleared too.
    const preview = await undoDqPreviewPanelAction(input(p1.id));
    expect(preview).toMatchObject({
      ok: true,
      value: {
        matches: [
          {
            participantA: p1.entryName,
            participantB: p4.entryName,
            round: 1,
            stageName: "Bracket",
            result: `${p1.entryName} DQ'd, ${p4.entryName} wins`,
          },
        ],
        clears: [{ round: 2, participantA: p4.entryName, participantB: null, result: null }],
        blockedBy: [],
      },
    });
    if (!preview.ok) throw new Error("no preview");

    const undone = await undoDqPanelAction({
      ...input(p1.id),
      slug: tournament.slug,
      confirmedClears: preview.value.clears.map((m) => ({ matchId: m.matchId, version: m.version })),
    });
    expect(undone.ok).toBe(true);
    expect(await match("WINNERS", 1, 1)).toMatchObject({ status: "READY" });
    expect(await loadParticipantPanelAction(input(p1.id))).toMatchObject({
      value: { dqFromTournament: false },
    });
  });

  it("lists the later Matches Undo clears, and asks for them to be confirmed", async () => {
    const { tournament, p1, input, match } = await setUp();
    await dqFromTournamentPanelAction({ ...input(p1.id), slug: tournament.slug });
    // Player 4 advanced by the DQ. Play the other semi-final and the final, which Undo then clears.
    for (const [round, position] of [
      [1, 2],
      [2, 1],
    ] as const) {
      const m = await match("WINNERS", round, position);
      await reportResult(db, session.userId, {
        tournamentId: tournament.id,
        matchId: m.id,
        version: m.version,
        scoreA: 2,
        scoreB: 0,
      });
    }

    const preview = await undoDqPreviewPanelAction(input(p1.id));
    if (!preview.ok) throw new Error("no preview");
    expect(preview.value.clears.length).toBeGreaterThan(0);

    const unconfirmed = await undoDqPanelAction({
      ...input(p1.id),
      slug: tournament.slug,
      confirmedClears: [],
    });
    expect(unconfirmed).toMatchObject({ ok: false, error: { kind: "WinnerChangeNotConfirmedError" } });

    const confirmed = await undoDqPanelAction({
      ...input(p1.id),
      slug: tournament.slug,
      confirmedClears: preview.value.clears.map((m) => ({ matchId: m.matchId, version: m.version })),
    });
    expect(confirmed.ok).toBe(true);
  });

  it("refuses Undo across a started later Stage and says why", async () => {
    const started = await setUpStartedStage({
      format: "DOUBLE_ELIMINATION",
      count: 8,
      stages: [
        { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
        { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
    });
    session.userId = started.organizer.id;
    const target = started.participants[0]!;
    const input = { tournamentId: started.tournament.id, participantId: target.id };
    await dqFromTournamentPanelAction({ ...input, slug: started.tournament.slug });
    await playStage(started.tournament.id, 1, started.organizer.id);
    await startStage(db, started.admin.id, {
      tournamentId: started.tournament.id,
      stageId: started.stageIds[1]!,
    });

    const preview = await undoDqPreviewPanelAction(input);
    if (!preview.ok) throw new Error("no preview");
    expect(preview.value.blockedBy.length).toBeGreaterThan(0);
    expect(preview.value.blockedBy[0]).toMatchObject({ stageName: "Top 4" });

    const refused = await undoDqPanelAction({
      ...input,
      slug: started.tournament.slug,
      confirmedClears: preview.value.clears.map((m) => ({ matchId: m.matchId, version: m.version })),
    });
    expect(refused).toMatchObject({
      ok: false,
      error: { kind: "RuleViolationError", rule: "LATER_STAGE_STARTED" },
    });
    expect(
      (await db.participant.findUniqueOrThrow({ where: { id: target.id } })).tournamentDqAt,
    ).not.toBeNull();
  });

  it("refuses to preview Undo for a Participant who isn't DQ'd", async () => {
    const { p2, input } = await setUp();
    expect(await undoDqPreviewPanelAction(input(p2.id))).toMatchObject({
      ok: false,
      error: { kind: "RuleViolationError", rule: "NOT_DQ_FROM_TOURNAMENT" },
    });
  });
});
