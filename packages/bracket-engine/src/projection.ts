import type { MatchPosition, MatchSource } from "./layout";
import type { MatchState, RunningTournament } from "./progression";
import type { TournamentMatch } from "./stages";

/** One Match without a result yet, as the Projected Bracket fills it in. Participants are stored Seeds. */
export interface ProjectedMatch {
  position: MatchPosition;
  participantA: number;
  participantB: number;
  /**
   * Whether each Participant is projected: it only follows from assuming the higher Seed wins. `false`
   * for a Participant already known from the results so far (or a Seed placed there from the start).
   */
  projectedA: boolean;
  projectedB: boolean;
  /** The projected winner: the higher (lower-numbered) Seed, unless the other was DQ'd from the Tournament. */
  winner: number;
}

/** The Projected Bracket from the current results. */
export interface Projection {
  /**
   * Every Match of the Bracket without a result yet, in layout order, then Grand Finals Reset if
   * it's projected to be played or exists without a result. Empty once the Tournament is complete.
   */
  matches: ProjectedMatch[];
  /** The Tournament winner. */
  winner: number;
  /** Whether `winner` is projected, rather than known. */
  winnerProjected: boolean;
}

const key = (p: MatchPosition) => `${p.side}:${p.round}:${p.position}`;

/** Who a Match ends with: its Participants and winner, and whether any of that is projected. */
interface Outcome {
  a: number;
  b: number;
  winner: number;
  /** Whether the winner (and so the loser) is projected. */
  projected: boolean;
}

/**
 * Fills in every Match still to be decided by assuming the higher (lower-numbered) Seed wins it
 * (CONTEXT.md, Projected Bracket). Completed Matches, DQs included, keep their real results, so the
 * projection starts from the current state; with no Match states it's the whole Bracket before the
 * first Stage starts. Winners and losers move along the layout's paths, through Qualifier slots into
 * later Stages and on to Grand Finals. Pools are sections of one Bracket, so Seeds compare across
 * Pools.
 *
 * A Participant DQ'd from the Tournament loses every projected Match, just as they'd lose it by DQ.
 * When both were, the one DQ'd first loses.
 *
 * Grand Finals Reset is projected only when it's on and the Losers Bracket Participant (Grand Finals
 * Participant B) is projected to win Grand Finals; they then win the Reset too.
 */
export function projectRemaining(t: RunningTournament, matches: readonly MatchState[]): Projection {
  if (endsAtCut(t)) {
    throw new Error("This Bracket hands over at a Cut and has no winner of its own: use projectBracket");
  }
  return projectFrom(t, matches).projection();
}

/** Whether the Bracket stops at a Cut and hands over, instead of playing to its end. */
function endsAtCut(t: RunningTournament): boolean {
  return t.layout.stages[t.layout.stages.length - 1]!.qualifiers !== null;
}

/** How a Match of the Bracket ends, from the results so far and the projection for the rest. */
export interface BracketOutcome {
  participantA: number;
  participantB: number;
  winner: number;
  /** Whether the winner (and so the loser) is projected rather than known. */
  projected: boolean;
}

/**
 * Projects every Match of any Bracket, one that hands over at a Cut (see `TournamentInput.continues`)
 * included: the Matches without a result (as in `projectRemaining`, but without Grand Finals Reset),
 * and how every Match of the layout ends, by position key (`side:round:position`). A Bracket that
 * plays to its end has more in `projectRemaining`.
 */
export function projectBracket(
  t: RunningTournament,
  matches: readonly MatchState[],
): { matches: ProjectedMatch[]; outcomes: Map<string, BracketOutcome> } {
  const run = projectFrom(t, matches);
  const outcomes = new Map<string, BracketOutcome>();
  for (const m of t.layout.matches) {
    const o = run.outcomeOf(m.position);
    outcomes.set(key(m.position), {
      participantA: o.a,
      participantB: o.b,
      winner: o.winner,
      projected: o.projected,
    });
  }
  return { matches: run.sorted(), outcomes };
}

