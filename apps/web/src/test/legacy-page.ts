import { bracketFormatOf, hasRoundRobin } from "@tournamentarc/shared";
import type { BracketData } from "@/components/bracket/types";
import type { RoundRobinData } from "@/components/round-robin/model";
import type { PageSegment, PageStage, TournamentPage } from "@/server/tournament-page";

export type LegacyPageInput = Omit<TournamentPage, "stages" | "matches" | "segments"> & {
  stages: (Omit<PageStage, "format" | "segment"> & Partial<Pick<PageStage, "format" | "segment">>)[];
  matches?: unknown[];
  bracket?: BracketData | null;
  roundRobin?: RoundRobinData | null;
  bracketProjected?: boolean;
};

/**
 * Test helper: builds a Tournament page read from the shape the page tests were written in: one
 * `bracket` and one `roundRobin` for the whole Tournament, with the Stages not saying their Format.
 * The Format preset (`format`) says which Stages are round robin: Stage 1 when it has round robin,
 * every other Stage a Bracket's. Returns the read as the server hands it over, with `segments`.
 */
export function legacyPage(input: LegacyPageInput): TournamentPage {
  const { bracket = null, roundRobin = null, bracketProjected = false, ...rest } = input;
  const robinFirst = hasRoundRobin(input.format);
  const eliminationFormat = bracketFormatOf(input.format) ?? "SINGLE_ELIMINATION";
  const bracketStages = input.stages.filter((_, i) => !(robinFirst && i === 0));
  const bracketId = bracketStages[0]?.stageId;
  const stages: PageStage[] = input.stages.map((s, i) => ({
    ...s,
    format: s.format ?? (robinFirst && i === 0 ? "ROUND_ROBIN" : eliminationFormat),
    segment: s.segment ?? (robinFirst && i > 0 ? 1 : 0),
  }));
  const segments: PageSegment[] = [];
  if (robinFirst && input.stages[0]) {
    segments.push({
      kind: "roundRobin",
      stageId: input.stages[0].stageId,
      roundRobin,
      projected: false,
    });
  }
  if (bracketId && bracketStages.length > 0) {
    segments.push({
      kind: "bracket",
      bracketId,
      stageIds: bracketStages.map((s) => s.stageId),
      bracket: bracket && { ...bracket, bracketId },
      projected: bracketProjected,
    });
  }
  const matches = ((input.matches ?? []) as { bracketId?: string | null; side: string }[]).map((m) => ({
    ...m,
    bracketId: m.bracketId ?? (m.side === "ROUND_ROBIN" ? null : (bracketId ?? null)),
  }));
  return { ...rest, stages, matches, segments } as unknown as TournamentPage;
}

/** A Stage as the page tests build it, before `legacyPage` gives it a Format and segment. */
export type LegacyStage = Omit<PageStage, "format" | "segment">;
