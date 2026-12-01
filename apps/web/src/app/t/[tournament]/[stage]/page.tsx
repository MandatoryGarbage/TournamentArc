import { LiveTournament } from "@/components/live/live-tournament";
import { livePageData } from "@/lib/live/page-data";
import { loadStagePage } from "./route-data";
import { StageView } from "./stage-view";

// The Stage page (ui-core spec §4, §7.2). The static `manage` segment wins over `[stage]`, and
// `manage` is a reserved Stage slug.

export default async function StagePageRoute({ params }: PageProps<"/t/[tournament]/[stage]">) {
  const { tournament, stage } = await params;
  const view = await loadStagePage({ tournament, stage });
  return (
    <LiveTournament page={livePageData(view.page)}>
      <StageView view={view} />
    </LiveTournament>
  );
}
