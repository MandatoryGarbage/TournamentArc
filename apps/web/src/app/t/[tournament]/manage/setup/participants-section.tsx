import { SetupSection } from "./setup-section";
import type { SetupSectionProps } from "./section-props";
import {
  addParticipantAction,
  editParticipantAction,
  removeParticipantAction,
  searchPlayersAction,
} from "./participants-actions";
import { ParticipantsPanel } from "./participants/participants-panel";

const actions = {
  search: searchPlayersAction,
  add: addParticipantAction,
  edit: editParticipantAction,
  remove: removeParticipantAction,
};

/** Participants (spec §5.4). The behaviour is in ParticipantsPanel, which takes its actions as props. */
export function ParticipantsSection({ setup }: SetupSectionProps) {
  return (
    <SetupSection
      id="participants"
      title="Participants"
      description="Players who are entering, with their Entry Names. Add them one at a time."
    >
      <ParticipantsPanel setup={setup} actions={actions} />
    </SetupSection>
  );
}
