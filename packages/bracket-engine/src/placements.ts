import type { MatchState, RunningTournament } from "./progression";

/** One Participant's Placement, once it's known. */
export interface ParticipantPlacement {
  /** The Participant's stored Seed. */
  seed: number;
  /**
   * 1 for the Tournament winner. Otherwise everyone knocked out in the same Round shares one
   * Placement: 1 + the number of Participants who finish above that Round. `null` for a Participant
   * knocked out without ever playing a Match (every Match they had was a DQ or a Bye): they get no
   * Placement.
   */
  placement: number | null;
  /**
   * Whether the Match that decided it was a DQ: the one they were knocked out in, or for the
   * Tournament winner, the one that decided the Tournament. Rankings can leave these out.
   */
  byDq: boolean;
}

/**
 * Placements (spec §4.6) from the Matches so far. Works on an unfinished Tournament too: only
 * Participants already knocked out (and the winner, once known) are listed. Pools don't matter,
 * and there are never tie-breaks.
 *
 * Single Elimination knocks Participants out in every Round. Double Elimination knocks them out in
 * Losers Bracket Rounds, Grand Finals and Grand Finals Reset; the loser of whichever of those last
 * two decides the Tournament is 2nd.
 *
 * A Bracket that hands over at a Cut (its last Stage has Qualifiers, see `TournamentInput.continues`)
 * lists only the Participants knocked out in it, each below the Qualifiers: 1 + the Cut + the number
 * knocked out in later Rounds. Nobody in it is 1st.
 *
 * Listed by Placement, then Seed, with Participants who get no Placement last.
 */
export function tournamentPlacements(
  t: RunningTournament,
  matches: readonly MatchState[],
): ParticipantPlacement[] {
  const { bracket } = t.layout;
  const singleElimination = bracket.format === "singleElimination";
  const knockoutSide = singleElimination ? "winners" : "losers";
  const cut = t.layout.stages[t.layout.stages.length - 1]!.qualifiers;
  // Where the Bracket hands over, only the Rounds up to the Cut are played.
  const knockoutRounds = cut
    ? Math.max(
        0,
        ...t.layout.matches.filter((m) => m.position.side === knockoutSide).map((m) => m.position.round),
      )
    : singleElimination
      ? bracket.rounds
      : bracket.losersRounds;

  // How many are knocked out in each Round: one per Match that exists in it.
  const knockedOut = Array.from({ length: knockoutRounds + 1 }, () => 0);
  for (const m of t.layout.matches) {
    if (m.position.side === knockoutSide) knockedOut[m.position.round]!++;
  }
  // 1 + the winner + 2nd (Single Elimination's final is its last Round) + everyone knocked out later.
  const roundPlacement: number[] = [];
  let above = cut ? cut.winners + cut.losers : singleElimination ? 1 : 2;
  for (let round = knockoutRounds; round >= 1; round--) {
    roundPlacement[round] = 1 + above;
    above += knockedOut[round]!;
  }

  const played = new Set<number>();
  for (const m of matches) {
    if (m.result?.outcome === "played") {
      played.add(m.participantA!);
      played.add(m.participantB!);
    }
  }

  const placements: ParticipantPlacement[] = [];
  const knockOut = (match: MatchState, placement: number) => {
    const loser = match.result!.winner === match.participantA ? match.participantB! : match.participantA!;
    placements.push({
      seed: loser,
      placement: played.has(loser) ? placement : null,
      byDq: match.result!.outcome === "dq",
    });
  };
  const crown = (match: MatchState) =>
    placements.push({ seed: match.result!.winner, placement: 1, byDq: match.result!.outcome === "dq" });

  const completed = matches.filter((m) => m.status === "completed" && m.result);
  for (const m of completed) {
    const { side, round } = m.position;
    if (side === knockoutSide) {
      knockOut(m, roundPlacement[round]!);
      // Single Elimination's last Round decides the Tournament.
      if (singleElimination && !cut && round === knockoutRounds) crown(m);
    } else if (side === "grandFinals") {
      // Grand Finals only decides the Tournament unless Grand Finals Reset is called for.
      const resetCalledFor = round === 1 && t.reset && m.result!.winner === m.participantB;
      if (!resetCalledFor) {
        knockOut(m, 2);
        crown(m);
      }
    }
  }

  const rank = (p: ParticipantPlacement) => p.placement ?? Number.MAX_SAFE_INTEGER;
  return placements.sort((a, b) => rank(a) - rank(b) || a.seed - b.seed);
}
