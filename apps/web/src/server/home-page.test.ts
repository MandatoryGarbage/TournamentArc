import { describe, expect, it } from "vitest";
import { homePageData } from "./home-page";
import { db } from "./testing/db";
import { homeTournaments, myTournamentItems } from "./testing/lists";
import { setUpTournament } from "./testing/fixtures";
import { publishTournament } from "./tournaments";

describe("homePageData", () => {
  it("signed out has no My Tournaments and lists only Published Tournaments", async () => {
    const published = await setUpTournament();
    await publishTournament(db, published.admin.id, { tournamentId: published.tournament.id });
    const unpublished = await setUpTournament();

    const data = await homePageData(db, null);

    expect(data.mine).toBeNull();
    const ids = homeTournaments(data.tournaments).map((t) => t.tournamentId);
    expect(ids).toContain(published.tournament.id);
    expect(ids).not.toContain(unpublished.tournament.id);
  });

  it("signed in adds My Tournaments, including Unpublished ones the User is staff on", async () => {
    const unpublished = await setUpTournament();
    const other = await setUpTournament();

    const data = await homePageData(db, unpublished.admin.id);

    expect(myTournamentItems(data.mine ?? []).map((t) => t.tournamentId)).toEqual([
      unpublished.tournament.id,
    ]);
    expect(data.mine?.[0]).toMatchObject({ published: false, role: "ADMIN" });
    const ids = homeTournaments(data.tournaments).map((t) => t.tournamentId);
    expect(ids).not.toContain(other.tournament.id);
    expect(ids).not.toContain(unpublished.tournament.id);
  });
});
