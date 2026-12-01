import { getDb } from "@/server/db";
import { participantsList } from "@/server/participant-panel";
import { requireStaffArea } from "@/server/staff-area";
import { ParticipantsList } from "./participants-list";

// `/t/{tournament}/manage/participants` (ui-core spec §4, §6.6). Participants are edited in setup;
// here they're listed, and the Participant panel DQs them from the Tournament and undoes it.

export default async function ManageParticipantsPage({
  params,
}: PageProps<"/t/[tournament]/manage/participants">) {
  const { tournamentId, slug, user } = await requireStaffArea((await params).tournament);
  const rows = await participantsList(getDb(), user.id, { tournamentId });
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Participants</h1>
      <ParticipantsList rows={rows} tournamentId={tournamentId} slug={slug} />
    </div>
  );
}
