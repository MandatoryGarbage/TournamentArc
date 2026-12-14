import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createEvent } from "./events";
import { lookUpTakeDownTarget } from "./take-down-lookup";
import { takeDownEvent, takeDownImage, takeDownTournament } from "./take-down";
import { expectRuleViolation } from "./testing/assertions";
import { db } from "./testing/db";
import { createTitle, createUser, setUpEvent, setUpTournament } from "./testing/fixtures";
import { createTournament } from "./tournaments";

// The read behind /admin/take-down: site admins only, whatever the Published state, every match for a
// bare slug, and "gone" only when nothing live matches.

async function siteAdmin() {
  const user = await createUser("Site admin");
  const discordId = `site-admin-${randomUUID()}`;
  await db.account.create({ data: { userId: user.id, providerId: "discord", accountId: discordId } });
  return { user, ids: [discordId] };
}

async function slugged(name: string, slug: string, creatorId: string) {
  return createTournament(db, creatorId, {
    name,
    slug,
    titleId: (await createTitle()).id,
    format: "SINGLE_ELIMINATION",
  });
}

describe("lookUpTakeDownTarget", () => {
  it("refuses anyone who isn't a site admin, before looking at the input", async () => {
    const { tournament, admin } = await setUpTournament();
    await expectRuleViolation(
      lookUpTakeDownTarget(db, admin.id, { type: "tournament", slug: tournament.slug, eventSlug: null }, []),
      "NOT_SITE_ADMIN",
    );
    const other = await createUser();
    await expectRuleViolation(
      lookUpTakeDownTarget(db, other.id, { type: "slug", slug: "x" }, ["not-their-discord-id"]),
      "NOT_SITE_ADMIN",
    );
    await expectRuleViolation(
      lookUpTakeDownTarget(db, admin.id, { type: "slug", slug: "Not A Slug" }, []),
      "NOT_SITE_ADMIN",
    );
  });

  it("finds an Unpublished standalone Tournament with its facts", async () => {
    const { tournament, admin } = await setUpTournament();
    const site = await siteAdmin();

    const found = await lookUpTakeDownTarget(
      db,
      site.user.id,
      { type: "tournament", slug: tournament.slug, eventSlug: null },
      site.ids,
    );

    expect(found.gone).toBe(false);
    expect(found.matches).toEqual([
      expect.objectContaining({
        type: "tournament",
        id: tournament.id,
        name: "Test Tournament",
        published: false,
        status: "DRAFT",
        event: null,
        admins: [{ id: admin.id, name: "Admin" }],
        path: `/t/${tournament.slug}`,
      }),
    ]);
  });

  it("finds an Unpublished Event with the Tournaments that go with it", async () => {
    const { event, admin } = await setUpEvent();
    await slugged("One", `one-${randomUUID()}`, admin.id).then((t) =>
      db.tournament.update({ where: { id: t.id }, data: { eventId: event.id } }),
    );
    const site = await siteAdmin();

    const found = await lookUpTakeDownTarget(db, site.user.id, { type: "event", slug: event.slug }, site.ids);

    expect(found.matches).toEqual([
      expect.objectContaining({
        type: "event",
        id: event.id,
        published: false,
        tournamentCount: 1,
        admins: [{ id: admin.id, name: "Event Admin" }],
        path: `/e/${event.slug}`,
      }),
    ]);
  });

  it("finds one Tournament inside an Event by both slugs, and nothing for the wrong Event", async () => {
    const { event, admin } = await setUpEvent();
    const inside = await slugged("Inside", "singles", admin.id);
    await db.tournament.update({ where: { id: inside.id }, data: { eventId: event.id } });
    const site = await siteAdmin();

    const found = await lookUpTakeDownTarget(
      db,
      site.user.id,
      { type: "tournament", slug: "singles", eventSlug: event.slug },
      site.ids,
    );
    expect(found.matches).toEqual([
      expect.objectContaining({
        id: inside.id,
        event: { name: "Test Event", slug: event.slug },
        path: `/e/${event.slug}/singles`,
      }),
    ]);
    // Its Event Admins count as its Admins.
    expect(found.matches[0]).toMatchObject({ admins: [{ name: "Event Admin" }] });

    const standalone = await lookUpTakeDownTarget(
      db,
      site.user.id,
      { type: "tournament", slug: "singles", eventSlug: null },
      site.ids,
    );
    expect(standalone).toEqual({ matches: [], gone: false });
  });

  it("returns both a standalone Tournament and an Event for a bare slug they share", async () => {
    const { admin } = await setUpTournament();
    const slug = `shared-${randomUUID().slice(0, 8)}`;
    await slugged("Shared Tournament", slug, admin.id);
    await createEvent(db, admin.id, {
      name: "Shared Event",
      slug,
      startDate: "2027-03-13",
      endDate: "2027-03-14",
      location: "Hall",
    });
    const site = await siteAdmin();

    const found = await lookUpTakeDownTarget(db, site.user.id, { type: "slug", slug }, site.ids);

    expect(found.matches.map((m) => m.type).sort()).toEqual(["event", "tournament"]);
  });

  it("says gone, not a match, for a Tournament or Event taken down or deleted, and nothing for one that never was", async () => {
    const { tournament } = await setUpTournament();
    const { event } = await setUpEvent();
    const site = await siteAdmin();
    await takeDownTournament(db, site.user.id, { tournamentId: tournament.id }, site.ids);
    await takeDownEvent(db, site.user.id, { eventId: event.id }, site.ids);

    const t = await lookUpTakeDownTarget(db, site.user.id, { type: "slug", slug: tournament.slug }, site.ids);
    const e = await lookUpTakeDownTarget(db, site.user.id, { type: "event", slug: event.slug }, site.ids);
    const none = await lookUpTakeDownTarget(
      db,
      site.user.id,
      { type: "slug", slug: `nope-${randomUUID()}` },
      site.ids,
    );

    expect(t).toEqual({ matches: [], gone: true });
    expect(e).toEqual({ matches: [], gone: true });
    expect(none).toEqual({ matches: [], gone: false });
  });

  it("treats a Tournament inside a taken-down Event as gone, and a live match beats a gone one", async () => {
    const { event, admin } = await setUpEvent();
    const inside = await slugged("Inside", "dup", admin.id);
    await db.tournament.update({ where: { id: inside.id }, data: { eventId: event.id } });
    const site = await siteAdmin();
    await takeDownEvent(db, site.user.id, { eventId: event.id }, site.ids);

    expect(
      await lookUpTakeDownTarget(
        db,
        site.user.id,
        { type: "tournament", slug: "dup", eventSlug: event.slug },
        site.ids,
      ),
    ).toEqual({ matches: [], gone: true });

    // A bare slug with a gone Event and a live standalone Tournament shows only the Tournament.
    const live = await slugged("Live", event.slug, admin.id);
    const found = await lookUpTakeDownTarget(db, site.user.id, { type: "slug", slug: event.slug }, site.ids);
    expect(found.gone).toBe(false);
    expect(found.matches.map((m) => m.id)).toEqual([live.id]);
  });

  it("finds an Image with who uploaded it and where it's used, and says gone once it's taken down", async () => {
    const user = await createUser("Uploader");
    const image = await db.image.create({ data: { kind: "AVATAR", uploadedById: user.id, variants: {} } });
    await db.user.update({ where: { id: user.id }, data: { avatarImageId: image.id } });
    const site = await siteAdmin();

    const found = await lookUpTakeDownTarget(
      db,
      site.user.id,
      { type: "image", imageId: image.id },
      site.ids,
    );
    expect(found.matches).toEqual([
      expect.objectContaining({
        type: "image",
        kind: "AVATAR",
        src: `/img/${image.id}/md`,
        uploadedBy: "Uploader",
        usedBy: [{ as: "avatar", name: "Uploader", path: null }],
      }),
    ]);

    await takeDownImage(db, site.user.id, { imageId: image.id }, site.ids);
    expect(
      await lookUpTakeDownTarget(db, site.user.id, { type: "image", imageId: image.id }, site.ids),
    ).toEqual({
      matches: [],
      gone: true,
    });
    expect(
      await lookUpTakeDownTarget(db, site.user.id, { type: "image", imageId: "nope" }, site.ids),
    ).toEqual({ matches: [], gone: false });
  });
});
