import type { Metadata } from "next";
import { ogMetadataFor } from "@/lib/metadata/og";
import { TournamentEventBranding } from "@/components/tournament-event-branding";
import { LiveTournament } from "@/components/live/live-tournament";
import { livePageData } from "@/lib/live/page-data";
import type { TournamentRouteParams } from "../route-params";
import { loadStagePage } from "./route-data";
import { StageView } from "./stage-view";

type Params = TournamentRouteParams & { stage: string };

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { event, tournament, stage } = await params;
  return ogMetadataFor({ event, tournament, stage });
}

// The Stage page (ui-core spec §4, §7.2). The static `manage` segment wins over `[stage]`, and
// `manage` is a reserved Stage slug.

export default async function StagePageRoute({ params }: { params: Promise<Params> }) {
  const { event, tournament, stage } = await params;
  const view = await loadStagePage({ event, tournament, stage });
  return (
    <TournamentEventBranding tournamentId={view.page.tournamentId}>
      <LiveTournament page={livePageData(view.page)}>
        <StageView view={view} />
      </LiveTournament>
    </TournamentEventBranding>
  );
}
