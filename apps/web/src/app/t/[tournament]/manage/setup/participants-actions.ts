"use server";

import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { addParticipant, editParticipant, removeParticipant } from "@/server/participants";
import { searchPlayers } from "@/server/players";
import { revalidateSetup } from "./revalidate";

// Server Actions for the Participants section (spec §5.4). Each save ends with revalidateSetup, so
// the readiness checklist and the list come back fresh.

export async function searchPlayersAction(input: { tournamentId: string; query: string }) {
  return runOperation(async () => searchPlayers(getDb(), (await requireUser()).id, input));
}

export async function addParticipantAction({
  slug,
  ...input
}: {
  slug: string;
  tournamentId: string;
  player: { playerId: string } | { name: string };
  entryName: string;
}) {
  return runOperation(async () => {
    await addParticipant(getDb(), (await requireUser()).id, input);
    revalidateSetup(slug);
    return { added: true as const };
  });
}

export async function editParticipantAction({
  slug,
  ...input
}: {
  slug: string;
  tournamentId: string;
  participantId: string;
  entryName: string;
}) {
  return runOperation(async () => {
    await editParticipant(getDb(), (await requireUser()).id, input);
    revalidateSetup(slug);
    return { edited: true as const };
  });
}

export async function removeParticipantAction({
  slug,
  ...input
}: {
  slug: string;
  tournamentId: string;
  participantId: string;
}) {
  return runOperation(async () => {
    await removeParticipant(getDb(), (await requireUser()).id, input);
    revalidateSetup(slug);
    return { removed: true as const };
  });
}
