import type { BracketData } from "@/components/bracket/types";
import type { RoundRobinData } from "@/components/round-robin/model";
import type { PageMatch, PageSegment, PageStage, TournamentPage } from "@/server/tournament-page";

// Which of the page's segments a Stage is drawn from (stage-sequences spec §8): each Stage is drawn by
// its own Format, a round robin Stage from its Pools and a Bracket's Stage from its Bracket.

/** The segment holding the Stage. */
export function segmentOf(
  page: Pick<TournamentPage, "segments">,
  stage: Pick<PageStage, "stageId">,
): PageSegment | undefined {
  return page.segments.find((s) =>
    s.kind === "roundRobin" ? s.stageId === stage.stageId : s.stageIds.includes(stage.stageId),
  );
}

/** The Bracket a Stage of an elimination Format is in, or `null` (a round robin Stage, or one that can't be laid out). */
export function bracketOf(
  page: Pick<TournamentPage, "segments">,
  stage: Pick<PageStage, "stageId">,
): BracketData | null {
  const segment = segmentOf(page, stage);
  return segment?.kind === "bracket" ? segment.bracket : null;
}

/** The round robin data of a round robin Stage, or `null`. */
export function roundRobinOf(
  page: Pick<TournamentPage, "segments">,
  stage: Pick<PageStage, "stageId">,
): RoundRobinData | null {
  const segment = segmentOf(page, stage);
  return segment?.kind === "roundRobin" ? segment.roundRobin : null;
}

/** Whether the Stage's Participants are projected from the Stages before it, which aren't Completed yet. */
export function isProjectedStage(
  page: Pick<TournamentPage, "segments">,
  stage: Pick<PageStage, "stageId">,
): boolean {
  return segmentOf(page, stage)?.projected ?? false;
}

/** The Matches of the Bracket, which share positions with other Brackets' Matches. */
export function matchesOfBracket(
  page: Pick<TournamentPage, "matches">,
  bracket: Pick<BracketData, "bracketId">,
): PageMatch[] {
  return page.matches.filter((m) => m.bracketId === bracket.bracketId);
}

/** The Bracket of the page's `index`th Bracket segment (from 0), or `null`. */
export function bracketAt(page: Pick<TournamentPage, "segments">, index = 0): BracketData | null {
  const brackets = page.segments.flatMap((s) => (s.kind === "bracket" ? [s] : []));
  return brackets[index]?.bracket ?? null;
}

/** The round robin data of the page's `index`th round robin Stage (from 0), or `null`. */
export function roundRobinAt(page: Pick<TournamentPage, "segments">, index = 0): RoundRobinData | null {
  const robins = page.segments.flatMap((s) => (s.kind === "roundRobin" ? [s] : []));
  return robins[index]?.roundRobin ?? null;
}
