"use server";

import { revalidateManage } from "@/server/revalidate-tournament";
import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { dqFromTournament, undoDqFromTournament } from "@/server/dq-from-tournament";
import { participantPanel, undoDqPreview } from "@/server/participant-panel";

// Server Actions for the Participant panel, which any staff screen can open (Participants page,
// queue, Match panel). Saves revalidate the whole staff area, so whichever screen it's on shows them.

interface ParticipantInput {
  tournamentId: string;
  participantId: string;
}

const refresh = revalidateManage;

export async function loadParticipantPanelAction(input: ParticipantInput) {
  return runOperation(async () => participantPanel(getDb(), (await requireUser()).id, input));
}

export async function dqFromTournamentPanelAction({ slug, ...input }: ParticipantInput & { slug: string }) {
  return runOperation(async () => {
    await dqFromTournament(getDb(), (await requireUser()).id, input);
    refresh();
  });
}

export async function undoDqPreviewPanelAction(input: ParticipantInput) {
  return runOperation(async () => undoDqPreview(getDb(), (await requireUser()).id, input));
}

export async function undoDqPanelAction({
  slug,
  ...input
}: ParticipantInput & { slug: string; confirmedClears: { matchId: string; version: number }[] }) {
  return runOperation(async () => {
    await undoDqFromTournament(getDb(), (await requireUser()).id, input);
    refresh();
  });
}
