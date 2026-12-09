import type { LiveUpdateEvent } from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";
import {
  checkInParticipant,
  closeCheckIn,
  openCheckIn,
  removeNotCheckedIn,
  setCheckInEnabled,
  undoCheckIn,
} from "./check-in";
import { ForbiddenError, NotFoundError } from "./errors";
import type { LiveUpdatePublisher } from "./live-updates";
import { participantsScreen } from "./participant-panel";
import { addParticipant } from "./participants";
import { setRegistrationOpen } from "./self-registration";
import { publishTournament } from "./tournaments";
import { setupPage } from "./setup-page";
import { startStage } from "./start-stage";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import {
  createPlayer,
  enterParticipants,
  setTournamentStatus,
  setUpEvent,
  setUpSeeded,
  setUpTournament,
} from "./testing/fixtures";

// docs/specs/registration.md §6: check-in run by staff.

const singleStage = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];

function recordingPublisher() {
  const published: LiveUpdateEvent[] = [];
  const publisher: LiveUpdatePublisher = {
    async publish(events) {
      published.push(...events);
    },
  };
  return { publisher, published };
}

const tournamentRow = (id: string) => db.tournament.findUniqueOrThrow({ where: { id } });
const participantRow = (id: string) => db.participant.findUniqueOrThrow({ where: { id } });

/** A Draft Tournament with check-in on and `count` Participants. */
async function withCheckIn(count = 4) {
  const setup = await setUpTournament();
  const participants = await enterParticipants(setup.tournament.id, count);
  await setCheckInEnabled(db, setup.admin.id, { tournamentId: setup.tournament.id, enabled: true });
  return { ...setup, participants, input: { tournamentId: setup.tournament.id } };
}

describe("turning check-in on and off", () => {
  it("is off by default and closed", async () => {
    const { tournament } = await setUpTournament();
    expect(await tournamentRow(tournament.id)).toMatchObject({ checkInEnabled: false, checkInOpen: false });
  });

  it("is turned on and off by an Admin, and turning it off closes it", async () => {
    const { tournament, admin } = await setUpTournament();
    const input = { tournamentId: tournament.id };

    await setCheckInEnabled(db, admin.id, { ...input, enabled: true });
    await openCheckIn(db, admin.id, input);
    expect(await tournamentRow(tournament.id)).toMatchObject({ checkInEnabled: true, checkInOpen: true });

    await setCheckInEnabled(db, admin.id, { ...input, enabled: false });
    expect(await tournamentRow(tournament.id)).toMatchObject({ checkInEnabled: false, checkInOpen: false });
  });

  it("is refused for Organizers and Users who aren't staff", async () => {
    const { tournament, organizer, outsider } = await setUpTournament();
    for (const user of [organizer, outsider]) {
      await expect(
        setCheckInEnabled(db, user.id, { tournamentId: tournament.id, enabled: true }),
      ).rejects.toThrow(ForbiddenError);
    }
    expect((await tournamentRow(tournament.id)).checkInEnabled).toBe(false);
  });

  it("is only possible in Draft", async () => {
    const { tournament, admin } = await setUpTournament();
    await setTournamentStatus(tournament.id, "STARTED");
    await expectRuleViolation(
      setCheckInEnabled(db, admin.id, { tournamentId: tournament.id, enabled: true }),
      "TOURNAMENT_NOT_DRAFT",
    );
  });
});

