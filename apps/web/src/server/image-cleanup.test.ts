import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  PURGE_AFTER_DAYS,
  purgeRemovedImages,
  retireUnreferencedDescriptionImages,
  retireUnusedUploads,
} from "./image-cleanup";
import { db } from "./testing/db";
import { createUser, setUpEvent, setUpTournament } from "./testing/fixtures";
import { readObject, testStore } from "./testing/storage";

// The purge job (ADR-0006, Cleanup): only Images removed more than 7 days ago lose their objects and row.

const DAY = 86_400_000;

/** An Image with one object in the bucket, removed `removedDaysAgo` days ago (or not at all). */
async function imageWithObject(userId: string, removedDaysAgo: number | null) {
  const key = `images/${randomUUID()}/md.webp`;
  await testStore.put(key, new Uint8Array([1, 2, 3]), "image/webp");
  const image = await db.image.create({
    data: {
      kind: "DESCRIPTION",
      uploadedById: userId,
      variants: { md: { key, width: 1, height: 1, bytes: 3 } },
      removedAt: removedDaysAgo === null ? null : new Date(Date.now() - removedDaysAgo * DAY),
    },
  });
  return { image, key };
}

describe("purgeRemovedImages", () => {
  it("deletes the objects and row of an Image removed over 7 days ago, and nothing else", async () => {
    const user = await createUser();
    const old = await imageWithObject(user.id, PURGE_AFTER_DAYS + 1);
    const recent = await imageWithObject(user.id, PURGE_AFTER_DAYS - 1);
    const live = await imageWithObject(user.id, null);

    const result = await purgeRemovedImages(db, testStore);

    expect(result.failed).toBe(0);
    expect(result.purged).toBeGreaterThanOrEqual(1);
    expect(await readObject(old.key)).toBeNull();
    expect(await db.image.findUnique({ where: { id: old.image.id } })).toBeNull();
    for (const kept of [recent, live]) {
      expect(await readObject(kept.key)).not.toBeNull();
      expect(await db.image.findUnique({ where: { id: kept.image.id } })).not.toBeNull();
    }
  });

  it("keeps the row of an Image whose objects couldn't be deleted, and carries on with the rest", async () => {
    const user = await createUser();
    const stuck = await imageWithObject(user.id, 10);
    const fine = await imageWithObject(user.id, 10);
    const failing = {
      ...testStore,
      delete: async (keys: readonly string[]) => {
        if (keys.includes(stuck.key)) throw new Error("bucket unreachable");
        await testStore.delete(keys);
      },
    };
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await purgeRemovedImages(db, failing);

    expect(result.failed).toBe(1);
    expect(await db.image.findUnique({ where: { id: stuck.image.id } })).not.toBeNull();
    expect(await readObject(stuck.key)).not.toBeNull();
    expect(await db.image.findUnique({ where: { id: fine.image.id } })).toBeNull();
    expect(await readObject(fine.key)).toBeNull();
  });

  it("is the same on a second run", async () => {
    const user = await createUser();
    await imageWithObject(user.id, 30);
    await purgeRemovedImages(db, testStore);

    expect(await purgeRemovedImages(db, testStore)).toEqual({ purged: 0, failed: 0 });
  });
});

/** A description image row with no bucket object, created `ageDays` days ago. */
async function descriptionImage(
  userId: string,
  ageDays: number,
  options: {
    lastReferencedDaysAgo?: number;
    kind?: "DESCRIPTION" | "AVATAR" | "EVENT_BANNER" | "EVENT_LOGO";
  } = {},
) {
  return db.image.create({
    data: {
      kind: options.kind ?? "DESCRIPTION",
      uploadedById: userId,
      variants: { md: { key: `images/${randomUUID()}/md.webp`, width: 1, height: 1, bytes: 3 } },
      createdAt: new Date(Date.now() - ageDays * DAY),
      lastReferencedAt:
        options.lastReferencedDaysAgo === undefined
          ? null
          : new Date(Date.now() - options.lastReferencedDaysAgo * DAY),
    },
  });
}

const markdownWith = (...ids: string[]) => ids.map((id) => `![x](/img/${id}/md)`).join("\n\n");

async function removedAt(id: string) {
  return (await db.image.findUniqueOrThrow({ where: { id } })).removedAt;
}

