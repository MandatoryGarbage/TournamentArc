import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { PURGE_AFTER_DAYS, purgeRemovedImages } from "./image-cleanup";
import { db } from "./testing/db";
import { createUser } from "./testing/fixtures";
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
