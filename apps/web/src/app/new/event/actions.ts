"use server";

import { revalidatePath } from "next/cache";
import type { CreateEventInput } from "@tournamentarc/shared";
import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { createEvent } from "@/server/events";

/** Creates the Event for the signed-in User, who becomes its first Event Admin. Returns the slug to open. */
export async function createEventAction(input: CreateEventInput) {
  return runOperation(async () => {
    const user = await requireUser();
    const event = await createEvent(getDb(), user.id, input);
    revalidatePath("/");
    return { slug: event.slug };
  });
}
