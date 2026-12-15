import type { SetupPage } from "@/server/setup-page";
import type { SetupSectionProps } from "./section-props";
import { SetupSection } from "./setup-section";
import { saveStagesAction } from "./stages-actions";
import { RoundRobinStagesEditor } from "./stages/round-robin-editor";
import { StagesEditor } from "./stages/stages-editor";

/** Stages (spec §5.5): each Stage's name, Cut, Pools and First To, with the engine's checks inline. */
export function StagesSection({ setup }: SetupSectionProps) {
  return (
    <SetupSection
      id="stages"
      title="Stages"
      description={
        setup.stages[0]?.format === "ROUND_ROBIN"
          ? "The Pools, First To and Tie-breakers."
          : "The Stages, their Cuts, Pools and First To."
      }
    >
      {setup.stages[0]?.format === "ROUND_ROBIN" ? (
        <div className="flex flex-col gap-8">
          <RoundRobinStagesEditor setup={setup} action={saveStagesAction} />
          {setup.bracketFormat !== null && setup.stages[0].cut !== null && (
            // Pools before a Bracket: the Stages after them are checked against the Cut (spec §3.3).
            <StagesEditor
              setup={setup}
              action={saveStagesAction}
              afterPools={{ roundRobin: savedRoundRobin(setup), cut: setup.stages[0].cut }}
            />
          )}
        </div>
      ) : (
        <StagesEditor setup={setup} action={saveStagesAction} />
      )}
    </SetupSection>
  );
}

/** The round robin Stage as saved, as Define Stages takes it: it stays Stage 1 when only the Bracket's Stages change. */
function savedRoundRobin(setup: SetupPage) {
  const stage = setup.stages[0]!;
  return {
    name: stage.name,
    cut: stage.cut,
    poolCount: stage.poolCount,
    defaultFirstTo: stage.defaultFirstTo,
    firstToOverrides: [],
    qualifiersPerPool: stage.qualifiersPerPool,
    tieBreakers: stage.tieBreakers,
  };
}
