import { matchCount, poolSizes, roundCount } from "@tournamentarc/bracket-engine";
import type { TieBreakerChoice } from "@tournamentarc/shared";

// What the round robin Stage card shows: the Tie-breaker names and the Pool figures (round-robin spec §3.2).
// Pure, so it's tested without rendering.

export const TIE_BREAKER_NAMES: Record<TieBreakerChoice, string> = {
  HEAD_TO_HEAD: "Head-to-head",
  GAME_DIFFERENCE: "Game difference",
  GAMES_WON: "Games won",
};

export const ALL_TIE_BREAKERS: readonly TieBreakerChoice[] = ["HEAD_TO_HEAD", "GAME_DIFFERENCE", "GAMES_WON"];

const WHOLE = /^-?\d+$/;
const whole = (text: string): number | null => (WHOLE.test(text.trim()) ? Number(text.trim()) : null);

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
