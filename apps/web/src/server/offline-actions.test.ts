import { describe, expect, it, vi } from "vitest";
import {
  loadBracketSnapshotAction,
  loadMatchAction,
  sendQueuedReportAction,
} from "@/app/t/[tournament]/manage/offline-actions";
import { db } from "./testing/db";
import { createUser, setUpStartedStage } from "./testing/fixtures";

// The offline-reporting Server Actions (ui-core spec §6.7–§6.9) against the test database.
const session = vi.hoisted(() => ({ userId: "" as string | null }));
const revalidated = vi.hoisted(() => [] as string[]);
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => revalidated.push(path) }));
vi.mock("@/server/auth", async () => {
  const { SignedOutError } = await import("./errors");
  return {
    requireUser: async () => {
      if (session.userId === null) throw new SignedOutError();
      return { id: session.userId };
    },
  };
});
vi.mock("./db", async () => {
  const { db } = await import("./testing/db");
  return { getDb: () => db };
});

async function setUp() {
  const started = await setUpStartedStage({
    format: "SINGLE_ELIMINATION",
    count: 8,
    stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 3 }],
  });
  session.userId = started.organizer.id;
  const target = await started.match("WINNERS", 1, 1);
  const input = { tournamentId: started.tournament.id, slug: started.tournament.slug, matchId: target.id };
  return { ...started, target, input };
}

const played = { outcome: "PLAYED", scoreA: 3, scoreB: 1 } as const;

describe("loadBracketSnapshotAction", () => {
  it("returns the snapshot, or a failure for non-staff and a signed-out User", async () => {
    const { tournament } = await setUp();
    const read = await loadBracketSnapshotAction({ tournamentId: tournament.id });
    expect(read).toMatchObject({ ok: true, value: { tournamentId: tournament.id } });

    session.userId = (await createUser("Outsider")).id;
    expect(await loadBracketSnapshotAction({ tournamentId: tournament.id })).toEqual({
      ok: false,
      error: { kind: "ForbiddenError", required: "ORGANIZER" },
    });
    session.userId = null;
    expect(await loadBracketSnapshotAction({ tournamentId: tournament.id })).toEqual({
      ok: false,
      error: { kind: "SignedOutError" },
    });
  });
});

describe("sendQueuedReportAction", () => {
  it("sends a played result and returns every written Match with new versions", async () => {
    const { target, input, match } = await setUp();
    const sent = await sendQueuedReportAction({ ...input, version: target.version, result: played });
    expect(sent.ok).toBe(true);
    if (!sent.ok) return;

    const ids = sent.value.matches.map((m) => m.id);
    const next = await match("WINNERS", 2, 1);
    expect(ids).toContain(target.id);
    expect(ids).toContain(next.id);
    const reported = sent.value.matches.find((m) => m.id === target.id)!;
    expect(reported).toMatchObject({ status: "COMPLETED", outcome: "PLAYED", scoreA: 3, scoreB: 1 });
    expect(reported.version).toBe(target.version + 1);
    expect(typeof reported.reportedAt).toBe("string");
    // Each returned copy is the stored one.
    for (const m of sent.value.matches) {
      expect((await db.match.findUniqueOrThrow({ where: { id: m.id } })).version).toBe(m.version);
    }
    expect(revalidated).toContain(`/t/${input.slug}/manage`);
  });

  it("sends a DQ, including the Match that received the winner", async () => {
    const { target, input, match } = await setUp();
    // Complete the sibling so the winner's next Match becomes Ready.
    const sibling = await match("WINNERS", 1, 2);
    expect(
      await sendQueuedReportAction({
        ...input,
        matchId: sibling.id,
        version: sibling.version,
        result: played,
      }),
    ).toMatchObject({ ok: true });
    const nextBefore = await match("WINNERS", 2, 1);
    expect(nextBefore.status).toBe("PENDING");

    const sent = await sendQueuedReportAction({
      ...input,
      version: target.version,
      result: { outcome: "DQ", dqParticipantId: target.participantAId! },
    });
    expect(sent.ok).toBe(true);
    if (!sent.ok) return;
    const reported = sent.value.matches.find((m) => m.id === target.id)!;
    expect(reported).toMatchObject({
      status: "COMPLETED",
      outcome: "DQ",
      winnerId: target.participantBId,
      dqParticipantId: target.participantAId,
      version: target.version + 1,
    });
    const next = sent.value.matches.find((m) => m.id === nextBefore.id)!;
    expect(next.status).toBe("READY");
    expect(next.version).toBe(nextBefore.version + 1);
  });

  it("fails with the operation's failure for a stale version, a bad score and a Match not Ready", async () => {
    const { target, input } = await setUp();
    expect(await sendQueuedReportAction({ ...input, version: target.version + 1, result: played })).toEqual({
      ok: false,
      error: { kind: "StaleMatchVersionError", matchId: target.id, currentVersion: target.version },
    });
    expect(
      await sendQueuedReportAction({
        ...input,
        version: target.version,
        result: { outcome: "PLAYED", scoreA: 2, scoreB: 1 },
      }),
    ).toMatchObject({ ok: false, error: { kind: "RuleViolationError", rule: "INVALID_SCORE" } });

    // Round 2 has no Participants yet.
    const pending = await db.match.findFirstOrThrow({
      where: { id: { not: target.id }, tournamentId: input.tournamentId, status: "PENDING" },
    });
    expect(
      await sendQueuedReportAction({
        ...input,
        matchId: pending.id,
        version: pending.version,
        result: played,
      }),
    ).toMatchObject({ ok: false, error: { kind: "RuleViolationError", rule: "MATCH_NOT_READY" } });
    expect(
      await sendQueuedReportAction({
        ...input,
        matchId: pending.id,
        version: pending.version,
        result: { outcome: "DQ", dqParticipantId: target.participantAId! },
      }),
    ).toMatchObject({ ok: false, error: { kind: "RuleViolationError", rule: "MATCH_NOT_READY" } });
  });

  it("fails when signed out and when access was removed", async () => {
    const { target, input, organizer, tournament } = await setUp();
    session.userId = null;
    expect(await sendQueuedReportAction({ ...input, version: target.version, result: played })).toEqual({
      ok: false,
      error: { kind: "SignedOutError" },
    });

    session.userId = organizer.id;
    await db.tournamentRole.delete({
      where: { tournamentId_userId: { tournamentId: tournament.id, userId: organizer.id } },
    });
    expect(await sendQueuedReportAction({ ...input, version: target.version, result: played })).toEqual({
      ok: false,
      error: { kind: "ForbiddenError", required: "ORGANIZER" },
    });
    expect((await db.match.findUniqueOrThrow({ where: { id: target.id } })).version).toBe(target.version);
  });

  it("chains: the second report succeeds with the version from the first response", async () => {
    const { target, input, match } = await setUp();
    const sibling = await match("WINNERS", 1, 2);
    const first = await sendQueuedReportAction({
      ...input,
      matchId: sibling.id,
      version: sibling.version,
      result: played,
    });
    const second = await sendQueuedReportAction({ ...input, version: target.version, result: played });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;

    // The Match both reports feed now sits at the version the second response gave it.
    const nextId = (await match("WINNERS", 2, 1)).id;
    const afterSecond = second.value.matches.find((m) => m.id === nextId)!;
    expect(afterSecond.status).toBe("READY");

    const third = await sendQueuedReportAction({
      ...input,
      matchId: nextId,
      version: afterSecond.version,
      result: played,
    });
    expect(third).toMatchObject({ ok: true });
    // A stale copy from before the second report is refused.
    const old = first.value.matches.find((m) => m.id === nextId)!;
    expect(
      await sendQueuedReportAction({ ...input, matchId: nextId, version: old.version, result: played }),
    ).toMatchObject({ ok: false, error: { kind: "StaleMatchVersionError" } });
  });
});

