import { getDb } from "@/server/db";
import { requireStaffArea } from "@/server/staff-area";
import { tournamentPage } from "@/server/tournament-page";
import { StaffBracket } from "./staff-bracket";

// `/t/{tournament}/manage/bracket` (ui-core spec §4, §5.8, §6.4). Read fresh on each request and
// revalidated by the Match panel's and Start's Server Actions. Not live: that comes with staff live updates.

export default async function ManageBracketPage({ params }: PageProps<"/t/[tournament]/manage/bracket">) {
  const { slug, role, user } = await requireStaffArea((await params).tournament);
  const page = await tournamentPage(getDb(), user.id, { slug });
  return <StaffBracket page={page} role={role} />;
}
