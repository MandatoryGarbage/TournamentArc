import { requireStaffArea } from "@/server/staff-area";
import { SectionPlaceholder } from "../section-placeholder";

// `/t/{tournament}/manage/participants` (ui-core spec §4). Filled in by its own ticket.

export default async function ManageParticipantsPage({
  params,
}: PageProps<"/t/[tournament]/manage/participants">) {
  await requireStaffArea((await params).tournament);
  return <SectionPlaceholder title="Participants" />;
}