function projectFrom(t: RunningTournament, matches: readonly MatchState[]) {
  const { layout } = t;
  const states = new Map(matches.map((m) => [key(m.position), m]));
  const layoutMatches = new Map<string, TournamentMatch>(layout.matches.map((m) => [key(m.position), m]));
  const dqOrder = new Map(t.dqFromTournament.map((seed, i) => [seed, i]));
  const pick = (a: number, b: number) => {
    const dqA = dqOrder.get(a);
    const dqB = dqOrder.get(b);
    if (dqA !== undefined || dqB !== undefined) {
      return dqB === undefined || (dqA !== undefined && dqA < dqB) ? b : a;
    }
    return Math.min(a, b);
  };

  const outcomes = new Map<string, Outcome>();
  const projected: ProjectedMatch[] = [];

  /** The Seed a source gives, and whether it's projected. */
  const resolve = (source: MatchSource): { seed: number; projected: boolean } => {
    if (source.kind === "seed") return { seed: source.seed, projected: false };
    const from = outcomeOf(source.of);
    const seed = source.kind === "winner" ? from.winner : from.winner === from.a ? from.b : from.a;
    return { seed, projected: from.projected };
  };

  const outcomeOf = (position: MatchPosition): Outcome => {
    const k = key(position);
    const known = outcomes.get(k);
    if (known) return known;
    const m = layoutMatches.get(k);
    if (!m) throw new Error(`${k} isn't in the Bracket layout`);
    const state = states.get(k);
    let outcome: Outcome;
    if (state?.result && state.participantA !== null && state.participantB !== null) {
      outcome = {
        a: state.participantA,
        b: state.participantB,
        winner: state.result.winner,
        projected: false,
      };
    } else {
      const a = resolve(m.participantA);
      const b = resolve(m.participantB);
      outcome = { a: a.seed, b: b.seed, winner: pick(a.seed, b.seed), projected: true };
      projected.push({
        position: m.position,
        participantA: a.seed,
        participantB: b.seed,
        projectedA: a.projected,
        projectedB: b.projected,
        winner: outcome.winner,
      });
    }
    outcomes.set(k, outcome);
    return outcome;
  };

  for (const m of layout.matches) outcomeOf(m.position);

  // Layout order, then the Reset: the recursion can reach a Match before its turn.
  const order = new Map(layout.matches.map((m, i) => [key(m.position), i]));
  const rank = (p: MatchPosition) => order.get(key(p)) ?? layout.matches.length;
  const sorted = () => [...projected].sort((x, y) => rank(x.position) - rank(y.position));

  const projection = (): Projection => {
    const { bracket, grandFinalsReset } = layout;
    let final: Outcome;
    if (bracket.format === "singleElimination") {
      final = outcomeOf({ side: "winners", round: bracket.rounds, position: 1 });
    } else {
      final = outcomeOf({ side: "grandFinals", round: 1, position: 1 });
      const reset = grandFinalsReset!;
      const resetState = states.get(key(reset.position));
      if (resetState?.result) {
        final = { a: final.b, b: final.a, winner: resetState.result.winner, projected: false };
      } else if (resetState && resetState.participantA !== null && resetState.participantB !== null) {
        // Created, so Grand Finals is decided and both Participants are known.
        const winner = pick(resetState.participantA, resetState.participantB);
        projected.push({
          position: reset.position,
          participantA: resetState.participantA,
          participantB: resetState.participantB,
          projectedA: false,
          projectedB: false,
          winner,
        });
        final = { a: resetState.participantA, b: resetState.participantB, winner, projected: true };
      } else if (final.projected && t.reset && final.winner === final.b) {
        // The Grand Finals loser came from the Winners Bracket and is Participant A of the Reset.
        const winner = pick(final.a, final.b);
        projected.push({
          position: reset.position,
          participantA: final.a,
          participantB: final.b,
          projectedA: true,
          projectedB: true,
          winner,
        });
        final = { a: final.a, b: final.b, winner, projected: true };
      }
    }

    return { matches: sorted(), winner: final.winner, winnerProjected: final.projected };
  };

  return { projection, sorted, outcomeOf };
}
