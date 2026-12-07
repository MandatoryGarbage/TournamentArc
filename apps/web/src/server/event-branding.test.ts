import { describe, expect, it } from "vitest";
import { EventForbiddenError, InvalidInputError } from "./errors";
import { eventBrandingForTournament } from "./event-branding";
import { editEvent, publishEvent } from "./events";
import { rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { createUser, setUpEvent, setUpTournament } from "./testing/fixtures";

// docs/specs/events.md §2.2: Branding. The colors are edited through editEvent, and a Tournament wears
// the colors of the Event it's in, wherever it's opened.

const stored = (eventId: string) => db.event.findUniqueOrThrow({ where: { id: eventId } });

describe("editEvent: Branding colors", () => {
  it("sets the main and accent colors, stored lowercase, and clears them with null", async () => {
    const { event, admin } = await setUpEvent();
    expect(event).toMatchObject({ mainColor: null, accentColor: null });

    const set = await editEvent(db, admin.id, {
      eventId: event.id,
      mainColor: "#6D28D9",
      accentColor: " #F59E0B ",
    });
    expect(set).toMatchObject({ mainColor: "#6d28d9", accentColor: "#f59e0b" });

    await editEvent(db, admin.id, { eventId: event.id, accentColor: null });
    expect(await stored(event.id)).toMatchObject({ mainColor: "#6d28d9", accentColor: null });
  });

  it("works on a Published Event too", async () => {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });

    await editEvent(db, admin.id, { eventId: event.id, mainColor: "#112233" });

    expect((await stored(event.id)).mainColor).toBe("#112233");
  });

  it.each(["red", "#fff", "#12345", "#1234567", "123456", "#gggggg", ""])(
    "refuses %j as a color",
    async (color) => {
      const { event, admin } = await setUpEvent();

      const error = await rejectionOf(editEvent(db, admin.id, { eventId: event.id, mainColor: color }));

      expect(error).toBeInstanceOf(InvalidInputError);
      expect((await stored(event.id)).mainColor).toBeNull();
    },
  );

  it("refuses a User who isn't an Event Admin, an Event Organizer included", async () => {
    const { event, outsider } = await setUpEvent();
    await db.eventRole.create({ data: { eventId: event.id, userId: outsider.id, role: "EVENT_ORGANIZER" } });
    const stranger = await createUser();

    const organizer = await rejectionOf(
      editEvent(db, outsider.id, { eventId: event.id, mainColor: "#112233" }),
    );
    const nobody = await rejectionOf(
      editEvent(db, stranger.id, { eventId: event.id, accentColor: "#112233" }),
    );

    expect(organizer).toBeInstanceOf(EventForbiddenError);
    expect(nobody).toBeInstanceOf(EventForbiddenError);
    expect(await stored(event.id)).toMatchObject({ mainColor: null, accentColor: null });
  });
});

describe("eventBrandingForTournament", () => {
  it("is null for a Tournament that isn't in an Event", async () => {
    const { tournament } = await setUpTournament();

    expect(await eventBrandingForTournament(db, tournament.id)).toBeNull();
  });

  it("is null when the Event has no colors, and the colors once it has", async () => {
    const { event, admin } = await setUpEvent();
    const { tournament } = await setUpTournament();
    await db.tournament.update({ where: { id: tournament.id }, data: { eventId: event.id } });
    expect(await eventBrandingForTournament(db, tournament.id)).toBeNull();

    await editEvent(db, admin.id, { eventId: event.id, accentColor: "#f59e0b" });
    expect(await eventBrandingForTournament(db, tournament.id)).toEqual({
      mainColor: null,
      accentColor: "#f59e0b",
    });

    await editEvent(db, admin.id, { eventId: event.id, mainColor: "#6d28d9" });
    expect(await eventBrandingForTournament(db, tournament.id)).toEqual({
      mainColor: "#6d28d9",
      accentColor: "#f59e0b",
    });
  });

  it("is null for a Tournament that doesn't exist", async () => {
    expect(await eventBrandingForTournament(db, "00000000-0000-4000-8000-000000000000")).toBeNull();
  });
});
