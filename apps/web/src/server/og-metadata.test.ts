import { describe, expect, it } from "vitest";
import { ogMetadataFor } from "@/lib/metadata/og";
import { db } from "./testing/db";
import { setUpSeeded, setUpStartedStage, type StageInput } from "./testing/fixtures";
import { editTournamentSettings, publishTournament } from "./tournaments";

const oneStage: StageInput[] = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];

describe("ogMetadataFor", () => {
  it("has tags for a Published Tournament, Stage and Pool", async () => {
    const { tournament, admin } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: oneStage,
    });
    await publishTournament(db, admin.id, { tournamentId: tournament.id });

    const t = await ogMetadataFor({ tournament: tournament.slug }, db);
    expect(t.openGraph?.title).toBe(tournament.name);
    expect(t.description).toMatch(/Started · 4 Participants$/);

    const page = await import("@/server/tournament-page").then((m) =>
      m.tournamentPage(db, null, { slug: tournament.slug }),
    );
    const stage = page.stages[0]!;
    const s = await ogMetadataFor({ tournament: tournament.slug, stage: stage.slug }, db);
    expect(s.title).toBe(`${stage.name} · ${tournament.name}`);
    const p = await ogMetadataFor({ tournament: tournament.slug, stage: stage.slug, pool: "1" }, db);
    expect(p.title).toContain("Pool 1");
  });

  it("puts a Draft Tournament's start in its description, in the venue's time zone", async () => {
    const { tournament, admin } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: oneStage,
    });
    await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      schedule: { startsAt: "2027-03-13T19:00", timeZone: "America/New_York" },
    });
    await publishTournament(db, admin.id, { tournamentId: tournament.id });

    const t = await ogMetadataFor({ tournament: tournament.slug }, db);
    expect(t.description).toMatch(/Draft · 4 Participants · Sat, Mar 13 · 7:00 PM EST$/);
  });

  it("gives nothing away for an Unpublished Tournament", async () => {
    const { tournament } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: oneStage,
    });
    expect(await ogMetadataFor({ tournament: tournament.slug }, db)).toEqual({});
    expect(await ogMetadataFor({ tournament: tournament.slug, stage: "x", pool: "1" }, db)).toEqual({});
  });

  it("gives nothing for unknown Tournaments, Stages and Pools", async () => {
    expect(await ogMetadataFor({ tournament: "no-such-one" }, db)).toEqual({});
    const { tournament, admin } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: oneStage,
    });
    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    expect(await ogMetadataFor({ tournament: tournament.slug, stage: "nope" }, db)).toEqual({});
  });
});
