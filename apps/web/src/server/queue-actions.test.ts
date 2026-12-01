import { describe, expect, it, vi } from "vitest";
import {
  callMatchAction,
  reportResultAction,
  uncallMatchAction,
} from "@/app/t/[tournament]/manage/queue/actions";
import { matchQueue } from "./match-queue";
import { db } from "./testing/db";
import { setUpStartedStage } from "./testing/fixtures";

// The Match queue's Server Actions against the test database, as the signed-in Organizer.
const session = vi.hoisted(() => ({ userId: "" }));
const revalidated = vi.hoisted(() => [] as string[]);
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => revalidated.push(path) }));
vi.mock("@/server/auth", () => ({ requireUser: async () => ({ id: session.userId }) }));
vi.mock("./db", async () => {
  const { db } = await import("./testing/db");
  return { getDb: () => db };
});

describe("the Match queue actions", () => {
  it("calls, uncalls and reports; a reported Match leaves the queue and the next ones show", async () => {
    const { tournament, organizer, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 8,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 3 }],
    });
    session.userId = organizer.id;
    const queue = () => matchQueue(db, organizer.id, { tournamentId: tournament.id });
    const target = await match("WINNERS", 1, 1);
    const input = { tournamentId: tournament.id, slug: tournament.slug, matchId: target.id };

    expect(await callMatchAction({ ...input, version: target.version })).toMatchObject({ ok: true });
    expect((await queue())[0]).toMatchObject({ matchId: target.id, status: "IN_PROGRESS" });
    const called = await match("WINNERS", 1, 1);
    expect(await uncallMatchAction({ ...input, version: called.version })).toMatchObject({ ok: true });
    const ready = await match("WINNERS", 1, 1);

    // 2–1 in a First To 3 is refused by the server too.
    const refused = await reportResultAction({ ...input, version: ready.version, scoreA: 2, scoreB: 1 });
    expect(refused).toMatchObject({ ok: false });
    expect(await queue()).toHaveLength(4);

    const reported = await reportResultAction({ ...input, version: ready.version, scoreA: 3, scoreB: 1 });
    expect(reported).toMatchObject({ ok: true });
    expect((await queue()).map((r) => r.matchId)).not.toContain(target.id);
    expect(await queue()).toHaveLength(3);
    expect(revalidated).toContain(`/t/${tournament.slug}/manage/queue`);
  });
});
