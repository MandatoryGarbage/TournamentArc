import type { SetupSectionProps } from "./section-props";
import { SetupSection } from "./setup-section";
import { saveStagesAction } from "./stages-actions";
import { StagesEditor } from "./stages/stages-editor";

/**
 * Stages (stage-sequences spec §4.1): any sequence of Stages, each with its Format, Cut, Pools and First To,
 * with the engine's checks inline.
 */
export function StagesSection({ setup }: SetupSectionProps) {
  return (
    <SetupSection
      id="stages"
      title="Stages"
      description="The Stages in play order, each with its Format. Add a Stage to add a Bracket or round robin Pools."
    >
      <StagesEditor setup={setup} action={saveStagesAction} />
    </SetupSection>
  );
}
