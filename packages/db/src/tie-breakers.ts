import type { TieBreaker } from "./generated/prisma/client";

/**
 * The Tie-breakers a new round robin Stage starts with, in order (round-robin spec §2.4). Seed is
 * implied last and isn't stored.
 */
export const DEFAULT_TIE_BREAKERS: readonly TieBreaker[] = ["HEAD_TO_HEAD", "GAME_DIFFERENCE", "GAMES_WON"];
