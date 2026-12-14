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
        <RoundRobinStagesEditor setup={setup} action={saveStagesAction} />
      ) : (
        <StagesEditor setup={setup} action={saveStagesAction} />
      )}
    </SetupSection>
  );
}
