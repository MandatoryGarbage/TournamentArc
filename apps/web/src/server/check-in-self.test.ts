import type { LiveUpdateEvent } from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";
import {
  checkInParticipant,
  checkInSelf,
  closeCheckIn,
  openCheckIn,
  setCheckInEnabled,
  undoCheckIn,
} from "./check-in";
import { ForbiddenError, NotFoundError } from "./errors";
import type { LiveUpdatePublisher } from "./live-updates";
import { registerForTournament, setRegistrationOpen } from "./self-registration";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { createUser, enterParticipants, setTournamentStatus, setUpTournament } from "./testing/fixtures";
import { enteredTournaments, myEntries } from "./tournament-lists";
import { publishTournament } from "./tournaments";

// docs/specs/registration.md §6.2: Players check themselves in.

const quiet: LiveUpdatePublisher = { publish: () => Promise.resolve() };

function recordingPublisher() {
  const events: LiveUpdateEvent[] = [];
  const publisher: LiveUpdatePublisher = {
    publish: (batch) => {
      events.push(...batch);
      return Promise.resolve();
    },
  };
  return { publisher, events };
}

const participantRow = (id: string) => db.participant.findUniqueOrThrow({ where: { id } });

/**
 * A Published Tournament in Draft with one registered User, then check-in on and open (which closes
 * registration).
 */
async function openForCheckIn() {
  const setup = await setUpTournament();
  const input = { tournamentId: setup.tournament.id };
  await publishTournament(db, setup.admin.id, input);
  await setRegistrationOpen(db, setup.admin.id, { ...input, open: true });
  const user = await createUser("Alex Kim");
  const { participant } = await registerForTournament(db, user.id, input, quiet);
  await setCheckInEnabled(db, setup.admin.id, { ...input, enabled: true });
  await openCheckIn(db, setup.admin.id, input);
  return { ...setup, input, user, participant };
}