describe("retireUnreferencedDescriptionImages", () => {
  it("keeps an image a saved Event or Tournament description refers to, however old", async () => {
    const { event, admin } = await setUpEvent();
    const { tournament } = await setUpTournament();
    const inEvent = await descriptionImage(admin.id, 100, { lastReferencedDaysAgo: 50 });
    const inTournament = await descriptionImage(admin.id, 100);
    await db.event.update({ where: { id: event.id }, data: { description: markdownWith(inEvent.id) } });
    await db.tournament.update({
      where: { id: tournament.id },
      data: { description: `Rules\n\n${markdownWith(inTournament.id)}` },
    });

    const result = await retireUnreferencedDescriptionImages(db);

    expect(result.removed).toBe(0);
    expect(await removedAt(inEvent.id)).toBeNull();
    expect(await removedAt(inTournament.id)).toBeNull();
    const seen = await db.image.findUniqueOrThrow({ where: { id: inEvent.id } });
    expect(Date.now() - seen.lastReferencedAt!.getTime()).toBeLessThan(60_000);
  });

  it("marks an image removed once nothing has referred to it for 7 days", async () => {
    const user = await createUser();
    const wasReferenced = await descriptionImage(user.id, 60, {
      lastReferencedDaysAgo: PURGE_AFTER_DAYS + 1,
    });
    const neverReferenced = await descriptionImage(user.id, PURGE_AFTER_DAYS + 1);

    await retireUnreferencedDescriptionImages(db);

    expect(await removedAt(wasReferenced.id)).not.toBeNull();
    expect(await removedAt(neverReferenced.id)).not.toBeNull();
  });

  it("keeps an unreferenced image inside the window", async () => {
    const user = await createUser();
    const justUploaded = await descriptionImage(user.id, 0);
    const recentlyDropped = await descriptionImage(user.id, 60, {
      lastReferencedDaysAgo: PURGE_AFTER_DAYS - 1,
    });

    await retireUnreferencedDescriptionImages(db);

    expect(await removedAt(justUploaded.id)).toBeNull();
    expect(await removedAt(recentlyDropped.id)).toBeNull();
  });

  it("treats a deleted Event or Tournament as no longer referring to its images", async () => {
    const { event, admin } = await setUpEvent();
    const { tournament } = await setUpTournament();
    const inEvent = await descriptionImage(admin.id, 100, { lastReferencedDaysAgo: PURGE_AFTER_DAYS + 1 });
    const inTournament = await descriptionImage(admin.id, 100, {
      lastReferencedDaysAgo: PURGE_AFTER_DAYS + 1,
    });
    await db.event.update({
      where: { id: event.id },
      data: { description: markdownWith(inEvent.id), deletedAt: new Date() },
    });
    await db.tournament.update({
      where: { id: tournament.id },
      data: { description: markdownWith(inTournament.id), deletedAt: new Date() },
    });

    await retireUnreferencedDescriptionImages(db);

    expect(await removedAt(inEvent.id)).not.toBeNull();
    expect(await removedAt(inTournament.id)).not.toBeNull();
  });

  it("only touches description images, and leaves removed ones alone", async () => {
    const user = await createUser();
    const avatar = await descriptionImage(user.id, 100, { kind: "AVATAR" });
    const removedEarlier = await descriptionImage(user.id, 100);
    const earlier = new Date(Date.now() - 3 * DAY);
    await db.image.update({ where: { id: removedEarlier.id }, data: { removedAt: earlier } });

    await retireUnreferencedDescriptionImages(db);

    expect(await removedAt(avatar.id)).toBeNull();
    expect((await removedAt(removedEarlier.id))?.getTime()).toBe(earlier.getTime());
  });

  it("is the same on a second run, and the purge then deletes the image after 7 more days", async () => {
    const user = await createUser();
    const stale = await descriptionImage(user.id, 100);
    const now = new Date();

    await retireUnreferencedDescriptionImages(db, now);
    const first = await removedAt(stale.id);
    await retireUnreferencedDescriptionImages(db, new Date(now.getTime() + 1000));

    expect(first).toEqual(now);
    expect(await removedAt(stale.id)).toEqual(first);

    const later = new Date(now.getTime() + (PURGE_AFTER_DAYS + 1) * DAY);
    await purgeRemovedImages(db, testStore, later);
    expect(await db.image.findUnique({ where: { id: stale.id } })).toBeNull();
  });
});

