/**
 * Placements over any sequence of Stages (spec stage-sequences §6), worked from the last Stage back:
 * everyone who reaches a later Stage places above everyone who left an earlier one, and within a Stage
 * its Format's own rule applies. So a Placement is always 1 + the number of Participants who finished
 * above, counting everyone who reached a later Stage as above. Pure and framework-free.
 */
import { tournamentPlacements, type ParticipantPlacement } from "./placements";
import { projectBracket } from "./projection";
import type { MatchState } from "./progression";
import { roundRobinOutPlacements } from "./round-robin-bracket";
import { roundRobinPlacements, type RoundRobinMatchState } from "./round-robin-play";
import { bracketQualifierSlots, resolveSequence, type SequenceRun } from "./sequence-run";
import { stageCut } from "./stage-sequence";

/**
 * Every Placement known so far, with Seeds as stored Tournament Seeds, listed by Placement, then
 * Seed, with Participants who get no Placement last. It works on a Tournament that isn't finished:
 *
 * - **The last Stage** gives the top Placements by its Format: a round robin Pool's Finish (nobody
 *   is listed until the Pool is complete), or the elimination Placements of a Bracket as far as they
 *   are known.
 * - **Every earlier Stage** places the Participants who didn't qualify from it below everyone who did
 *   (the Cut, vacancies included): by shared Finish across Pools for round robin, listed once every
 *   Pool is complete (round robin decisions 16 and 17); by the Round they were knocked out in for a
 *   Bracket, shared as in core §4.6, as soon as they are out.
 * - A Participant DQ'd from the Tournament who never played a Match gets no Placement. One who
 *   would have qualified from a Bracket but is DQ'd (spec §2.2) didn't reach the next Stage: they
 *   tie at 1 + the Cut, just below the full Cut (as round robin decision 19), above everyone knocked
 *   out of that Bracket, who start at 1 + the Cut + the number of such Participants.
 */
export function sequencePlacements(run: SequenceRun): ParticipantPlacement[] {
  const resolved = resolveSequence(run);
  const placements: ParticipantPlacement[] = [];
  resolved.forEach((segment, i) => {
    if (segment.status !== "known") return;
    const last = i === resolved.length - 1;
    const layout = segment.layout;
    const own: ParticipantPlacement[] = [];
    if (layout.kind === "roundRobin") {
      const stage = segment.roundRobin!;
      const matches = segment.matches as readonly RoundRobinMatchState[];
      own.push(
        ...(last
          ? roundRobinPlacements(stage, matches)
          : roundRobinOutPlacements(
              stage,
              matches,
              layout.definition.qualifiersPerPool!,
              stageCut(layout.definition)!,
            )),
      );
    } else {
      const running = segment.running!;
      const matches = segment.matches as readonly MatchState[];
      // A vacant Entry Seed plays as a DQ'd Participant, who is nobody.
      own.push(...tournamentPlacements(running, matches).filter((p) => segment.toSeed.has(p.seed)));
      if (!last && segment.complete) {
        const cut = stageCut(layout.definitions[layout.definitions.length - 1]!)!;
        const { winners, losers } = bracketQualifierSlots(
          running.layout,
          projectBracket(running, matches).outcomes,
          new Set(running.dqFromTournament),
        );
        const vacated = [...winners, ...losers].flatMap((s) => (typeof s === "number" ? [] : [s.vacant]));
        const played = new Set<number>();
        for (const m of matches) {
          if (m.result?.outcome === "played") played.add(m.participantA!).add(m.participantB!);
        }
        const real = vacated.filter((seed) => segment.toSeed.has(seed));
        // They take 1 + Cut, and everyone knocked out starts below them (the Cut doesn't shrink).
        for (const p of own) if (p.placement !== null) p.placement += real.length;
        for (const seed of real) {
          own.push({ seed, placement: played.has(seed) ? 1 + cut : null, byDq: true });
        }
      }
    }
    placements.push(...own.map((p) => ({ ...p, seed: segment.toSeed.get(p.seed)! })));
  });
  const rank = (p: ParticipantPlacement) => p.placement ?? Number.MAX_SAFE_INTEGER;
  return placements.sort((a, b) => rank(a) - rank(b) || a.seed - b.seed);
}
