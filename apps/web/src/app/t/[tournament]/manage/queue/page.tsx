import { getDb } from "@/server/db";
import { matchQueue } from "@/server/match-queue";
import { requireStaffArea } from "@/server/staff-area";
import { LiveTournament } from "@/components/live/live-tournament";
import { QueueWithPanel } from "./queue-with-panel";

// `/t/{tournament}/manage/queue` (ui-core spec §6.1). Each request reads the queue fresh, and the
// Server Actions beside it revalidate this page so a save shows up in place. It's live (§8): events
// refresh it, and MatchQueue keeps expanded rows and marks Matches that appear as "new".

export default async function ManageQueuePage({ params }: PageProps<"/t/[tournament]/manage/queue">) {
  const { tournamentId, slug, status, user } = await requireStaffArea((await params).tournament);
  const rows = await matchQueue(getDb(), user.id, { tournamentId });
  return (
    <LiveTournament
      page={{ tournamentId, status, matches: rows.map(({ matchId, version }) => ({ matchId, version })) }}
    >
      <QueueWithPanel rows={rows} tournamentId={tournamentId} slug={slug} renderedAt={new Date().getTime()} />
    </LiveTournament>
  );
}