describe("opening and closing check-in", () => {
  it("is done by an Admin, and closing removes nobody", async () => {
    const { admin, participants, input, tournament } = await withCheckIn();

    await openCheckIn(db, admin.id, input);
    expect((await tournamentRow(tournament.id)).checkInOpen).toBe(true);
    await openCheckIn(db, admin.id, input);
    expect((await tournamentRow(tournament.id)).checkInOpen).toBe(true);

    await closeCheckIn(db, admin.id, input);
    expect((await tournamentRow(tournament.id)).checkInOpen).toBe(false);
    expect(await db.participant.count({ where: { tournamentId: tournament.id } })).toBe(participants.length);
  });

  it("needs check-in turned on", async () => {
    const { tournament, admin } = await setUpTournament();
    await expectRuleViolation(openCheckIn(db, admin.id, { tournamentId: tournament.id }), "CHECK_IN_OFF");
    await expectRuleViolation(closeCheckIn(db, admin.id, { tournamentId: tournament.id }), "CHECK_IN_OFF");
  });

  it("is only possible in Draft", async () => {
    const { admin, input, tournament } = await withCheckIn();
    await openCheckIn(db, admin.id, input);
    await setTournamentStatus(tournament.id, "STARTED");

    await expectRuleViolation(closeCheckIn(db, admin.id, input), "TOURNAMENT_NOT_DRAFT");
    await expectRuleViolation(openCheckIn(db, admin.id, input), "TOURNAMENT_NOT_DRAFT");
  });

  it("is refused for Organizers and Users who aren't staff", async () => {
    const { organizer, outsider, input } = await withCheckIn();
    for (const user of [organizer, outsider]) {
      await expect(openCheckIn(db, user.id, input)).rejects.toThrow(ForbiddenError);
      await expect(closeCheckIn(db, user.id, input)).rejects.toThrow(ForbiddenError);
    }
  });

  it("opens whether or not registration is open", async () => {
    const { admin, input, tournament } = await withCheckIn();
    await openCheckIn(db, admin.id, input);
    expect((await tournamentRow(tournament.id)).checkInOpen).toBe(true);
  });

  it("closes registration when opened, and registration stays closed until check-in closes", async () => {
    const { admin, input, tournament } = await withCheckIn();
    await publishTournament(db, admin.id, input);
    await setRegistrationOpen(db, admin.id, { ...input, open: true });

    await openCheckIn(db, admin.id, input);
    expect(await tournamentRow(tournament.id)).toMatchObject({ checkInOpen: true, registrationOpen: false });
    await expectRuleViolation(setRegistrationOpen(db, admin.id, { ...input, open: true }), "CHECK_IN_OPEN");

    // Closing check-in doesn't reopen registration by itself, but the Admin can.
    await closeCheckIn(db, admin.id, input);
    expect((await tournamentRow(tournament.id)).registrationOpen).toBe(false);
    await setRegistrationOpen(db, admin.id, { ...input, open: true });
    expect((await tournamentRow(tournament.id)).registrationOpen).toBe(true);
  });
});

