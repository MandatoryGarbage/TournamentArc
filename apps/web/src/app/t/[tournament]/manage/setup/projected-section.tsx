import { roundNamingThreshold } from "@tournamentarc/shared";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { previewBracket } from "@/server/preview";
import { ProjectedBracketView } from "./projected-bracket";
import type { SetupSectionProps } from "./section-props";
import { SetupSection } from "./setup-section";

/** The Projected Bracket section (spec §5.8): `previewBracket` for the saved Participants, Seeds and Stages. */
export async function ProjectedSection({ setup }: SetupSectionProps) {
  const preview = await previewBracket(getDb(), (await requireUser()).id, {
    tournamentId: setup.tournamentId,
  });
  return (
    <SetupSection
      id="projected"
      title="Projected Bracket"
      description="The Bracket as it would be laid out now. It may change."
      // Grows rightwards, beside the sidebar, as far as a big Bracket needs (issue #260).
      className="lg:w-max lg:max-w-[calc(100vw_-_max(0px,50vw_-_32rem)_-_16.5rem)] lg:min-w-full"
    >
      <ProjectedBracketView
        preview={preview}
        reset={setup.grandFinalsReset}
        nameRoundsFrom={roundNamingThreshold(setup.nameRoundsFrom)}
        roundNames={setup.roundNames}
      />
    </SetupSection>
  );
}
