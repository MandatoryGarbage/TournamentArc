import { describe, expect, it } from "vitest";
import { ForbiddenError } from "./errors";
import { matchPanel } from "./match-panel";
import { readMatch } from "./match-read";
import { lockTournament } from "./operation";
import { participantPanel, participantsList, undoDqPreview } from "./participant-panel";
import { addStaff } from "./staff";
import { listPendingStaffInvites } from "./staff-invites";
import { rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { setUpTournament } from "./testing/fixtures";

// docs/specs/tournament-core.md §3: a staff-only operation says the same thing to a User who isn't
// Staff of a Tournament as it does for an id that doesn't exist, so it never reveals which exist.
// (bracketSnapshot, matchQueue and searchPlayers have the same test next to their other tests.)

const MISSING = "00000000-0000-4000-8000-000000000000";

type Operation = (userId: string, tournamentId: string) => Promise<unknown>;

const operations: Record<string, Operation> = {
  lockTournament: (userId, tournamentId) =>
    db.$transaction((tx) => lockTournament(tx, tournamentId, userId, "ORGANIZER")),
  addStaff: (userId, tournamentId) => addStaff(db, userId, { tournamentId, userId, role: "ORGANIZER" }),
  matchPanel: (userId, tournamentId) => matchPanel(db, userId, { tournamentId, matchId: "any" }),
  readMatch: (userId, tournamentId) => readMatch(db, userId, { tournamentId, matchId: "any" }),
  participantsList: (userId, tournamentId) => participantsList(db, userId, { tournamentId }),
  participantPanel: (userId, tournamentId) =>
    participantPanel(db, userId, { tournamentId, participantId: "any" }),
  undoDqPreview: (userId, tournamentId) => undoDqPreview(db, userId, { tournamentId, participantId: "any" }),
};

describe.each(Object.entries(operations))("%s", (_name, run) => {
  it("gives a non-staff User the same error for a Tournament as for an id that doesn't exist", async () => {
    const { tournament, outsider } = await setUpTournament();

    const notStaff = await rejectionOf(run(outsider.id, tournament.id));
    const missing = await rejectionOf(run(outsider.id, MISSING));

    expect(notStaff).toBeInstanceOf(ForbiddenError);
    expect(missing).toEqual(notStaff);
  });
});

describe("Admin-only operations", () => {
  it("lockTournament gives an Organizer ForbiddenError, and the same error as a missing id for non-staff", async () => {
    const { tournament, organizer, outsider } = await setUpTournament();
    const lock = (userId: string, id: string) =>
      db.$transaction((tx) => lockTournament(tx, id, userId, "ADMIN"));

    const asOrganizer = await rejectionOf(lock(organizer.id, tournament.id));
    const asOutsider = await rejectionOf(lock(outsider.id, tournament.id));
    const missing = await rejectionOf(lock(outsider.id, MISSING));

    expect(asOrganizer).toBeInstanceOf(ForbiddenError);
    expect((asOrganizer as ForbiddenError).required).toBe("ADMIN");
    expect(asOutsider).toEqual(asOrganizer);
    expect(missing).toEqual(asOrganizer);
  });

  it("listPendingStaffInvites gives non-staff the same error as a missing id", async () => {
    const { tournament, outsider } = await setUpTournament();

    const notStaff = await rejectionOf(
      listPendingStaffInvites(db, outsider.id, { tournamentId: tournament.id }),
    );
    const missing = await rejectionOf(listPendingStaffInvites(db, outsider.id, { tournamentId: MISSING }));

    expect(notStaff).toBeInstanceOf(ForbiddenError);
    expect(missing).toEqual(notStaff);
  });
});
