"use server";

import { revalidatePath } from "next/cache";
import type { SetAvatarInput } from "@tournamentarc/shared";
import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { removeAvatar, setAvatar } from "@/server/avatar";
import { getDb } from "@/server/db";

/** Makes an uploaded Image (see `uploadImageAction`, kind AVATAR) the signed-in User's avatar. */
export async function setAvatarAction(input: SetAvatarInput) {
  return runOperation(async () => {
    const user = await requireUser();
    await setAvatar(getDb(), user.id, input);
    revalidatePath("/account");
  });
}

/** Goes back to the Discord avatar. */
export async function removeAvatarAction() {
  return runOperation(async () => {
    const user = await requireUser();
    await removeAvatar(getDb(), user.id);
    revalidatePath("/account");
  });
}