describe("an Organizer checking someone in", () => {
  it("records when and by whom, whether or not check-in is open", async () => {
    const { organizer, admin, participants, input } = await withCheckIn();
    const [first, second] = participants;

    const before = Date.now();
    await checkInParticipant(db, organizer.id, { ...input, participantId: first!.id });
    await openCheckIn(db, admin.id, input);
    await checkInParticipant(db, admin.id, { ...input, participantId: second!.id });

    const a = await participantRow(first!.id);
    expect(a.checkedInById).toBe(organizer.id);
    expect(a.checkedInAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect((await participantRow(second!.id)).checkedInById).toBe(admin.id);
  });

  it("keeps the first check-in when someone checks the same Participant in again", async () => {
    const { organizer, admin, participants, input } = await withCheckIn();
    const participantId = participants[0]!.id;
    await checkInParticipant(db, organizer.id, { ...input, participantId });
    const first = await participantRow(participantId);

    await checkInParticipant(db, admin.id, { ...input, participantId });

    expect(await participantRow(participantId)).toMatchObject({
      checkedInAt: first.checkedInAt,
      checkedInById: organizer.id,
    });
  });

  it("works for a Player who has no User", async () => {
    const { organizer, participants, input } = await withCheckIn();
    const participant = participants[0]!;
    expect((await db.player.findUniqueOrThrow({ where: { id: participant.playerId } })).userId).toBeNull();
    await checkInParticipant(db, organizer.id, { ...input, participantId: participant.id });
    expect((await participantRow(participant.id)).checkedInAt).not.toBeNull();
  });

  it("can be undone by an Organizer", async () => {
    const { organizer, participants, input } = await withCheckIn();
    const participantId = participants[0]!.id;
    await checkInParticipant(db, organizer.id, { ...input, participantId });

    await undoCheckIn(db, organizer.id, { ...input, participantId });

    expect(await participantRow(participantId)).toMatchObject({ checkedInAt: null, checkedInById: null });
  });

  it("is refused for Users who aren't staff", async () => {
    const { outsider, participants, input } = await withCheckIn();
    const participantId = participants[0]!.id;
    await expect(checkInParticipant(db, outsider.id, { ...input, participantId })).rejects.toThrow(
      ForbiddenError,
    );
    await expect(undoCheckIn(db, outsider.id, { ...input, participantId })).rejects.toThrow(ForbiddenError);
  });

  it("needs check-in turned on and the Tournament in Draft", async () => {
    const off = await setUpTournament();
    const [participant] = await enterParticipants(off.tournament.id, 1);
    await expectRuleViolation(
      checkInParticipant(db, off.organizer.id, {
        tournamentId: off.tournament.id,
        participantId: participant!.id,
      }),
      "CHECK_IN_OFF",
    );

    const { organizer, participants, input, tournament } = await withCheckIn();
    await setTournamentStatus(tournament.id, "STARTED");
    await expectRuleViolation(
      checkInParticipant(db, organizer.id, { ...input, participantId: participants[0]!.id }),
      "TOURNAMENT_NOT_DRAFT",
    );
    await expectRuleViolation(
      undoCheckIn(db, organizer.id, { ...input, participantId: participants[0]!.id }),
      "TOURNAMENT_NOT_DRAFT",
    );
  });

  it("refuses a Participant of another Tournament", async () => {
    const { organizer, input } = await withCheckIn();
    const other = await setUpTournament();
    const [stranger] = await enterParticipants(other.tournament.id, 1);
    const error = await rejectionOf(
      checkInParticipant(db, organizer.id, { ...input, participantId: stranger!.id }),
    );
    expect(error).toBeInstanceOf(NotFoundError);
    expect((await participantRow(stranger!.id)).checkedInAt).toBeNull();
  });
});

describe("removing those not checked in", () => {
  it("removes exactly the Participants who haven't checked in, once check-in is closed", async () => {
    const { admin, organizer, participants, input, tournament } = await withCheckIn(5);
    await openCheckIn(db, admin.id, input);
    for (const p of participants.slice(0, 3)) {
      await checkInParticipant(db, organizer.id, { ...input, participantId: p.id });
    }
    await closeCheckIn(db, admin.id, input);

    const result = await removeNotCheckedIn(db, admin.id, input);

    expect(result.removed).toBe(2);
    const left = await db.participant.findMany({ where: { tournamentId: tournament.id } });
    expect(left.map((p) => p.id).sort()).toEqual(
      participants
        .slice(0, 3)
        .map((p) => p.id)
        .sort(),
    );
    // The Players stay, so they can be added again.
    expect(await db.player.count({ where: { id: { in: participants.map((p) => p.playerId) } } })).toBe(5);
  });

  it("asks check-in to be closed first", async () => {
    const { admin, input, tournament } = await withCheckIn();
    await openCheckIn(db, admin.id, input);

    await expectRuleViolation(removeNotCheckedIn(db, admin.id, input), "CHECK_IN_STILL_OPEN");
    expect(await db.participant.count({ where: { tournamentId: tournament.id } })).toBe(4);
  });

  it("is for Admins, in Draft, with check-in on", async () => {
    const { admin, organizer, outsider, input, tournament } = await withCheckIn();
    await expect(removeNotCheckedIn(db, organizer.id, input)).rejects.toThrow(ForbiddenError);
    await expect(removeNotCheckedIn(db, outsider.id, input)).rejects.toThrow(ForbiddenError);

    const off = await setUpTournament();
    await expectRuleViolation(
      removeNotCheckedIn(db, off.admin.id, { tournamentId: off.tournament.id }),
      "CHECK_IN_OFF",
    );

    await setTournamentStatus(tournament.id, "STARTED");
    await expectRuleViolation(removeNotCheckedIn(db, admin.id, input), "TOURNAMENT_NOT_DRAFT");
  });

  it("keeps Registrations in step, as removing them one by one would", async () => {
    const { event } = await setUpEvent();
    const { tournament, admin, organizer } = await setUpTournament({ eventId: event.id });
    const input = { tournamentId: tournament.id };
    const [here, away] = await Promise.all([createPlayer("Here"), createPlayer("Away")]);
    const [a, b] = await Promise.all(
      [here, away].map(
        async (p) =>
          (
            await addParticipant(db, admin.id, {
              tournamentId: tournament.id,
              player: { playerId: p.id },
              entryName: p.name,
            })
          ).participant,
      ),
    );
    await setCheckInEnabled(db, admin.id, { ...input, enabled: true });
    await checkInParticipant(db, organizer.id, { ...input, participantId: a!.id });
    expect(await db.registration.count({ where: { eventId: event.id } })).toBe(2);

    await removeNotCheckedIn(db, admin.id, input);

    const registrations = await db.registration.findMany({ where: { eventId: event.id } });
    expect(registrations.map((r) => r.playerId)).toEqual([here.id]);
    expect(await db.participant.findUnique({ where: { id: b!.id } })).toBeNull();
  });

  it("removes nobody, and says so, when everyone has checked in", async () => {
    const { admin, organizer, participants, input } = await withCheckIn(2);
    for (const p of participants)
      await checkInParticipant(db, organizer.id, { ...input, participantId: p.id });
    expect((await removeNotCheckedIn(db, admin.id, input)).removed).toBe(0);
  });
});

describe("starting Stage 1", () => {
  it("warns with the count through the setup read, and never blocks", async () => {
    const { admin, organizer, participants, stageIds, tournament } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    const input = { tournamentId: tournament.id };
    expect((await setupPage(db, admin.id, input)).checkIn).toEqual({
      enabled: false,
      open: false,
      checkedInCount: 0,
      notCheckedInCount: 0,
    });

    await setCheckInEnabled(db, admin.id, { ...input, enabled: true });
    await openCheckIn(db, admin.id, input);
    await checkInParticipant(db, organizer.id, { ...input, participantId: participants[0]!.id });
    expect((await setupPage(db, admin.id, input)).checkIn).toEqual({
      enabled: true,
      open: true,
      checkedInCount: 1,
      notCheckedInCount: 3,
    });

    // Open, with three Participants not checked in: the start goes ahead.
    await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! });

    expect(await tournamentRow(tournament.id)).toMatchObject({ status: "STARTED", checkInOpen: false });
    expect((await setupPage(db, admin.id, input)).checkIn).toMatchObject({ enabled: true, open: false });
  });

  it("doesn't warn once everyone has checked in and check-in is closed", async () => {
    const { admin, organizer, participants, tournament } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 2,
      stages: singleStage,
    });
    const input = { tournamentId: tournament.id };
    await setCheckInEnabled(db, admin.id, { ...input, enabled: true });
    for (const p of participants)
      await checkInParticipant(db, organizer.id, { ...input, participantId: p.id });

    expect((await setupPage(db, admin.id, input)).checkIn).toMatchObject({
      open: false,
      notCheckedInCount: 0,
    });
  });
});

