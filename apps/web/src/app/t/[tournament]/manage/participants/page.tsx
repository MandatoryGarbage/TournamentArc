import { LiveIndicator } from "@/components/live/live-indicator";
import { LiveTournament } from "@/components/live/live-tournament";
import { getDb } from "@/server/db";
import { participantsScreen } from "@/server/participant-panel";
import { requireStaffArea } from "@/server/staff-area";
import { tournamentSlugsOf, type TournamentRouteParams } from "../../route-params";
import {
  checkInParticipantAction,
  closeCheckInAction,
  openCheckInAction,
  removeNotCheckedInAction,
  undoCheckInAction,
} from "./check-in-actions";
import { ParticipantsList } from "./participants-list";

// `/t/{tournament}/manage/participants` (ui-core spec §4, §6.6). Participants are edited in setup;
// here they're listed, and the Participant panel DQs them from the Tournament and undoes it. With
// check-in on (registration spec §6), Organizers check people in here. Live (§8): a DQ, a Stage starting,
// and anyone being added, removed or checked in refreshes the list, in Draft too.

const actions = {
  open: openCheckInAction,
  close: closeCheckInAction,
  checkIn: checkInParticipantAction,
  undo: undoCheckInAction,
  removeNotCheckedIn: removeNotCheckedInAction,
};

export default async function ManageParticipantsPage({ params }: { params: Promise<TournamentRouteParams> }) {
  const route = await tournamentSlugsOf(params);
  const { tournamentId, slug, status, role, user } = await requireStaffArea(route.slug, route.eventSlug);
  const { rows, checkIn } = await participantsScreen(getDb(), user.id, { tournamentId });
  return (
    <LiveTournament page={{ tournamentId, status, matches: [] }} liveInDraft>
      <div className="space-y-4">
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          Participants
          <LiveIndicator />
        </h1>
        <ParticipantsList
          rows={rows}
          tournamentId={tournamentId}
          slug={slug}
          checkIn={checkIn}
          admin={role === "ADMIN"}
          draft={status === "DRAFT"}
          actions={actions}
        />
      </div>
    </LiveTournament>
  );
}
