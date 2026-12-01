"use server";

import { revalidatePath } from "next/cache";
import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { matchPanel } from "@/server/match-panel";
import { callMatch, dqInMatch, reportResult, uncallMatch } from "@/server/matches";

// Server Actions for the Match panel, which any staff screen can open (queue, Bracket). Each save
// revalidates the whole staff area, so whichever screen the panel is on shows the change.

interface MatchInput {
  tournamentId: string;
  slug: string;
  matchId: string;
  version: number;
}

const refresh = (slug: string) => revalidatePath(`/t/${slug}/manage`, "layout");

export async function loadMatchPanelAction(input: { tournamentId: string; matchId: string }) {
  return runOperation(async () => matchPanel(getDb(), (await requireUser()).id, input));
}

export async function callMatchPanelAction({ slug, ...input }: MatchInput) {
  return runOperation(async () => {
    await callMatch(getDb(), (await requireUser()).id, input);
    refresh(slug);
  });
}

export async function uncallMatchPanelAction({ slug, ...input }: MatchInput) {
  return runOperation(async () => {
    await uncallMatch(getDb(), (await requireUser()).id, input);
    refresh(slug);
  });
}

export async function reportResultPanelAction({
  slug,
  ...input
}: MatchInput & { scoreA: number; scoreB: number }) {
  return runOperation(async () => {
    await reportResult(getDb(), (await requireUser()).id, input);
    refresh(slug);
  });
}

export async function dqInMatchPanelAction({ slug, ...input }: MatchInput & { dqParticipantId: string }) {
  return runOperation(async () => {
    await dqInMatch(getDb(), (await requireUser()).id, input);
    refresh(slug);
  });
}
