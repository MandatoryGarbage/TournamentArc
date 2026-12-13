import { describe, expect, it } from "vitest";
import { removeAvatar, setAvatar } from "./avatar";
import { NotFoundError } from "./errors";
import { uploadImage } from "./images";
import { rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { createUser } from "./testing/fixtures";
import { png } from "./testing/images";
import { testStore } from "./testing/storage";

// A User's custom avatar (ADR-0006): only their own AVATAR upload can become it, replacing or removing it
// marks the old Image removed, and a missing Image row (after the purge job) just clears it.

async function uploadAvatar(userId: string, limit?: number) {
  const bytes = await png();
  return uploadImage(
    db,
    userId,
    { kind: "AVATAR", file: new Blob([new Uint8Array(bytes)]) },
    { store: testStore, limit },
  );
}
const avatarOf = async (userId: string) =>
  (await db.user.findUniqueOrThrow({ where: { id: userId } })).avatarImageId;
const removedAt = async (id: string) => (await db.image.findUniqueOrThrow({ where: { id } })).removedAt;

describe("setAvatar", () => {
  it("makes the upload the avatar, without touching the Discord image", async () => {
    const user = await createUser();
    await db.user.update({ where: { id: user.id }, data: { image: "https://cdn.discordapp.com/a.png" } });
    const uploaded = await uploadAvatar(user.id);

    await setAvatar(db, user.id, { imageId: uploaded.id });

    expect(await avatarOf(user.id)).toBe(uploaded.id);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).image).toBe(
      "https://cdn.discordapp.com/a.png",
    );
    expect(await removedAt(uploaded.id)).toBeNull();
  });

  it("marks the old avatar, and any upload that never became one, removed when replacing", async () => {
    const user = await createUser();
    const first = await uploadAvatar(user.id);
    await setAvatar(db, user.id, { imageId: first.id });
    const abandoned = await uploadAvatar(user.id);
    const second = await uploadAvatar(user.id);

    await setAvatar(db, user.id, { imageId: second.id });

    expect(await avatarOf(user.id)).toBe(second.id);
    expect(await removedAt(first.id)).not.toBeNull();
    expect(await removedAt(abandoned.id)).not.toBeNull();
    expect(await removedAt(second.id)).toBeNull();
  });

  it("setting the current avatar again changes nothing", async () => {
    const user = await createUser();
    const uploaded = await uploadAvatar(user.id);
    await setAvatar(db, user.id, { imageId: uploaded.id });
    await setAvatar(db, user.id, { imageId: uploaded.id });

    expect(await avatarOf(user.id)).toBe(uploaded.id);
    expect(await removedAt(uploaded.id)).toBeNull();
  });

  it("refuses someone else's Image, as if it didn't exist", async () => {
    const user = await createUser();
    const other = await createUser();
    const theirs = await uploadAvatar(other.id);

    expect(await rejectionOf(setAvatar(db, user.id, { imageId: theirs.id }))).toBeInstanceOf(NotFoundError);
    expect(await avatarOf(user.id)).toBeNull();
    expect(await removedAt(theirs.id)).toBeNull();
  });

  it("refuses an Image of another kind, a removed one and one that doesn't exist", async () => {
    const user = await createUser();
    const banner = await db.image.create({
      data: { kind: "EVENT_BANNER", uploadedById: user.id, variants: {} },
    });
    const removed = await db.image.create({
      data: { kind: "AVATAR", uploadedById: user.id, variants: {}, removedAt: new Date() },
    });

    for (const imageId of [banner.id, removed.id, "no-such-image"]) {
      expect(await rejectionOf(setAvatar(db, user.id, { imageId }))).toBeInstanceOf(NotFoundError);
    }
    expect(await avatarOf(user.id)).toBeNull();
    expect(await removedAt(banner.id)).toBeNull();
  });
});

describe("removeAvatar", () => {
  it("clears the avatar and marks its Image removed, and does nothing without one", async () => {
    const user = await createUser();
    await removeAvatar(db, user.id);
    const uploaded = await uploadAvatar(user.id);
    await setAvatar(db, user.id, { imageId: uploaded.id });

    await removeAvatar(db, user.id);

    expect(await avatarOf(user.id)).toBeNull();
    expect(await removedAt(uploaded.id)).not.toBeNull();
  });
});

describe("the avatar's foreign key", () => {
  it("is cleared, not blocking, when the purge job deletes the Image row", async () => {
    const user = await createUser();
    const uploaded = await uploadAvatar(user.id);
    await setAvatar(db, user.id, { imageId: uploaded.id });

    await db.image.delete({ where: { id: uploaded.id } });

    expect(await avatarOf(user.id)).toBeNull();
  });
});

describe("the daily upload limit", () => {
  it("counts avatar uploads", async () => {
    const user = await createUser();
    await uploadAvatar(user.id, 1);

    const error = await rejectionOf(uploadAvatar(user.id, 1));

    expect(error).toMatchObject({ rule: "IMAGE_LIMIT_REACHED" });
  });
});
