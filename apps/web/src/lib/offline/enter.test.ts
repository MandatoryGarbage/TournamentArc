import { describe, expect, it } from "vitest";
import { checkReport, discard, editQueued, enqueue, previewDiscard, previewEdit } from "./enter";
import { projectQueue } from "./project";
import { aWins, bWins, dq, makeSnapshot, played, queueReport, rowAt, winnersAt, losersAt } from "./testing";

const ids = (rs: readonly { id: string }[]) => rs.map((r) => r.id);

/** Four Round 1 reports, two Round 2 Matches' worth of chain: r11, r12 → r21; r13, r14 → r22; r21, r22 → r31. */
function chained() {
  const snapshot = makeSnapshot({ seeds: 8 });
  let queue = queueReport(snapshot, [], winnersAt(1, 1), aWins, "r11");
  queue = queueReport(snapshot, queue, winnersAt(1, 2), aWins, "r12");
  queue = queueReport(snapshot, queue, winnersAt(1, 3), aWins, "r13");
  queue = queueReport(snapshot, queue, winnersAt(1, 4), aWins, "r14");
  queue = queueReport(snapshot, queue, winnersAt(2, 1), aWins, "r21");
  queue = queueReport(snapshot, queue, winnersAt(2, 2), aWins, "r22");
  queue = queueReport(snapshot, queue, winnersAt(3, 1), aWins, "r31");
  return { snapshot, queue };
}

describe("enqueue", () => {
  it("appends as queued with a strictly increasing seq, generating an id when none is given", () => {
    const snapshot = makeSnapshot();
    const m = rowAt(snapshot.matches, winnersAt(1, 1));
    const base = {
      matchId: m.id,
      position: winnersAt(1, 1),
      participantAId: m.participantAId!,
      participantBId: m.participantBId!,
      result: aWins,
    };
    const one = enqueue([], base);
    const two = enqueue(one, { ...base, id: "given" });
    expect(one[0]).toMatchObject({ seq: 1, status: "queued" });
    expect(one[0]!.id).toBeTruthy();
    expect(two[1]).toMatchObject({ id: "given", seq: 2, status: "queued" });
    expect(enqueue([{ ...two[1]!, seq: 9, status: "sent" }], base)[1]!.seq).toBe(10);
  });
});

describe("checkReport", () => {
  it("accepts a valid report, also on a Match that only the queue made Ready", () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    let queue = queueReport(snapshot, [], winnersAt(1, 1), aWins);
    queue = queueReport(snapshot, queue, winnersAt(1, 2), aWins);
    const next = rowAt(projectQueue(snapshot, queue).matches, winnersAt(2, 1));
    expect(
      checkReport(snapshot, queue, {
        matchId: next.id,
        position: winnersAt(2, 1),
        participantAId: next.participantAId!,
        participantBId: next.participantBId!,
        result: aWins,
      }),
    ).toEqual({ ok: true });
  });

  it("rejects an invalid Score at once, with the engine's message", () => {
    const snapshot = makeSnapshot();
    const m = rowAt(snapshot.matches, winnersAt(1, 1));
    const verdict = checkReport(snapshot, [], {
      matchId: m.id,
      position: winnersAt(1, 1),
      participantAId: m.participantAId!,
      participantBId: m.participantBId!,
      result: played(5, 1),
    });
    expect(verdict.ok).toBe(false);
    expect(!verdict.ok && verdict.message).toContain("isn't a valid Score");
    expect(!verdict.ok && verdict.reason).toBe("invalidScore");
  });

  it("says which check failed: not ready for a Match that isn't Ready, not in the Match for a stranger's DQ", () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    const pending = rowAt(snapshot.matches, winnersAt(2, 1));
    const notReady = checkReport(snapshot, [], {
      matchId: pending.id,
      position: winnersAt(2, 1),
      participantAId: "x",
      participantBId: "y",
      result: aWins,
    });
    expect(!notReady.ok && notReady.reason).toBe("notReady");

    const m = rowAt(snapshot.matches, winnersAt(1, 1));
    const stranger = checkReport(snapshot, [], {
      matchId: m.id,
      position: winnersAt(1, 1),
      participantAId: m.participantAId!,
      participantBId: m.participantBId!,
      // A seeded Participant, but of another Match.
      result: { outcome: "DQ", dqParticipantId: rowAt(snapshot.matches, winnersAt(1, 2)).participantAId! },
    });
    expect(!stranger.ok && stranger.reason).toBe("notInMatch");
  });
});