describe("loadMatchAction", () => {
  it("returns the current copy, null for an unknown Match, and refuses non-staff", async () => {
    const { target, input } = await setUp();
    const read = await loadMatchAction({ tournamentId: input.tournamentId, matchId: target.id });
    expect(read).toMatchObject({
      ok: true,
      value: { id: target.id, version: target.version, status: "READY" },
    });

    await sendQueuedReportAction({ ...input, version: target.version, result: played });
    expect(await loadMatchAction({ tournamentId: input.tournamentId, matchId: target.id })).toMatchObject({
      ok: true,
      value: { status: "COMPLETED", version: target.version + 1 },
    });

    expect(
      await loadMatchAction({
        tournamentId: input.tournamentId,
        matchId: "00000000-0000-4000-8000-000000000000",
      }),
    ).toEqual({ ok: true, value: null });

    session.userId = (await createUser("Outsider")).id;
    expect(await loadMatchAction({ tournamentId: input.tournamentId, matchId: target.id })).toEqual({
      ok: false,
      error: { kind: "ForbiddenError", required: "ORGANIZER" },
    });
  });
});

// The actions take whatever the browser sends, so each one checks its input before it does anything.
describe("input validation", () => {
  const invalid = { ok: false, error: { kind: "InvalidInputError" } };

  it("rejects malformed ids on the reads, including an object that would become a Prisma filter", async () => {
    const { target, input } = await setUp();
    for (const matchId of [{ not: "" }, "", 7, undefined]) {
      expect(await loadMatchAction({ tournamentId: input.tournamentId, matchId } as never)).toMatchObject(
        invalid,
      );
    }
    for (const tournamentId of [{ not: "" }, "", null]) {
      expect(await loadMatchAction({ tournamentId, matchId: target.id } as never)).toMatchObject(invalid);
      expect(await loadBracketSnapshotAction({ tournamentId } as never)).toMatchObject(invalid);
    }
    expect(await loadBracketSnapshotAction(undefined as never)).toMatchObject(invalid);
  });

  it("rejects a bad slug and a malformed result before sending anything", async () => {
    const { target, input } = await setUp();
    const good = { ...input, version: target.version, result: played };
    const results = [
      { outcome: "PLAYED", scoreA: -1, scoreB: 0 },
      { outcome: "PLAYED", scoreA: 1.5, scoreB: 0 },
      { outcome: "PLAYED", scoreA: "3", scoreB: 0 },
      { outcome: "PLAYED", scoreA: 3 },
      { outcome: "DQ" },
      { outcome: "DQ", dqParticipantId: "" },
      { outcome: "FORFEIT", scoreA: 3, scoreB: 0 },
      null,
    ];
    for (const result of results) {
      expect(await sendQueuedReportAction({ ...good, result } as never)).toMatchObject(invalid);
    }
    for (const slug of ["../../admin", "Not A Slug", "", "a//b", { x: 1 }]) {
      expect(await sendQueuedReportAction({ ...good, slug } as never)).toMatchObject(invalid);
    }
    for (const matchId of [{ not: "" }, ""]) {
      expect(await sendQueuedReportAction({ ...good, matchId } as never)).toMatchObject(invalid);
    }
    expect(await sendQueuedReportAction({ ...good, version: -1 })).toMatchObject(invalid);

    // Nothing was sent or revalidated, and a valid one still goes through.
    expect((await db.match.findUniqueOrThrow({ where: { id: target.id } })).version).toBe(target.version);
    expect(revalidated).not.toContain("/t/../../admin/manage");
    expect(await sendQueuedReportAction(good)).toMatchObject({ ok: true });
  });
});
