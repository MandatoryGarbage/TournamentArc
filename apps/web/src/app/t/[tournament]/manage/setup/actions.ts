"use server";

import { revalidatePath } from "next/cache";
import type { NameRoundsFrom, RoundNames } from "@tournamentarc/shared";
import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import {
  deleteTournament,
  editTournamentSettings,
  publishTournament,
  unpublishTournament,
} from "@/server/tournaments";
import { revalidateSetup } from "./revalidate";

// Server Actions for the dashboard's own parts: Settings and Publish. Other sections have their own
// actions files.

export interface SaveSettingsInput {
  tournamentId: string;
  /** The slug the page is at now, to revalidate it. */
  currentSlug: string;
  name?: string;
  slug?: string;
  titleId?: string;
  format?: "SINGLE_ELIMINATION" | "DOUBLE_ELIMINATION";
  grandFinalsReset?: boolean;
  nameRoundsFrom?: NameRoundsFrom;
  roundNames?: RoundNames;
}

/** Saves the settings given. Returns the slug, which is new when the Admin changed it. */
export async function saveSettingsAction({ currentSlug, ...input }: SaveSettingsInput) {
  return runOperation(async () => {
    const { tournament } = await editTournamentSettings(getDb(), (await requireUser()).id, input);
    revalidateSetup(currentSlug);
    if (tournament.slug !== currentSlug) revalidateSetup(tournament.slug);
    return { slug: tournament.slug };
  });
}

export async function setPublishedAction(input: { tournamentId: string; slug: string; published: boolean }) {
  return runOperation(async () => {
    const { tournamentId, slug, published } = input;
    const db = getDb();
    const userId = (await requireUser()).id;
    await (published ? publishTournament : unpublishTournament)(db, userId, { tournamentId });
    revalidateSetup(slug);
    return { published };
  });
}

/**
 * Deletes the Tournament (spec §5.2). Doesn't revalidate its own `/manage` pages: they're a 404 now,
 * so the client leaves them for `/`. The lists it was on are refreshed.
 */
export async function deleteTournamentAction(input: { tournamentId: string }) {
  return runOperation(async () => {
    await deleteTournament(getDb(), (await requireUser()).id, input);
    revalidatePath("/");
  });
}
