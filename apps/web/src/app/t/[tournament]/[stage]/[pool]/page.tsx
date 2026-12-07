import type { Metadata } from "next";
import { ogMetadataFor } from "@/lib/metadata/og";
import { TournamentEventBranding } from "@/components/tournament-event-branding";
import { LiveTournament } from "@/components/live/live-tournament";
import { livePageData } from "@/lib/live/page-data";
import type { TournamentRouteParams } from "../../route-params";
import { loadStagePage } from "../route-data";
import { PoolView } from "../stage-view";

type Params = TournamentRouteParams & { stage: string; pool: string };

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { event, tournament, stage, pool } = await params;
  return ogMetadataFor({ event, tournament, stage, pool });
}

// The Pool page (ui-core spec §4, §7.2): the Pool by its label, or else its number.

export default async function PoolPageRoute({ params }: { params: Promise<Params> }) {
  const { event, tournament, stage, pool } = await params;
  const view = await loadStagePage({ event, tournament, stage, pool });
  return (
    <TournamentEventBranding tournamentId={view.page.tournamentId}>
      <LiveTournament page={livePageData(view.page)}>
        <PoolView view={view} />
      </LiveTournament>
    </TournamentEventBranding>
  );
}
