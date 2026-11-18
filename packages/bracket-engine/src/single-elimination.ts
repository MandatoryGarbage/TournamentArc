import type { LayoutMatch, MatchPosition, MatchSource, SingleEliminationLayout } from "./layout";
import { bracketSize, standardSeedOrder } from "./seeding";

/**
 * Lays out a Single Elimination Bracket for Seeds 1..`participantCount`.
 *
 * Seeds here are ranks: 1 is the top Seed and they run without gaps. Callers
 * holding stored Seeds with gaps rank them first.
 *
 * Seeds are placed by `standardSeedOrder`; Seeds above `participantCount` become
 * Byes, so Byes always face the top Seeds. A pairing against a Bye is not a
 * Match: that Participant goes straight into their next Match.
 */
export function singleEliminationLayout(participantCount: number): SingleEliminationLayout {
  const size = bracketSize(participantCount);
  const rounds = Math.log2(size);
  const slots = standardSeedOrder(size).map((seed) => (seed <= participantCount ? seed : null));

  // What fills each pairing of the current Round (`null` is a Bye): a Seed already known, or the
  // winner of a Match. Starts as the Bracket slots themselves.
  let sources: (MatchSource | null)[] = slots.map((seed) => (seed === null ? null : { kind: "seed", seed }));
  const matches: LayoutMatch[] = [];

  for (let round = 1; round <= rounds; round++) {
    const next: (MatchSource | null)[] = [];
    for (let i = 0; i < sources.length; i += 2) {
      const a = sources[i] ?? null;
      const b = sources[i + 1] ?? null;
      if (a === null || b === null) {
        // A Bye: the other Participant moves straight on. Byes only face the top
        // Seeds, so a pairing can never be empty on both sides.
        const present = a ?? b;
        if (present === null) throw new Error(`Round ${round} pairing ${i / 2 + 1} has two Byes`);
        next.push(present);
        continue;
      }
      const position: MatchPosition = { side: "winners", round, position: i / 2 + 1 };
      const nextPosition = Math.floor(i / 4) + 1;
      matches.push({
        position,
        participantA: a,
        participantB: b,
        winnerTo:
          round === rounds
            ? null
            : {
                match: { side: "winners", round: round + 1, position: nextPosition },
                participant: (i / 2) % 2 === 0 ? "A" : "B",
              },
      });
      next.push({ kind: "winner", of: position });
    }
    sources = next;
  }

  return { format: "singleElimination", participantCount, size, rounds, slots, matches };
}
