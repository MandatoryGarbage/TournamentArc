import { setAvatarInput, type SetAvatarInput } from "@tournamentarc/shared";
import { NotFoundError } from "./errors";
import { parseInput, type Db } from "./operation";

// A User's custom avatar (ADR-0006). The upload (images.ts) only stores an Image; these operations make
// it the avatar. `User.avatarImageId` is written nowhere else, so signing in again can't overwrite it.

/**
 * Makes an Image the acting User's avatar. It must be an Image they uploaded as an AVATAR that hasn't
 * been removed or taken down, otherwise NotFoundError (the same answer for someone else's Image, so
 * ids can't be probed). Their previous avatar is marked removed, and so is any other avatar upload of
 * theirs that never became the avatar (a cancelled or abandoned one), for the purge job to delete.
 */
export async function setAvatar(db: Db, actingUserId: string, input: SetAvatarInput): Promise<void> {
  const { imageId } = parseInput(setAvatarInput, input);
  await db.$transaction(async (tx) => {
    // One change of avatar at a time per User.
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${actingUserId} FOR UPDATE`;
    const image = await tx.image.findFirst({
      where: { id: imageId, uploadedById: actingUserId, kind: "AVATAR", removedAt: null },
      select: { id: true },
    });
    if (!image) throw new NotFoundError("Image", imageId);
    await tx.image.updateMany({
      where: { uploadedById: actingUserId, kind: "AVATAR", removedAt: null, id: { not: imageId } },
      data: { removedAt: new Date() },
    });
    await tx.user.update({ where: { id: actingUserId }, data: { avatarImageId: imageId } });
  });
}

/**
 * Goes back to the Discord avatar: clears the acting User's custom avatar and marks their avatar
 * Images removed. Does nothing if they have none.
 */
export async function removeAvatar(db: Db, actingUserId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${actingUserId} FOR UPDATE`;
    await tx.image.updateMany({
      where: { uploadedById: actingUserId, kind: "AVATAR", removedAt: null },
      data: { removedAt: new Date() },
    });
    await tx.user.update({ where: { id: actingUserId }, data: { avatarImageId: null } });
  });
}
