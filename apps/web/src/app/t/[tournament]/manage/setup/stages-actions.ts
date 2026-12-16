"use server";

import { runOperation } from "@/lib/operations/server";
import type { StageFormat, TieBreakerChoice } from "@tournamentarc/shared";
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
    /** Left out, it's the Format the Stage in that position has now. */
    format?: StageFormat;
    cut: number | null;
    poolCount: number;
    defaultFirstTo: number;
    firstToOverrides: { top: number; firstTo: number }[];
    /** Round robin Stage only, on every Stage but the last. */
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
