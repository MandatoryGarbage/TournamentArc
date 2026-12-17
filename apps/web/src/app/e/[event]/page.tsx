import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EventBranding } from "@/components/event-branding";
import { LiveEvent } from "@/components/live/live-event";
import { buildEventMetadata } from "@/lib/metadata/event-og";
import { getCurrentUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { NotFoundError } from "@/server/errors";
import { eventPage, eventPageForVisitor, eventStaffView, type EventPage } from "@/server/event-page";
import { takeDownEventAction } from "@/app/take-down-actions";
import { TakeDown } from "@/components/take-down";
import { isSiteAdmin } from "@/server/titles";
import { EventView } from "./event-view";

export async function generateMetadata({ params }: PageProps<"/e/[event]">): Promise<Metadata> {
  const { event } = await params;
  try {
    // Anonymous, so an Unpublished or unknown Event gives no tags at all: the page itself 404s.
    return buildEventMetadata(await eventPage(getDb(), null, { slug: event }));
  } catch (error) {
    if (error instanceof NotFoundError) return {};
    throw error;
  }
}

// The Event page (events spec §4, §6.2), signed in or not. An Unpublished Event is a 404 for everyone
// who isn't staff of it or of one of its Tournaments: the read only looks at the session when the
// signed-out read finds nothing, so a Published Event's page never depends on who's signed in.

export default async function EventPageRoute({ params }: PageProps<"/e/[event]">) {
  const { event: slug } = await params;
  let page: EventPage;
  try {
    page = await eventPageForVisitor(getDb(), async () => (await getCurrentUser())?.id ?? null, { slug });
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
  const user = await getCurrentUser();
  // A Published page is read without the session, so its `viewerRole` is empty: ask for the link.
  const staff =
    user === null
      ? { role: null, unpublishedTournamentCount: 0 }
      : await eventStaffView(getDb(), page.eventId, user.id);
  const canTakeDown = user !== null && (await isSiteAdmin(getDb(), user.id));
  return (
    <EventBranding branding={page}>
      <LiveEvent tournamentIds={page.tournaments.map((t) => t.tournamentId)}>
        <EventView
          page={{
            ...page,
            viewerRole: staff.role,
            unpublishedTournamentCount: staff.unpublishedTournamentCount,
          }}
        />
        {canTakeDown && (
          <TakeDown
            kind="Event"
            name={page.name}
            input={{ eventId: page.eventId }}
            action={takeDownEventAction}
          />
        )}
      </LiveEvent>
    </EventBranding>
  );
}
