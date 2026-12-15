import { bracketFormatOf, hasRoundRobin } from "@tournamentarc/shared";
import type { SetupPage } from "@/server/setup-page";

// The Stages a new Tournament of each Format starts with (round-robin spec §3.1), as the setup screens
// compare them. The server builds them (`defaultStages` in server/stages.ts): keep the two in step.

const DEFAULT_TIE_BREAKERS = ["HEAD_TO_HEAD", "GAME_DIFFERENCE", "GAMES_WON"];

/**
 * Whether the Stages have been changed from the ones the Tournament's Format starts with, so changing
 * the Format (which replaces them) asks first. A Title's First To counts: it's where Stages start.
 */
export function stagesEdited(setup: Pick<SetupPage, "preset" | "stages" | "title">): boolean {
  // A custom sequence is no preset's Stages (stage-sequences spec §4.2).
  if (setup.preset === null) return true;
  const bracket = bracketFormatOf(setup.preset);
  const roundRobin = hasRoundRobin(setup.preset);
  const expectedCount = roundRobin && bracket ? 2 : 1;
  if (setup.stages.length !== expectedCount) return true;
  return setup.stages.some((s, i) => {
    const isPools = roundRobin && i === 0;
    const common =
      s.name !== (isPools ? "Pools" : "Bracket") ||
      s.poolCount !== 1 ||
      s.defaultFirstTo !== setup.title.defaultFirstTo ||
      s.firstToOverrides.length > 0;
    if (common) return true;
    if (!isPools) return s.cut !== null;
    return (
      s.tieBreakers.join() !== DEFAULT_TIE_BREAKERS.join() ||
      (bracket ? s.qualifiersPerPool !== 2 || s.cut !== 2 : s.qualifiersPerPool !== null || s.cut !== null)
    );
  });
}
