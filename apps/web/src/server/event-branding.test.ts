import { describe, expect, it } from "vitest";
import { EventForbiddenError, InvalidInputError } from "./errors";
import { eventBrandingForTournament } from "./event-branding";
import { eventPage } from "./event-page";
import { tournamentPage } from "./tournament-page";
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
      bannerImageId: null,
      logoImageId: null,
    });

    await editEvent(db, admin.id, { eventId: event.id, mainColor: "#6d28d9" });
    expect(await eventBrandingForTournament(db, tournament.id)).toEqual({
      mainColor: "#6d28d9",
      accentColor: "#f59e0b",
      bannerImageId: null,
      logoImageId: null,
    });
  });

  it("is null for a Tournament that doesn't exist", async () => {
    expect(await eventBrandingForTournament(db, "00000000-0000-4000-8000-000000000000")).toBeNull();
  });
});

// ADR-0006, events spec §2.2: the banner and logo. Saved through editEvent like the colors, so Event
// Admin only; the Image must be the Admin's own and of the right kind; replacing or removing marks the
// old Image removed (the purge job deletes it 7 days later).

const makeImage = (uploadedById: string | null, kind: "EVENT_BANNER" | "EVENT_LOGO" = "EVENT_BANNER") =>
  db.image.create({
    data: {
      kind,
      uploadedById,
      variants: { sm: { key: `images/test/${kind}.webp`, width: 1, height: 1, bytes: 1 } },
    },
  });
const removedAt = async (id: string) => (await db.image.findUniqueOrThrow({ where: { id } })).removedAt;

describe("editEvent: banner and logo", () => {
  it("sets a banner and a logo, and an Event Admin can replace and remove them", async () => {
    const { event, admin } = await setUpEvent();
    const banner = await makeImage(admin.id);
    const logo = await makeImage(admin.id, "EVENT_LOGO");

    const set = await editEvent(db, admin.id, {
      eventId: event.id,
      bannerImageId: banner.id,
      logoImageId: logo.id,
    });
    expect(set).toMatchObject({ bannerImageId: banner.id, logoImageId: logo.id });
    expect(await removedAt(banner.id)).toBeNull();

    // Replacing marks the old one removed, and leaves the logo alone.
    const second = await makeImage(admin.id);
    await editEvent(db, admin.id, { eventId: event.id, bannerImageId: second.id });
    expect(await stored(event.id)).toMatchObject({ bannerImageId: second.id, logoImageId: logo.id });
    expect(await removedAt(banner.id)).not.toBeNull();
    expect(await removedAt(second.id)).toBeNull();
    expect(await removedAt(logo.id)).toBeNull();

    // Removing with null marks it removed too.
    await editEvent(db, admin.id, { eventId: event.id, bannerImageId: null, logoImageId: null });
    expect(await stored(event.id)).toMatchObject({ bannerImageId: null, logoImageId: null });
    expect(await removedAt(second.id)).not.toBeNull();
    expect(await removedAt(logo.id)).not.toBeNull();
  });

  it("saving the same Image again changes nothing, and removing from a clean Event is fine", async () => {
    const { event, admin } = await setUpEvent();
    const banner = await makeImage(admin.id);
    await editEvent(db, admin.id, { eventId: event.id, bannerImageId: banner.id });

    await editEvent(db, admin.id, { eventId: event.id, bannerImageId: banner.id });
    await editEvent(db, admin.id, { eventId: event.id, logoImageId: null });

    expect(await removedAt(banner.id)).toBeNull();
    expect((await stored(event.id)).bannerImageId).toBe(banner.id);
  });

  it("refuses an Event Organizer and anyone who isn't staff", async () => {
    const { event, admin, outsider } = await setUpEvent();
    await db.eventRole.create({ data: { eventId: event.id, userId: outsider.id, role: "EVENT_ORGANIZER" } });
    const stranger = await createUser();
    const organizersImage = await makeImage(outsider.id);
    const strangersImage = await makeImage(stranger.id);

    const organizer = await rejectionOf(
      editEvent(db, outsider.id, { eventId: event.id, bannerImageId: organizersImage.id }),
    );
    const nobody = await rejectionOf(
      editEvent(db, stranger.id, { eventId: event.id, logoImageId: strangersImage.id }),
    );

    expect(organizer).toBeInstanceOf(EventForbiddenError);
    expect(nobody).toBeInstanceOf(EventForbiddenError);
    expect(await stored(event.id)).toMatchObject({ bannerImageId: null, logoImageId: null });

    // And an Organizer can't remove an Admin's either.
    const banner = await makeImage(admin.id);
    await editEvent(db, admin.id, { eventId: event.id, bannerImageId: banner.id });
    expect(
      await rejectionOf(editEvent(db, outsider.id, { eventId: event.id, bannerImageId: null })),
    ).toBeInstanceOf(EventForbiddenError);
    expect((await stored(event.id)).bannerImageId).toBe(banner.id);
  });

  it("refuses an Image someone else uploaded, of the wrong kind, removed, unknown, or used by another Event", async () => {
    const { event, admin } = await setUpEvent();
    const other = await setUpEvent();
    const theirs = await makeImage(other.admin.id);
    const logoKind = await makeImage(admin.id, "EVENT_LOGO");
    const gone = await makeImage(admin.id);
    await db.image.update({ where: { id: gone.id }, data: { removedAt: new Date() } });
    const shared = await makeImage(admin.id);
    await db.event.update({ where: { id: other.event.id }, data: { bannerImageId: shared.id } });

    for (const bannerImageId of [theirs.id, logoKind.id, gone.id, "no-such-image", shared.id]) {
      const error = await rejectionOf(editEvent(db, admin.id, { eventId: event.id, bannerImageId }));
      expect(error, bannerImageId).toBeInstanceOf(InvalidInputError);
    }
    expect((await stored(event.id)).bannerImageId).toBeNull();
    // The other Event kept its banner, and it wasn't marked removed.
    expect(await removedAt(shared.id)).toBeNull();
  });

  it("clears the Event's reference when the purge job deletes the Image row", async () => {
    const { event, admin } = await setUpEvent();
    const banner = await makeImage(admin.id);
    await editEvent(db, admin.id, { eventId: event.id, bannerImageId: banner.id });

    await db.image.delete({ where: { id: banner.id } });

    expect((await stored(event.id)).bannerImageId).toBeNull();
  });
});