describe("a Player checking themselves in", () => {
  it("checks in their own Participant while check-in is open, and sends the live update", async () => {
    const { user, participant, input } = await openForCheckIn();
    const { publisher, events } = recordingPublisher();

    await checkInSelf(db, user.id, { ...input, participantId: participant.id }, publisher);

    const row = await participantRow(participant.id);
    expect(row.checkedInAt).toBeInstanceOf(Date);
    expect(row.checkedInById).toBe(user.id);
    expect(events.map((e) => e.type)).toContain("participants.changed");
  });

  it("changes nothing for a Participant who's already checked in", async () => {
    const { user, participant, input } = await openForCheckIn();
    await checkInSelf(db, user.id, { ...input, participantId: participant.id }, quiet);
    const first = await participantRow(participant.id);

    await checkInSelf(db, user.id, { ...input, participantId: participant.id }, quiet);

    expect(await participantRow(participant.id)).toMatchObject({
      checkedInAt: first.checkedInAt,
      checkedInById: user.id,
    });
  });

  it("can't check in someone else's Participant: it's not found, and nothing changes", async () => {
    const { participant, input, tournament } = await openForCheckIn();
    const stranger = await createUser("Stranger");
    const other = await createUser("Other");
    // Another entrant (registration closed when check-in opened, so they're entered directly).
    await db.player.create({
      data: {
        name: "Other",
        userId: other.id,
        participants: { create: { tournamentId: tournament.id, entryName: "Other", seed: 2 } },
      },
    });

    const error = await rejectionOf(
      checkInSelf(db, stranger.id, { ...input, participantId: participant.id }),
    );
    expect(error).toBeInstanceOf(NotFoundError);
    // Another entrant isn't the owner either.
    expect(
      await rejectionOf(checkInSelf(db, other.id, { ...input, participantId: participant.id })),
    ).toBeInstanceOf(NotFoundError);
    expect(await participantRow(participant.id)).toMatchObject({ checkedInAt: null, checkedInById: null });
    expect(
      await db.participant.count({ where: { tournamentId: tournament.id, checkedInAt: { not: null } } }),
    ).toBe(0);
  });

  it("can't check in a Participant of another Tournament through this one", async () => {
    const { user, participant } = await openForCheckIn();
    const elsewhere = await openForCheckIn();

    await expect(
      checkInSelf(db, user.id, { ...elsewhere.input, participantId: participant.id }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("can't check in a Participant whose Player has no User", async () => {
    const { input } = await openForCheckIn();
    const [walkIn] = await enterParticipants(input.tournamentId, 1);
    const user = await createUser("Someone");

    await expect(checkInSelf(db, user.id, { ...input, participantId: walkIn!.id })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect((await participantRow(walkIn!.id)).checkedInAt).toBeNull();
  });

  it("can't check in while check-in is closed, but an Organizer can", async () => {
    const { user, participant, input, admin, organizer } = await openForCheckIn();
    await closeCheckIn(db, admin.id, input);

    await expectRuleViolation(
      checkInSelf(db, user.id, { ...input, participantId: participant.id }),
      "CHECK_IN_CLOSED",
    );
    expect((await participantRow(participant.id)).checkedInAt).toBeNull();

    await checkInParticipant(db, organizer.id, { ...input, participantId: participant.id }, quiet);
    expect(await participantRow(participant.id)).toMatchObject({ checkedInById: organizer.id });
  });

  it("can't check in when check-in isn't turned on", async () => {
    const { user, participant, input, admin } = await openForCheckIn();
    await setCheckInEnabled(db, admin.id, { ...input, enabled: false }, quiet);

    await expectRuleViolation(
      checkInSelf(db, user.id, { ...input, participantId: participant.id }),
      "CHECK_IN_OFF",
    );
  });

  it("can't check in once Stage 1 has started, which ends check-in", async () => {
    const { user, participant, input } = await openForCheckIn();
    await setTournamentStatus(input.tournamentId, "STARTED");

    await expectRuleViolation(
      checkInSelf(db, user.id, { ...input, participantId: participant.id }),
      "TOURNAMENT_NOT_DRAFT",
    );
  });

  it("can't be undone by the Player: only an Organizer can", async () => {
    const { user, participant, input, organizer } = await openForCheckIn();
    await checkInSelf(db, user.id, { ...input, participantId: participant.id }, quiet);

    await expect(
      undoCheckIn(db, user.id, { ...input, participantId: participant.id }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect((await participantRow(participant.id)).checkedInAt).not.toBeNull();

    await undoCheckIn(db, organizer.id, { ...input, participantId: participant.id }, quiet);
    expect((await participantRow(participant.id)).checkedInAt).toBeNull();
  });
});

describe("what the Player sees of their check-in", () => {
  it("shows Check in while open and Checked in afterwards, in the Entered section and on the Tournament page", async () => {
    const { user, participant, input, admin } = await openForCheckIn();

    expect(await enteredTournaments(db, user.id)).toMatchObject([{ checkInOpen: true, checkedIn: false }]);
    expect((await myEntries(db, user.id, { tournamentId: input.tournamentId })).rows).toMatchObject([
      { checkInOpen: true, entry: { checkedIn: false } },
    ]);

    await checkInSelf(db, user.id, { ...input, participantId: participant.id }, quiet);
    await closeCheckIn(db, admin.id, input, quiet);

    expect(await enteredTournaments(db, user.id)).toMatchObject([{ checkInOpen: false, checkedIn: true }]);
    expect((await myEntries(db, user.id, { tournamentId: input.tournamentId })).rows).toMatchObject([
      { checkInOpen: false, entry: { checkedIn: true } },
    ]);
  });

  it("never offers check-in when it's turned off", async () => {
    const { user, input, admin } = await openForCheckIn();
    await setCheckInEnabled(db, admin.id, { ...input, enabled: false }, quiet);

    expect(await enteredTournaments(db, user.id)).toMatchObject([{ checkInOpen: false, checkedIn: false }]);
  });
});
