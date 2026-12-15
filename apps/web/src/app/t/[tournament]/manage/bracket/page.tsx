import { LiveTournament } from "@/components/live/live-tournament";
import { livePageData } from "@/lib/live/page-data";
import { getDb } from "@/server/db";
import { nextStage } from "@/server/report-unstarted";
import { requireStaffArea } from "@/server/staff-area";
import { tournamentPage } from "@/server/tournament-page";
import { tournamentSlugsOf, type TournamentRouteParams } from "../../route-params";
import { StaffBracket } from "./staff-bracket";

// `/t/{tournament}/manage/bracket` (ui-core spec §4, §5.8, §6.4). Read fresh on each request and
// revalidated by the Match panel's and Start's Server Actions. Live (§8): events refresh it, so a Stage that
// completes shows the next Stage's Start button without a reload.

export default async function ManageBracketPage({ params }: { params: Promise<TournamentRouteParams> }) {
  const route = await tournamentSlugsOf(params);
  const { slug, eventSlug, role, user } = await requireStaffArea(route.slug, route.eventSlug);
  const page = await tournamentPage(getDb(), user.id, { slug, eventSlug });
  const next = await nextStage(getDb(), user.id, { tournamentId: page.tournamentId });
  return (
    <LiveTournament page={livePageData(page)}>
      <StaffBracket page={page} role={role} next={next} />
    </LiveTournament>
  );
}