describe("editing a Queued report", () => {
  it("clears the dependents when the winner changes, and the preview lists the same ones", () => {
    const { snapshot, queue } = chained();
    const preview = previewEdit(snapshot, queue, "r11", bWins);
    expect(ids(preview)).toEqual(["r21", "r31"]);

    const edited = editQueued(snapshot, queue, "r11", bWins);
    expect(edited.ok).toBe(true);
    expect(ids(edited.cleared)).toEqual(["r21", "r31"]);
    expect(ids(edited.queue)).toEqual(["r11", "r12", "r13", "r14", "r22"]);
    expect(edited.queue[0]).toMatchObject({ id: "r11", seq: 1, status: "queued", result: bWins });

    // The edited queue projects cleanly, with the other Participant advancing.
    const projection = projectQueue(snapshot, edited.queue);
    expect(projection.queue).toEqual(edited.queue);
    const first = rowAt(snapshot.matches, winnersAt(1, 1));
    expect(rowAt(projection.matches, winnersAt(2, 1)).participantAId).toBe(first.participantBId);
    expect(rowAt(projection.matches, winnersAt(2, 1)).status).toBe("READY");
  });

  it("clears nothing for a preview of an unchanged winner", () => {
    const { snapshot, queue } = chained();
    expect(previewEdit(snapshot, queue, "r11", played(2, 1))).toEqual([]);
  });

  it("keeps the dependents when only the Score changes", () => {
    const { snapshot, queue } = chained();
    const edited = editQueued(snapshot, queue, "r11", played(2, 1));
    expect(edited.ok && edited.cleared).toEqual([]);
    expect(ids(edited.queue)).toEqual(ids(queue));
    expect(edited.queue[0]!.result).toEqual(played(2, 1));
    expect(projectQueue(snapshot, edited.queue).queue).toEqual(edited.queue);
  });

  it("keeps the dependents when a DQ is turned into a played result with the same winner", () => {
    const { snapshot, queue } = chained();
    const loser = rowAt(snapshot.matches, winnersAt(1, 1)).participantBId!;
    const asDq = editQueued(snapshot, queue, "r11", dq(loser));
    expect(asDq.ok && asDq.cleared).toEqual([]);
    expect(editQueued(snapshot, asDq.queue, "r11", aWins).cleared).toEqual([]);
  });

  it("clears the dependents when the DQ changes the winner", () => {
    const { snapshot, queue } = chained();
    const a = rowAt(snapshot.matches, winnersAt(1, 1)).participantAId!;
    expect(ids(editQueued(snapshot, queue, "r11", dq(a)).cleared)).toEqual(["r21", "r31"]);
  });

  it("changes nothing when the new result isn't valid", () => {
    const { snapshot, queue } = chained();
    const edited = editQueued(snapshot, queue, "r11", played(7, 0));
    expect(edited.ok).toBe(false);
    expect(!edited.ok && edited.message).toContain("isn't a valid Score");
    expect(edited.queue).toEqual(queue);
    expect(edited.cleared).toEqual([]);
  });

  it("only edits a report that is queued", () => {
    const { snapshot, queue } = chained();
    for (const status of ["sending", "conflict", "blocked", "notAllowed"] as const) {
      const held = queue.map((r) => (r.id === "r11" ? { ...r, status } : r));
      expect(editQueued(snapshot, held, "r11", bWins).ok).toBe(false);
    }
    expect(editQueued(snapshot, queue, "nope", bWins).ok).toBe(false);
  });

  it("follows the loser too in Double Elimination", () => {
    const snapshot = makeSnapshot({ format: "doubleElimination", seeds: 4 });
    let queue = queueReport(snapshot, [], winnersAt(1, 1), aWins, "w11");
    queue = queueReport(snapshot, queue, winnersAt(1, 2), aWins, "w12");
    queue = queueReport(snapshot, queue, losersAt(1, 1), aWins, "l11");
    expect(ids(previewEdit(snapshot, queue, "w11", bWins))).toEqual(["l11"]);
  });
});

describe("discarding a Queued report", () => {
  it("removes the report with its transitive dependents only, and the preview lists them", () => {
    const { snapshot, queue } = chained();
    expect(ids(previewDiscard(snapshot, queue, "r11"))).toEqual(["r21", "r31"]);
    const result = discard(snapshot, queue, "r11");
    expect(ids(result.removed)).toEqual(["r11", "r21", "r31"]);
    expect(ids(result.queue)).toEqual(["r12", "r13", "r14", "r22"]);
  });

  it("leaves independent reports alone", () => {
    const { snapshot, queue } = chained();
    const result = discard(snapshot, queue, "r13");
    expect(ids(result.removed)).toEqual(["r13", "r22", "r31"]);
    expect(ids(result.queue)).toEqual(["r11", "r12", "r14", "r21"]);
    expect(ids(discard(snapshot, queue, "r31").removed)).toEqual(["r31"]);
  });

  it("discards a Conflict on its own, so the reports it holds can be checked again", () => {
    const { snapshot, queue } = chained();
    const held = queue.map((r) => (r.id === "r11" ? { ...r, status: "conflict" as const } : r));
    expect(previewDiscard(snapshot, held, "r11")).toEqual([]);
    const result = discard(snapshot, held, "r11");
    expect(ids(result.removed)).toEqual(["r11"]);
    expect(ids(result.queue)).toContain("r21");
  });

  it("does nothing for an unknown id", () => {
    const { snapshot, queue } = chained();
    expect(discard(snapshot, queue, "nope")).toEqual({ queue, removed: [] });
  });
});
