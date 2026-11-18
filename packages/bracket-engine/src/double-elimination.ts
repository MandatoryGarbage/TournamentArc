import type {
  DoubleEliminationLayout,
  LayoutMatch,
  MatchDestination,
  MatchPosition,
  MatchSource,
} from "./layout";
import { singleEliminationLayout } from "./single-elimination";

const key = (p: MatchPosition) => `${p.side}:${p.round}:${p.position}`;

/**
 * Lays out a Double Elimination Bracket for Seeds 1..`participantCount`.
 *
 * The Winners Bracket is the Single Elimination layout. Its losers drop into the
 * Losers Bracket (see `MatchPosition` for how its Rounds are numbered), and the
 * winners of both meet in Grand Finals.
 *
 * `poolsPerRound[r - 1]` is the number of Pools in force at Winners Bracket Round r.
 * It defaults to 1 at every Round. Each count is a power of two, they never
 * increase, and every Pool must hold at least one Losers Bracket position for that
 * Round's drops. Every drop lands inside its own Pool's block of Bracket slots, so
 * Pools can be run on their own (ADR-0002).
 *
 * A Bye in the Winners Bracket leaves an empty Losers Bracket slot. Neither is a
 * Match: whoever would face the empty slot moves straight on.
 */
export function doubleEliminationLayout(
  participantCount: number,
  poolsPerRound?: readonly number[],
): DoubleEliminationLayout {
  const winners = singleEliminationLayout(participantCount);
  const { size, rounds, slots } = winners;
  const pools = poolsPerRound ? [...poolsPerRound] : Array.from({ length: rounds }, () => 1);
  checkPools(pools, size, rounds);

  const matches: LayoutMatch[] = winners.matches.map((m) => ({ ...m }));
  const index = new Map(matches.map((m) => [key(m.position), m]));

  // Records that `source` fills `destination`, on the Match the source comes from.
  const feed = (source: MatchSource, destination: MatchDestination) => {
    if (source.kind === "seed") return;
    const from = index.get(key(source.of));
    if (!from) throw new Error(`No Match at ${key(source.of)}`);
    if (source.kind === "winner") from.winnerTo = destination;
    else from.loserTo = destination;
  };

  const addMatch = (position: MatchPosition, a: MatchSource, b: MatchSource): LayoutMatch => {
    const match: LayoutMatch = { position, participantA: a, participantB: b, winnerTo: null };
    feed(a, { match: position, participant: "A" });
    feed(b, { match: position, participant: "B" });
    matches.push(match);
    index.set(key(position), match);
    return match;
  };

  // Plays one Losers Bracket Round. Each pair fills a position; `null` is an empty slot.
  // A position with one Participant is not a Match: they move straight on.
  const playLosersRound = (round: number, pairs: [MatchSource | null, MatchSource | null][]) =>
    pairs.map(([a, b], i): MatchSource | null => {
      if (a === null || b === null) return a ?? b;
      const position: MatchPosition = { side: "losers", round, position: i + 1 };
      addMatch(position, a, b);
      return { kind: "winner", of: position };
    });

  // The loser of each Winners Bracket Round's pairings, in position order. `null` where a Bye
  // meant no Match was played.
  const losersOf = (round: number): (MatchSource | null)[] =>
    Array.from({ length: size / 2 ** round }, (_, i) => {
      const of: MatchPosition = { side: "winners", round, position: i + 1 };
      return index.has(key(of)) ? { kind: "loser", of } : null;
    });

  let survivors: (MatchSource | null)[] = losersOf(1);
  for (let k = 1; k < rounds; k++) {
    // Round 2k − 1: the Participants already in the Losers Bracket pair up.
    survivors = playLosersRound(
      2 * k - 1,
      Array.from({ length: survivors.length / 2 }, (_, i) => [survivors[2 * i]!, survivors[2 * i + 1]!]),
    );
    // Round 2k: the losers of Winners Bracket Round k + 1 drop in, one per position.
    const drops = dropOrder(losersOf(k + 1), pools[k]!, k);
    survivors = playLosersRound(
      2 * k,
      drops.map((drop, i) => [drop, survivors[i]!]),
    );
  }

  const winnersFinal: MatchPosition = { side: "winners", round: rounds, position: 1 };
  const losersWinner = survivors[0];
  if (!losersWinner) throw new Error("The Losers Bracket has no winner");
  const grandFinals = addMatch(
    { side: "grandFinals", round: 1, position: 1 },
    { kind: "winner", of: winnersFinal },
    losersWinner,
  );

  const grandFinalsReset: LayoutMatch = {
    position: { side: "grandFinals", round: 2, position: 1 },
    participantA: { kind: "loser", of: grandFinals.position },
    participantB: { kind: "winner", of: grandFinals.position },
    winnerTo: null,
  };

  return {
    format: "doubleElimination",
    participantCount,
    size,
    rounds,
    losersRounds: 2 * (rounds - 1),
    poolsPerRound: pools,
    slots,
    matches,
    grandFinalsReset,
  };
}

/**
 * Puts the losers of one Winners Bracket Round into Losers Bracket Round `2k` order:
 * entry `p - 1` of the result drops into position p.
 *
 * Drops are moved around only inside each Pool's block of positions, so they never
 * leave their Pool. Inside a block they alternate between reversed (k odd) and
 * swapped halves (k even), so Participants who met in the Winners Bracket are kept
 * apart in the Losers Bracket for as long as the block allows. A Pool with only one
 * position at this Round leaves no choice: its drop goes straight down, and can face
 * someone it already met in the Winners Bracket.
 */
function dropOrder(drops: (MatchSource | null)[], pools: number, k: number): (MatchSource | null)[] {
  const block = drops.length / pools;
  return drops.map((_, p) => {
    const offset = p % block;
    const from = k % 2 === 1 ? block - 1 - offset : (offset + Math.floor(block / 2)) % block;
    return drops[p - offset + from]!;
  });
}

function checkPools(pools: number[], size: number, rounds: number): void {
  if (pools.length !== rounds) {
    throw new RangeError(
      `Expected a Pool count for each of ${rounds} Winners Bracket Rounds, got ${pools.length}`,
    );
  }
  pools.forEach((count, i) => {
    const round = i + 1;
    // Winners Bracket Round 1 drops pair up in Losers Bracket Round 1, which has half as many
    // positions. Every later Round drops into a Losers Bracket Round with one position per Match.
    const max = round === 1 ? Math.max(1, size / 4) : size / 2 ** round;
    if (!Number.isInteger(count) || count < 1 || (count & (count - 1)) !== 0) {
      throw new RangeError(`Pool count at Round ${round} must be a power of two, got ${count}`);
    }
    if (count > max) {
      throw new RangeError(`Round ${round} has room for at most ${max} Pools, got ${count}`);
    }
    if (i > 0 && count > pools[i - 1]!) {
      throw new RangeError(`Pool counts can't increase: Round ${round} has ${count} after ${pools[i - 1]}`);
    }
  });
}
