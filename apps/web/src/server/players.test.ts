import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ForbiddenError, InvalidInputError } from "./errors";
import { addParticipant } from "./participants";
import { searchPlayers } from "./players";
import { rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { createPlayer, createUser, setUpTournament } from "./testing/fixtures";

// Players are shared by every Tournament, and other test files create them too, so each test
// searches for a token of its own that only its Players' names contain.
function token(): string {
  return `q${randomUUID().slice(0, 8)}`;
}

describe("searchPlayers", () => {
  it("ignores case and lists names that start with the text before the other matches", async () => {
    const { tournament, admin } = await setUpTournament();
    const t = token();
    await createPlayer(`Zed ${t}`);
    await createPlayer(`${t.toUpperCase()} Beth`);
    await createPlayer(`Amy ${t.toUpperCase()}`);
    await createPlayer(`${t} Alex`);
    await createPlayer("Someone else");

    const results = await searchPlayers(db, admin.id, { tournamentId: tournament.id, query: t });

    expect(results.map((r) => r.name)).toEqual([
      `${t} Alex`,
      `${t.toUpperCase()} Beth`,
      `Amy ${t.toUpperCase()}`,
      `Zed ${t}`,
    ]);
  });

  it("matches typed text in any case", async () => {
    const { tournament, admin } = await setUpTournament();
    const t = token();
    const player = await createPlayer(`${t} Kim`);

    const results = await searchPlayers(db, admin.id, {
      tournamentId: tournament.id,
      query: `${t.toUpperCase()} KI`,
    });

    expect(results).toEqual([
      {
        playerId: player.id,
        name: `${t} Kim`,
        isParticipant: false,
        eventEntryCount: null,
        eventLimit: null,
      },
    ]);
  });

  it("returns at most `limit` Players, filling up with prefix matches first", async () => {
    const { tournament, admin } = await setUpTournament();
    const t = token();
    for (const name of [`${t} A`, `${t} B`, `${t} C`, `X ${t}`, `Y ${t}`]) await createPlayer(name);

    const three = await searchPlayers(db, admin.id, { tournamentId: tournament.id, query: t, limit: 3 });
    const four = await searchPlayers(db, admin.id, { tournamentId: tournament.id, query: t, limit: 4 });

    expect(three.map((r) => r.name)).toEqual([`${t} A`, `${t} B`, `${t} C`]);
    expect(four.map((r) => r.name)).toEqual([`${t} A`, `${t} B`, `${t} C`, `X ${t}`]);
  });

  it("returns 10 Players by default", async () => {
    const { tournament, admin } = await setUpTournament();
    const t = token();
    await db.player.createMany({ data: Array.from({ length: 12 }, (_, i) => ({ name: `${t} ${i}` })) });

    const results = await searchPlayers(db, admin.id, { tournamentId: tournament.id, query: t });

    expect(results).toHaveLength(10);
  });

  it("treats % and _ as plain characters", async () => {
    const { tournament, admin } = await setUpTournament();
    const t = token();
    await createPlayer(`${t} 100%`);
    await createPlayer(`${t} 1000`);

    const percent = await searchPlayers(db, admin.id, { tournamentId: tournament.id, query: `${t} 100%` });
    const underscore = await searchPlayers(db, admin.id, { tournamentId: tournament.id, query: `${t} 10_0` });

    expect(percent.map((r) => r.name)).toEqual([`${t} 100%`]);
    expect(underscore).toEqual([]);
  });

  it("flags Players who are already Participants in this Tournament, and only this one", async () => {
    const [here, elsewhere] = await Promise.all([setUpTournament(), setUpTournament()]);
    const t = token();
    const entered = await createPlayer(`${t} Entered`);
    const enteredElsewhere = await createPlayer(`${t} Elsewhere`);
    const fresh = await createPlayer(`${t} Fresh`);
    await addParticipant(db, here.admin.id, {
      tournamentId: here.tournament.id,
      player: { playerId: entered.id },
      entryName: "E",
    });
    await addParticipant(db, elsewhere.admin.id, {
      tournamentId: elsewhere.tournament.id,
      player: { playerId: enteredElsewhere.id },
      entryName: "EE",
    });

    const results = await searchPlayers(db, here.admin.id, { tournamentId: here.tournament.id, query: t });

    expect(results).toEqual([
      {
        playerId: enteredElsewhere.id,
        name: `${t} Elsewhere`,
        isParticipant: false,
        eventEntryCount: null,
        eventLimit: null,
      },
      {
        playerId: entered.id,
        name: `${t} Entered`,
        isParticipant: true,
        eventEntryCount: null,
        eventLimit: null,
      },
      {
        playerId: fresh.id,
        name: `${t} Fresh`,
        isParticipant: false,
        eventEntryCount: null,
        eventLimit: null,
      },
    ]);
  });

  it("leaves out Players linked to a User, whole name or part of it", async () => {
    const { tournament, admin } = await setUpTournament();
    const t = token();
    const user = await createUser();
    await db.player.create({ data: { name: `${t} Linked`, userId: user.id } });
    const typed = await createPlayer(`${t} Typed`);

    for (const query of [`${t} Linked`, `${t} Lin`, t.slice(0, 6)]) {
      const results = await searchPlayers(db, admin.id, { tournamentId: tournament.id, query });
      expect(results.map((r) => r.name)).not.toContain(`${t} Linked`);
    }
    const all = await searchPlayers(db, admin.id, { tournamentId: tournament.id, query: t });
    expect(all).toEqual([
      {
        playerId: typed.id,
        name: `${t} Typed`,
        isParticipant: false,
        eventEntryCount: null,
        eventLimit: null,
      },
    ]);
  });

  it("still finds an Admin-typed Player who is already a Participant", async () => {
    const { tournament, admin } = await setUpTournament();
    const t = token();
    const typed = await createPlayer(`${t} Typed`);
    await addParticipant(db, admin.id, {
      tournamentId: tournament.id,
      player: { playerId: typed.id },
      entryName: "T",
    });

    const results = await searchPlayers(db, admin.id, { tournamentId: tournament.id, query: `${t} Typed` });

    expect(results).toEqual([
      {
        playerId: typed.id,
        name: `${t} Typed`,
        isParticipant: true,
        eventEntryCount: null,
        eventLimit: null,
      },
    ]);
  });

  it("rejects Organizers and Users with no role in the Tournament", async () => {
    const { tournament, organizer, outsider } = await setUpTournament();

    for (const user of [organizer, outsider]) {
      const error = await rejectionOf(
        searchPlayers(db, user.id, { tournamentId: tournament.id, query: "a" }),
      );
      expect(error).toBeInstanceOf(ForbiddenError);
      expect((error as ForbiddenError).required).toBe("ADMIN");
    }
  });

  it("rejects a Tournament that doesn't exist like one the User isn't Admin of", async () => {
    const { admin } = await setUpTournament();

    const error = await rejectionOf(searchPlayers(db, admin.id, { tournamentId: "missing", query: "a" }));

    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).required).toBe("ADMIN");
  });

  it("rejects blank text", async () => {
    const { tournament, admin } = await setUpTournament();

    const error = await rejectionOf(
      searchPlayers(db, admin.id, { tournamentId: tournament.id, query: "  " }),
    );

    expect(error).toBeInstanceOf(InvalidInputError);
  });
});
