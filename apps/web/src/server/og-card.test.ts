import { describe, expect, it } from "vitest";
import { siteUrl } from "@/lib/metadata/event-og";
import { ogMetadataFor } from "@/lib/metadata/og";
import { db } from "./testing/db";
import {
  setUpEvent,
  setUpSeeded,
  setUpStartedStage,
  setUpTournament,
  type StageInput,
} from "./testing/fixtures";
import { reportResult } from "./matches";
import { readCard } from "./og-card";
import { publishTournament } from "./tournaments";

const oneStage: StageInput[] = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];

describe("readCard", () => {
  it("is null for an Unpublished, deleted or unknown Tournament, Stage or Pool", async () => {
    const { tournament, admin } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: oneStage,
    });
    // Starting it published it.
    await db.tournament.update({ where: { id: tournament.id }, data: { published: false } });
    expect(await readCard(db, { tournament: tournament.slug })).toBeNull();
    expect(await readCard(db, { tournament: "no-such-one" })).toBeNull();

    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    expect(await readCard(db, { tournament: tournament.slug })).not.toBeNull();
    expect(await readCard(db, { tournament: tournament.slug, stage: "nope" })).toBeNull();
    expect(await readCard(db, { tournament: tournament.slug, stage: "bracket", pool: "9" })).toBeNull();
    // In an Event it's `/e/<event>/…`, so the standalone address finds nothing for it.
    expect(await readCard(db, { event: "no-such-event", tournament: tournament.slug })).toBeNull();

    await db.tournament.update({ where: { id: tournament.id }, data: { deletedAt: new Date() } });
    expect(await readCard(db, { tournament: tournament.slug })).toBeNull();
  });

  it("draws the Bracket for a Stage's only Pool, and the version changes with each report", async () => {
    const { tournament, admin, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: oneStage,
    });
    await publishTournament(db, admin.id, { tournamentId: tournament.id });

    const stageTarget = { tournament: tournament.slug, stage: "bracket" };
    const before = await readCard(db, stageTarget);
    expect(before?.card.body.kind).toBe("pool");
    if (before?.card.body.kind !== "pool") throw new Error("not a Pool card");
    expect(before.card.body.columns.map((c) => c.round)).toEqual(["Semis", "Finals"]);
    // Nobody is placed in the Finals yet, and the Semis hold their Participants without Scores.
    expect(before.card.body.columns[1]!.matches[0]).toEqual({
      a: { name: null, score: null, won: false, dq: false },
      b: { name: null, score: null, won: false, dq: false },
    });
    expect(before.path).toBe(`/og/t/${tournament.slug}/bracket`);

    const semi = await match("WINNERS", 1, 1);
    await reportResult(db, admin.id, {
      tournamentId: tournament.id,
      matchId: semi.id,
      version: semi.version,
      scoreA: 2,
      scoreB: 0,
    });
    const after = await readCard(db, stageTarget);
    expect(after?.version).not.toBe(before.version);
    expect(after?.path).toBe(before.path);
    expect((await readCard(db, { tournament: tournament.slug }))?.card.body.kind).toBe("running");
    const winner = after?.card.body.kind === "pool" && after.card.body.columns[1]!.matches[0]!.a.name;
    expect(winner).toBeTruthy();
  });

  it("brands a Tournament in an Event with the Event's colors, and the version follows them", async () => {
    const { event, admin } = await setUpEvent();
    const { tournament } = await setUpTournament({ eventId: event.id });
    await db.event.update({ where: { id: event.id }, data: { published: true, mainColor: "#112233" } });
    await db.tournament.update({ where: { id: tournament.id }, data: { published: true } });

    const target = { event: event.slug, tournament: tournament.slug };
    const read = await readCard(db, target);
    expect(read?.card.event).toBe("Test Event");
    expect(read?.branding).toMatchObject({ mainColor: "#112233", accentColor: null });
    expect(read?.path).toBe(`/og/e/${event.slug}/${tournament.slug}`);
    expect(await readCard(db, { tournament: tournament.slug })).toBeNull();

    await db.event.update({ where: { id: event.id }, data: { accentColor: "#ffaa00" } });
    expect((await readCard(db, target))?.version).not.toBe(read?.version);
    void admin;
  });
});

describe("ogMetadataFor with the card", () => {
  it("sets the card as a large image with its version, in an Event too", async () => {
    const { tournament, admin } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: oneStage,
    });
    await publishTournament(db, admin.id, { tournamentId: tournament.id });

    const meta = await ogMetadataFor({ tournament: tournament.slug }, db);
    const read = await readCard(db, { tournament: tournament.slug });
    const url = `${siteUrl()}/og/t/${tournament.slug}?v=${read!.version}`;
    expect(meta.openGraph?.images).toEqual([expect.objectContaining({ url, width: 1200, height: 630 })]);
    expect(meta.twitter).toMatchObject({
      card: "summary_large_image",
      images: [expect.objectContaining({ url })],
    });

    const { event } = await setUpEvent();
    const inEvent = await setUpTournament({ eventId: event.id });
    await db.event.update({ where: { id: event.id }, data: { published: true } });
    await db.tournament.update({ where: { id: inEvent.tournament.id }, data: { published: true } });
    const eventMeta = await ogMetadataFor({ event: event.slug, tournament: inEvent.tournament.slug }, db);
    expect(JSON.stringify(eventMeta.openGraph?.images)).toContain(
      `/og/e/${event.slug}/${inEvent.tournament.slug}?v=`,
    );
  });
});
