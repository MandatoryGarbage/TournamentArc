import { SetupSection } from "./setup-section";
import type { SetupSectionProps } from "./section-props";

// Placeholder until its own ticket fills it in. Edit only this file (plus its own actions file).

export function ParticipantsSection(_props: SetupSectionProps) {
  return (
    <SetupSection
      id="participants"
      title="Participants"
      description="Players who are entering, with their Entry Names."
    >
      <p className="text-sm text-muted-foreground">Nothing here yet.</p>
    </SetupSection>
  );
}
