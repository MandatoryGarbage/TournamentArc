import { requireStaffArea } from "@/server/staff-area";
import { SectionPlaceholder } from "../section-placeholder";

// `/t/{tournament}/manage/bracket` (ui-core spec §4). Filled in by its own ticket.

export default async function ManageBracketPage({ params }: PageProps<"/t/[tournament]/manage/bracket">) {
  await requireStaffArea((await params).tournament);
  return <SectionPlaceholder title="Bracket" />;
}
