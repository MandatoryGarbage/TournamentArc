import { LiveTournament } from "@/components/live/live-tournament";
import { livePageData } from "@/lib/live/page-data";
import { loadStagePage } from "../route-data";
import { PoolView } from "../stage-view";

// The Pool page (ui-core spec §4, §7.2): the Pool by its label, or else its number.

export default async function PoolPageRoute({ params }: PageProps<"/t/[tournament]/[stage]/[pool]">) {
  const { tournament, stage, pool } = await params;
  const view = await loadStagePage({ tournament, stage, pool });
  return (
    <LiveTournament page={livePageData(view.page)}>
      <PoolView view={view} />
    </LiveTournament>
  );
}
