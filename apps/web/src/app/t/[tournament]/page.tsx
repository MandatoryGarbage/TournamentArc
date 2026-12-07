import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TournamentEventBranding } from "@/components/tournament-event-branding";
import { LiveTournament } from "@/components/live/live-tournament";
import { livePageData } from "@/lib/live/page-data";
import { getCurrentUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { NotFoundError } from "@/server/errors";
import { ogMetadataFor } from "@/lib/metadata/og";
import { tournamentPageForVisitor, type TournamentPage } from "@/server/tournament-page";
import { tournamentSlugsOf, type TournamentRouteParams } from "./route-params";
import { TournamentView } from "./tournament-view";

export async function generateMetadata({
  params,
}: {
  params: Promise<TournamentRouteParams>;
}): Promise<Metadata> {
  const { event, tournament } = await params;
  return ogMetadataFor({ event, tournament });
}

// The Tournament page (ui-core spec §7.1), signed in or not. An Unpublished Tournament is a 404 for
// everyone who isn't its staff (§3): the read only looks at the session when the signed-out read
// finds nothing, so a Published Tournament's page never depends on who's signed in.

export default async function TournamentPageRoute({ params }: { params: Promise<TournamentRouteParams> }) {
  const { slug, eventSlug } = await tournamentSlugsOf(params);
  let page: TournamentPage;
  try {
    page = await tournamentPageForVisitor(getDb(), async () => (await getCurrentUser())?.id ?? null, {
      slug,
      eventSlug,
    });
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
  return (
    <TournamentEventBranding tournamentId={page.tournamentId}>
      <LiveTournament page={livePageData(page)}>
        <TournamentView page={page} />
      </LiveTournament>
    </TournamentEventBranding>
  );
}
