import { LiveIndicator } from "@/components/live/live-indicator";
import { LiveTournament } from "@/components/live/live-tournament";
import { getDb } from "@/server/db";
import { participantsList } from "@/server/participant-panel";
import { requireStaffArea } from "@/server/staff-area";
import { ParticipantsList } from "./participants-list";

// `/t/{tournament}/manage/participants` (ui-core spec §4, §6.6). Participants are edited in setup;
// here they're listed, and the Participant panel DQs them from the Tournament and undoes it. Live (§8):
// a DQ or a Stage starting refreshes the list.

export default async function ManageParticipantsPage({
  params,
}: PageProps<"/t/[tournament]/manage/participants">) {
  const { tournamentId, slug, status, user } = await requireStaffArea((await params).tournament);
  const rows = await participantsList(getDb(), user.id, { tournamentId });
  return (
    <LiveTournament page={{ tournamentId, status, matches: [] }}>
      <div className="space-y-4">
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          Participants
          <LiveIndicator />
        </h1>
        <ParticipantsList rows={rows} tournamentId={tournamentId} slug={slug} />
      </div>
    </LiveTournament>
  );
}
