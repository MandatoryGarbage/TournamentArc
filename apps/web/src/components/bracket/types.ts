import type { MatchPosition, MatchState, TournamentLayout } from "@tournamentarc/bracket-engine";

/**
 * One Participant as the Bracket draws them. The engine names Participants by stored Seed, so the
 * Bracket looks them up here by `seed`.
 */
export interface BracketParticipant {
  /** The stored Seed, exactly as the layout and Match states use it (gaps allowed). */
  seed: number;
  entryName: string;
  /** DQ'd from the Tournament: they get a "DQ'd" tag wherever their Entry Name appears. */
  dqFromTournament?: boolean;
}

/**
 * Which part of the Bracket to draw.
 *
 * - `bracket`: the whole Bracket, every Stage, ending in Grand Finals (Double Elimination) or the
 *   last Winners Bracket Match (Single Elimination).
 * - `pool`: one Pool's section of one Stage (ADR-0002). Only that Pool's Matches are drawn, and it
 *   ends in Qualifier slots instead of later Rounds. A Stage with one Pool is `pool: 1`. In the last
 *   Stage there are no Qualifier slots: it ends in Grand Finals (or the last Match) instead.
 */
export type BracketSection = { kind: "bracket" } | { kind: "pool"; stage: number; pool: number };

/**
 * Everything the Bracket draws from. It's what a page read hands over, and it's all plain data, so
 * a Server Component can pass it to this Client Component as is.
 *
 * - The Projected Bracket (Draft, no Match exists yet): `matches` is empty. Every Match is drawn
 *   from the layout with the Participants its Seeds give it, and nothing is "on now" or decided.
 * - A running Tournament: `matches` holds every Match that exists (from the engine's `MatchState`,
 *   as the server's `toMatchState` builds it). A Match in the layout without a state yet (a later
 *   Stage that hasn't started) is drawn the same way as in the Projected Bracket.
 */
export interface BracketData {
  /** The Bracket this is: its first Stage's id (`Match.bracketId`). Positions repeat across Brackets, so Matches are told apart by it. None unless given. */
  bracketId?: string;
  /** The engine's Tournament layout (`tournamentLayout(...).layout`). */
  layout: TournamentLayout;
  /** Every Match that exists, in any order. Empty for the Projected Bracket. */
  matches: readonly MatchState[];
  /** Every Participant in the Tournament, in any order. */
  participants: readonly BracketParticipant[];
  /**
   * Entry Seeds nobody holds (round-robin spec §2.5, decision 19): a Participant DQ'd from the
   * Tournament in a qualifying place doesn't qualify and isn't replaced, so their Entry Seed plays as
   * a Bye. They're treated as DQ'd from the Tournament when projecting, and every Match against one is
   * left out, like a Match against a Bye. None unless given.
   */
  vacant?: readonly number[];
  /** Whether Grand Finals Reset is on for this Tournament. Ignored in Single Elimination. */
  reset: boolean;
  /**
   * The Tournament's "Name Rounds from" setting as bracket-engine takes it (`roundNamingThreshold`):
   * 8, 16, 32, or 0 to number every Round. Top 8, the default setting, unless given.
   */
  nameRoundsFrom?: number;
  /** Custom Round names by `roundKey` that are in force (`activeRoundNames`). None unless given. */
  roundNames?: Readonly<Record<string, string>>;
  /**
   * Each Stage's name, Stage 1 first, for Qualifier slots ("→ Top 8 (Winners Bracket)"). A Stage
   * without a name here is called "Stage N".
   */
  stageNames?: readonly string[];
  /**
   * Set when the Bracket hands over its Qualifiers at its Cut to a Stage of another kind: how many there are.
   * Its Qualifier slots then read "→ Top {handOverCut}". None unless given.
   */
  handOverCut?: number;
  /**
   * `positionKey`s of Matches whose state comes from Queued reports (offline reporting, ui-core
   * §6.9): drawn as Provisional. Their results never fill a Qualifier slot, and a later Stage's
   * Match is never filled from them. None unless given.
   */
  provisional?: ReadonlySet<string>;
}

export interface BracketProps extends BracketData {
  /** Which part of the Bracket to draw. The whole Bracket unless given. */
  section?: BracketSection;
  /**
   * Called with a Match's position when it's chosen (staff screens open the Match panel with it).
   * Without it, Matches aren't interactive. The faded "Reset (if needed)" slot isn't a Match, so it
   * never calls this.
   */
  onMatchSelect?: (position: MatchPosition) => void;
  /** Narrows which Matches `onMatchSelect` makes tappable. Left out, all of them are. */
  canSelect?: (position: MatchPosition) => boolean;
  /** The accessible name of the whole drawing, for example "Pool 3". "Bracket" unless given. */
  label?: string;
  className?: string;
}
