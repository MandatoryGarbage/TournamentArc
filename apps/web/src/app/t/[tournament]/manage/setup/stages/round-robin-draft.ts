import {
  checkRoundRobinStages,
  matchCount,
  poolSizes,
  roundCount,
  type EliminationStageDefinition,
  type StageCheck,
} from "@tournamentarc/bracket-engine";
import type { TieBreakerChoice } from "@tournamentarc/shared";
import type { SetupPage } from "@/server/setup-page";
import type { StageInput } from "./draft";

// The round robin Stage editor's draft: what the Admin has typed and the live checks on it (round-robin
// spec §3.2, §3.3). Pure, so it's tested without rendering.

export interface RoundRobinDraft {
  name: string;
  pools: string;
  /** Empty in a round robin-only Tournament, which has no Bracket to send Qualifiers to. */
  qualifiersPerPool: string;
  firstTo: string;
  /** In the Admin's order; Seed is implied last. */
  tieBreakers: TieBreakerChoice[];
}

export const TIE_BREAKER_NAMES: Record<TieBreakerChoice, string> = {
  HEAD_TO_HEAD: "Head-to-head",
  GAME_DIFFERENCE: "Game difference",
  GAMES_WON: "Games won",
};

export const ALL_TIE_BREAKERS: readonly TieBreakerChoice[] = ["HEAD_TO_HEAD", "GAME_DIFFERENCE", "GAMES_WON"];

export function draftFromRoundRobinStage(stage: SetupPage["stages"][number]): RoundRobinDraft {
  return {
    name: stage.name,
    pools: String(stage.poolCount),
    qualifiersPerPool: stage.qualifiersPerPool === null ? "" : String(stage.qualifiersPerPool),
    firstTo: String(stage.defaultFirstTo),
    tieBreakers: [...stage.tieBreakers],
  };
}

const WHOLE = /^-?\d+$/;
const whole = (text: string): number | null => (WHOLE.test(text.trim()) ? Number(text.trim()) : null);

/**
 * What Save sends: the round robin Stage from the draft, then the Bracket Stages after it as they're
 * saved. `null` while a field isn't a whole number.
 */
export function roundRobinInput(
  draft: RoundRobinDraft,
  hasBracket: boolean,
  later: SetupPage["stages"],
): (StageInput & { qualifiersPerPool?: number | null; tieBreakers?: TieBreakerChoice[] })[] | null {
  const poolCount = whole(draft.pools);
  const defaultFirstTo = whole(draft.firstTo);
  const qualifiers = hasBracket ? whole(draft.qualifiersPerPool) : null;
  if (poolCount === null || defaultFirstTo === null || (hasBracket && qualifiers === null)) return null;
  return [
    {
      name: draft.name.trim(),
      cut: hasBracket ? poolCount * qualifiers! : null,
      poolCount,
      defaultFirstTo,
      firstToOverrides: [],
      qualifiersPerPool: qualifiers,
      tieBreakers: draft.tieBreakers,
    },
    ...later.map((s) => ({
      name: s.name,
      cut: s.cut,
      poolCount: s.poolCount,
      defaultFirstTo: s.defaultFirstTo,
      firstToOverrides: s.firstToOverrides.map((o) => ({ top: o.top, firstTo: o.firstTo })),
    })),
  ];
}

/** The engine's round robin checks on the draft, for the Participants entered so far. `null` while a field isn't a number. */
export function liveRoundRobinCheck(
  draft: RoundRobinDraft,
  participants: number,
  later: SetupPage["stages"],
  bracketFormat: SetupPage["bracketFormat"],
): StageCheck | null {
  const hasBracket = bracketFormat !== null;
  const pools = whole(draft.pools);
  const firstTo = whole(draft.firstTo);
  const qualifiers = hasBracket ? whole(draft.qualifiersPerPool) : null;
  if (pools === null || firstTo === null || (hasBracket && qualifiers === null)) return null;
  const format = bracketFormat === "SINGLE_ELIMINATION" ? "singleElimination" : "doubleElimination";
  return checkRoundRobinStages({
    seeds: Array.from({ length: participants }, (_, i) => i + 1),
    stages: [
      {
        format: "roundRobin",
        pools,
        qualifiersPerPool: qualifiers,
        firstTo,
        tieBreakers: [...draft.tieBreakers.map(toEngine), "seed"],
      },
      ...later.map((s): EliminationStageDefinition => ({
        format,
        cut: s.cut,
        pools: s.poolCount,
        firstTo: s.defaultFirstTo,
        firstToOverrides: s.firstToOverrides,
      })),
    ],
  });
}

const toEngine = (t: TieBreakerChoice) =>
  ({ HEAD_TO_HEAD: "headToHead", GAME_DIFFERENCE: "gameDifference", GAMES_WON: "gamesWon" })[t] as
    "headToHead" | "gameDifference" | "gamesWon";

export interface PoolFigures {
  /** Each Pool's size, Pool 1 first. */
  sizes: number[];
  /** The largest Pool's Matches and Rounds. */
  matches: number;
  rounds: number;
}

/** Pool sizes and the Matches and Rounds in the largest Pool (spec §3.2), or `null` while Pools isn't a number or there's nobody. */
export function poolFigures(participants: number, poolsText: string): PoolFigures | null {
  const pools = whole(poolsText);
  if (pools === null || pools < 1 || pools > 1000 || participants < 1) return null;
  const sizes = poolSizes(participants, pools);
  const largest = Math.max(...sizes);
  return { sizes, matches: matchCount(largest), rounds: roundCount(largest) };
}

/** Moves a Tie-breaker one place (`by` is -1 for earlier, 1 for later), or leaves the list as it is at the ends. */
export function moveTieBreaker(
  list: readonly TieBreakerChoice[],
  index: number,
  by: -1 | 1,
): TieBreakerChoice[] {
  const to = index + by;
  if (to < 0 || to >= list.length) return [...list];
  const copy = [...list];
  const [item] = copy.splice(index, 1);
  copy.splice(to, 0, item!);
  return copy;
}
