import { requireStaffArea } from "@/server/staff-area";
import { SectionPlaceholder } from "../section-placeholder";

// `/t/{tournament}/manage/queue` (ui-core spec §4). Filled in by its own ticket.

export default async function ManageQueuePage({ params }: PageProps<"/t/[tournament]/manage/queue">) {
  await requireStaffArea((await params).tournament);
  return <SectionPlaceholder title="Match queue" />;
}
