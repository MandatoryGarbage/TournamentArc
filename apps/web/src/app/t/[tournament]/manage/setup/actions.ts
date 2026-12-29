"use server";

import { revalidateEventPages, revalidatePublicPages } from "@/server/revalidate-tournament";
import type { NameRoundsFrom, RoundNames, ScheduleInput, TournamentFormat } from "@tournamentarc/shared";
import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { setCheckInEnabled } from "@/server/check-in";
import { getDb } from "@/server/db";
import { resetTournament } from "@/server/reset-tournament";
import { setRegistrationOpen } from "@/server/self-registration";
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
  name?: string;
  slug?: string;
  titleId?: string;
  format?: TournamentFormat;
  grandFinalsReset?: boolean;
  /** Markdown. Empty clears it. */
  description?: string;
  nameRoundsFrom?: NameRoundsFrom;
  roundNames?: RoundNames;
  /** The Round names of other Brackets, each by its first Stage's id. */
  bracketRoundNames?: { bracketId: string; names: RoundNames }[];
  /** The start date and time, `null` to clear it. */
  schedule?: ScheduleInput | null;
}

/** Saves the settings given. Returns the slug, which is new when the Admin changed it. */
export async function saveSettingsAction(input: SaveSettingsInput) {
  return runOperation(async () => {
    const { tournament } = await editTournamentSettings(getDb(), (await requireUser()).id, input);
    revalidateSetup();
    // The description and the start time show on the public pages.
    if (input.description !== undefined || input.schedule !== undefined) revalidatePublicPages();
    if (input.schedule !== undefined) revalidateEventPages();
    return { slug: tournament.slug };
  });
}

export async function setPublishedAction(input: { tournamentId: string; slug: string; published: boolean }) {
  return runOperation(async () => {
    const { tournamentId, published } = input;
    const db = getDb();
    const userId = (await requireUser()).id;
    await (published ? publishTournament : unpublishTournament)(db, userId, { tournamentId });
    revalidateSetup();
    revalidateEventPages();
    return { published };
  });
}

/** Turns check-in on or off (registration spec §6.1). */
export async function setCheckInEnabledAction(input: { tournamentId: string; enabled: boolean }) {
  return runOperation(async () => {
    const value = await setCheckInEnabled(getDb(), (await requireUser()).id, input);
    revalidateSetup();
    return value;
  });
}

/** Opens or closes registration (registration spec §3.1). */
export async function setRegistrationOpenAction(input: { tournamentId: string; open: boolean }) {
  return runOperation(async () => {
    const result = await setRegistrationOpen(getDb(), (await requireUser()).id, input);
    revalidateSetup();
    revalidatePublicPages();
    return result;
  });
}

/** Returns a started Tournament to Draft, deleting everything produced by play. */
export async function resetTournamentAction(input: { tournamentId: string }) {
  return runOperation(async () => {
    await resetTournament(getDb(), (await requireUser()).id, input);
    revalidateSetup();
    revalidatePublicPages();
    revalidateEventPages();
  });
}

/**
 * Deletes the Tournament (spec §5.2). Doesn't revalidate its own `/manage` pages: they're a 404 now,
 * so the client leaves them for `/`. The lists it was on are refreshed.
 */
export async function deleteTournamentAction(input: { tournamentId: string }) {
  return runOperation(async () => {
    await deleteTournament(getDb(), (await requireUser()).id, input);
    revalidateEventPages();
  });
}