describe("the Participants screen read and live updates", () => {
  it("reports each Participant's state and the count", async () => {
    const { organizer, participants, input } = await withCheckIn(3);
    await checkInParticipant(db, organizer.id, { ...input, participantId: participants[0]!.id });

    const { rows, checkIn } = await participantsScreen(db, organizer.id, input);

    expect(checkIn).toEqual({ enabled: true, open: false, checkedInCount: 1, participantCount: 3 });
    expect(rows.filter((r) => r.checkedIn).map((r) => r.participantId)).toEqual([participants[0]!.id]);
  });

  it("publishes participants.changed for every operation that changes it", async () => {
    const { admin, organizer, participants, input } = await withCheckIn(3);
    const { publisher, published } = recordingPublisher();
    const participantId = participants[0]!.id;

    await setCheckInEnabled(db, admin.id, { ...input, enabled: true }, publisher);
    await openCheckIn(db, admin.id, input, publisher);
    await checkInParticipant(db, organizer.id, { ...input, participantId }, publisher);
    await undoCheckIn(db, organizer.id, { ...input, participantId }, publisher);
    await closeCheckIn(db, admin.id, input, publisher);
    await removeNotCheckedIn(db, admin.id, input, publisher);

    expect(published).toEqual(
      Array.from({ length: 6 }, () => ({ type: "participants.changed", tournamentId: input.tournamentId })),
    );
  });

  it("publishes nothing for a refused operation", async () => {
    const { outsider, participants, input } = await withCheckIn();
    const { publisher, published } = recordingPublisher();
    await rejectionOf(
      checkInParticipant(db, outsider.id, { ...input, participantId: participants[0]!.id }, publisher),
    );
    expect(published).toEqual([]);
  });
});