describe("the images in what public pages read", () => {
  it("eventPage and a Tournament's branding carry the banner and logo, and drop a removed or taken-down one", async () => {
    const { event, admin } = await setUpEvent();
    const { tournament } = await setUpTournament();
    await db.tournament.update({ where: { id: tournament.id }, data: { eventId: event.id } });
    await publishEvent(db, admin.id, { eventId: event.id });
    const banner = await makeImage(admin.id);
    const logo = await makeImage(admin.id, "EVENT_LOGO");
    await editEvent(db, admin.id, { eventId: event.id, bannerImageId: banner.id, logoImageId: logo.id });

    expect(await eventPage(db, null, { slug: event.slug })).toMatchObject({
      bannerImageId: banner.id,
      logoImageId: logo.id,
    });
    expect(await eventBrandingForTournament(db, tournament.id)).toEqual({
      mainColor: null,
      accentColor: null,
      bannerImageId: banner.id,
      logoImageId: logo.id,
    });

    // A site admin takes the banner down: it's marked removed, so nothing links it any more.
    await db.image.update({ where: { id: banner.id }, data: { removedAt: new Date() } });
    expect(await eventPage(db, null, { slug: event.slug })).toMatchObject({
      bannerImageId: null,
      logoImageId: logo.id,
    });
    expect(await eventBrandingForTournament(db, tournament.id)).toMatchObject({
      bannerImageId: null,
      logoImageId: logo.id,
    });
  });

  it("a Tournament page read names the Event's logo and banner", async () => {
    const { event, admin } = await setUpEvent();
    const { tournament } = await setUpTournament();
    await db.tournament.update({
      where: { id: tournament.id },
      data: { eventId: event.id, published: true },
    });
    await publishEvent(db, admin.id, { eventId: event.id });
    const banner = await makeImage(admin.id);
    await editEvent(db, admin.id, { eventId: event.id, bannerImageId: banner.id });

    const page = await tournamentPage(db, null, { slug: tournament.slug, eventSlug: event.slug });

    expect(page).toMatchObject({ eventBannerImageId: banner.id, eventLogoImageId: null });
  });
});
