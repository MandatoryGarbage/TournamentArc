import { LiveTournament } from "@/components/live/live-tournament";
import { livePageData } from "@/lib/live/page-data";
import { getDb } from "@/server/db";
import { requireStaffArea } from "@/server/staff-area";
import { tournamentPage } from "@/server/tournament-page";
import { StaffBracket } from "./staff-bracket";

// `/t/{tournament}/manage/bracket` (ui-core spec §4, §5.8, §6.4). Read fresh on each request and
// revalidated by the Match panel's and Start's Server Actions. Live (§8): events refresh it, so a Stage that
// completes shows the next Stage's Start button without a reload.

export default async function ManageBracketPage({ params }: PageProps<"/t/[tournament]/manage/bracket">) {
  const { slug, role, user } = await requireStaffArea((await params).tournament);
  const page = await tournamentPage(getDb(), user.id, { slug });
  return (
    <LiveTournament page={livePageData(page)}>
      <StaffBracket page={page} role={role} />
    </LiveTournament>
  );
}
