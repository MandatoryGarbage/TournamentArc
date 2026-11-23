import { describe, expect, it } from "vitest";
import { NotFoundError } from "./errors";
import { db } from "./testing/db";
import { setUpTournament } from "./testing/fixtures";
import { publishTournament } from "./tournaments";
import { canViewTournament, requireVisibleTournament, visibleTo, type ViewerId } from "./visibility";

describe("Tournament visibility", () => {
  it("hides an Unpublished Tournament from a signed-out visitor and Users who aren't staff", async () => {
    const { tournament, outsider } = await setUpTournament();

    for (const viewer of [null, outsider.id]) {
      expect(await canViewTournament(db, tournament.id, viewer)).toBe(false);
      await expect(requireVisibleTournament(db, tournament.id, viewer)).rejects.toThrow(NotFoundError);
    }
  });

  it("shows an Unpublished Tournament to its Admins and Organizers", async () => {
    const { tournament, admin, organizer } = await setUpTournament();

    for (const viewer of [admin.id, organizer.id]) {
      expect(await canViewTournament(db, tournament.id, viewer)).toBe(true);
      expect(await requireVisibleTournament(db, tournament.id, viewer)).toMatchObject({ id: tournament.id });
    }
  });

  it("shows a Published Tournament to everyone, signed in or not", async () => {
    const { tournament, admin, organizer, outsider } = await setUpTournament();
    await publishTournament(db, admin.id, { tournamentId: tournament.id });

    for (const viewer of [null, outsider.id, organizer.id, admin.id]) {
      expect(await canViewTournament(db, tournament.id, viewer)).toBe(true);
      expect(await requireVisibleTournament(db, tournament.id, viewer)).toMatchObject({
        id: tournament.id,
        published: true,
      });
    }
  });

  it("treats a Tournament that doesn't exist the same as a hidden one", async () => {
    const { admin } = await setUpTournament();
    expect(await canViewTournament(db, "missing", admin.id)).toBe(false);
    const error = await requireVisibleTournament(db, "missing", null).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error).toMatchObject({ entity: "Tournament", id: "missing" });
  });

  it("filters lists of Tournaments the same way", async () => {
    const [hidden, shown] = await Promise.all([setUpTournament(), setUpTournament()]);
    await publishTournament(db, shown.admin.id, { tournamentId: shown.tournament.id });
    const ids = [hidden.tournament.id, shown.tournament.id];

    const visibleIds = async (viewer: ViewerId) =>
      (
        await db.tournament.findMany({
          where: { AND: [{ id: { in: ids } }, visibleTo(viewer)] },
          select: { id: true },
        })
      ).map((t) => t.id);

    expect(await visibleIds(null)).toEqual([shown.tournament.id]);
    expect(await visibleIds(hidden.outsider.id)).toEqual([shown.tournament.id]);
    expect((await visibleIds(hidden.organizer.id)).sort()).toEqual([...ids].sort());
  });
});
