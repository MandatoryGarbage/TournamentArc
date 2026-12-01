"use server";

import { revalidatePath } from "next/cache";
import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { callMatch, reportResult, uncallMatch } from "@/server/matches";

// Server Actions for the Match queue. Each revalidates the page, so Next sends the fresh queue back
// with the answer and the row's new place (or its absence) shows without a reload or a scroll jump.

interface MatchInput {
  tournamentId: string;
  slug: string;
  matchId: string;
  version: number;
}

const refresh = (slug: string) => revalidatePath(`/t/${slug}/manage/queue`);

export async function callMatchAction({ slug, ...input }: MatchInput) {
  return runOperation(async () => {
    await callMatch(getDb(), (await requireUser()).id, input);
    refresh(slug);
  });
}

export async function uncallMatchAction({ slug, ...input }: MatchInput) {
  return runOperation(async () => {
    await uncallMatch(getDb(), (await requireUser()).id, input);
    refresh(slug);
  });
}

export async function reportResultAction({
  slug,
  ...input
}: MatchInput & { scoreA: number; scoreB: number }) {
  return runOperation(async () => {
    await reportResult(getDb(), (await requireUser()).id, input);
    refresh(slug);
  });
}
