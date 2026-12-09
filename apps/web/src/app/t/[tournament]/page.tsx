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
import { takeDownTournamentAction } from "@/app/take-down-actions";
import { TakeDown } from "@/components/take-down";
import { effectiveRoleOf } from "@/server/effective-role";
import { isSiteAdmin } from "@/server/titles";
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
  const user = await getCurrentUser();
  // A Published page is read without the session, so its `viewerRole` is empty: ask for the staff bar.
  const viewerRole =
    user === null ? null : ((await effectiveRoleOf(getDb(), page.tournamentId, user.id)) ?? null);
  const canTakeDown = user !== null && (await isSiteAdmin(getDb(), user.id));
  return (
    <TournamentEventBranding tournamentId={page.tournamentId}>
      {/* Live in Draft too: Players registering and dropping show up in the Participants list. */}
      <LiveTournament page={livePageData(page)} liveInDraft>
        <TournamentView page={{ ...page, viewerRole }} />
        {canTakeDown && (
          <TakeDown
            kind="Tournament"
            name={page.name}
            input={{ tournamentId: page.tournamentId }}
            action={takeDownTournamentAction}
          />
        )}
      </LiveTournament>
    </TournamentEventBranding>
  );
}
