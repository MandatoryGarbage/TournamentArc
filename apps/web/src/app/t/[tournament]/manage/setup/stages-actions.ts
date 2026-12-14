"use server";

import { runOperation } from "@/lib/operations/server";
import type { TieBreakerChoice } from "@tournamentarc/shared";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { defineStages } from "@/server/stages";
import { revalidateSetup } from "./revalidate";

export interface SaveStagesInput {
  tournamentId: string;
  /** The slug the page is at, to revalidate it. */
  slug: string;
  stages: {
    name: string;
    cut: number | null;
    poolCount: number;
    defaultFirstTo: number;
    firstToOverrides: { top: number; firstTo: number }[];
    /** Round robin Stage only, when a Bracket follows. */
    qualifiersPerPool?: number | null;
    /** Round robin Stage only, in order. Seed is implied last. */
    tieBreakers?: TieBreakerChoice[];
  }[];
}

/** Replaces the Tournament's Stages with the given list, in play order. */
export async function saveStagesAction({ slug, ...input }: SaveStagesInput) {
  return runOperation(async () => {
    const { stages } = await defineStages(getDb(), (await requireUser()).id, input);
    revalidateSetup();
    return { count: stages.length };
  });
}