describe("retireUnusedUploads", () => {
  type UploadKind = "AVATAR" | "EVENT_BANNER" | "EVENT_LOGO";
  const upload = (userId: string, kind: UploadKind, ageDays: number) =>
    descriptionImage(userId, ageDays, { kind });

  it("marks an unused avatar, banner and logo older than 7 days removed", async () => {
    const user = await createUser();
    const images = await Promise.all(
      (["AVATAR", "EVENT_BANNER", "EVENT_LOGO"] as const).map((kind) =>
        upload(user.id, kind, PURGE_AFTER_DAYS + 1),
      ),
    );
    const now = new Date();

    const result = await retireUnusedUploads(db, now);

    expect(result.failed).toBe(0);
    expect(result.removed).toBeGreaterThanOrEqual(3);
    for (const image of images) expect(await removedAt(image.id)).toEqual(now);
  });

  it("keeps one newer than 7 days, and one in use", async () => {
    const { event, admin } = await setUpEvent();
    const fresh = await upload(admin.id, "EVENT_BANNER", PURGE_AFTER_DAYS - 1);
    const avatar = await upload(admin.id, "AVATAR", 100);
    const banner = await upload(admin.id, "EVENT_BANNER", 100);
    const logo = await upload(admin.id, "EVENT_LOGO", 100);
    await db.user.update({ where: { id: admin.id }, data: { avatarImageId: avatar.id } });
    await db.event.update({
      where: { id: event.id },
      data: { bannerImageId: banner.id, logoImageId: logo.id },
    });

    await retireUnusedUploads(db);

    for (const image of [fresh, avatar, banner, logo]) expect(await removedAt(image.id)).toBeNull();
  });

  it("marks the banner and logo of a deleted or taken-down Event removed", async () => {
    const { event, admin } = await setUpEvent();
    const banner = await upload(admin.id, "EVENT_BANNER", 100);
    const logo = await upload(admin.id, "EVENT_LOGO", 100);
    await db.event.update({
      where: { id: event.id },
      data: { bannerImageId: banner.id, logoImageId: logo.id, deletedAt: new Date() },
    });

    await retireUnusedUploads(db);

    expect(await removedAt(banner.id)).not.toBeNull();
    expect(await removedAt(logo.id)).not.toBeNull();
    // The Event row keeps its ids.
    expect(await db.event.findUniqueOrThrow({ where: { id: event.id } })).toMatchObject({
      bannerImageId: banner.id,
      logoImageId: logo.id,
    });
  });

  it("leaves an already-removed Image's removedAt alone, and is the same on a second run", async () => {
    const user = await createUser();
    const earlier = new Date(Date.now() - 3 * DAY);
    const old = await upload(user.id, "AVATAR", 100);
    const alreadyRemoved = await upload(user.id, "AVATAR", 100);
    await db.image.update({ where: { id: alreadyRemoved.id }, data: { removedAt: earlier } });
    const now = new Date();

    await retireUnusedUploads(db, now);
    const second = await retireUnusedUploads(db, new Date(now.getTime() + 1000));

    expect(second.removed).toBe(0);
    expect(await removedAt(old.id)).toEqual(now);
    expect((await removedAt(alreadyRemoved.id))?.getTime()).toBe(earlier.getTime());
  });

  it("carries on when one Image can't be marked", async () => {
    const user = await createUser();
    const stuck = await upload(user.id, "AVATAR", 100);
    const fine = await upload(user.id, "AVATAR", 100);
    const failing = Object.create(db, {
      image: {
        value: {
          findMany: db.image.findMany.bind(db.image),
          updateMany: (args: { where: { id: string } }) => {
            if (args.where.id === stuck.id) throw new Error("db hiccup");
            return db.image.updateMany(args as never);
          },
        },
      },
    });
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await retireUnusedUploads(failing);

    expect(result.failed).toBe(1);
    expect(await removedAt(stuck.id)).toBeNull();
    expect(await removedAt(fine.id)).not.toBeNull();
  });
});
