import type { Metadata } from "next";
import { Card, CardContent } from "@/components/ui/card";
import { eventStatusNames } from "@/lib/events/format";
import { Badge } from "@/components/ui/badge";
import { uploadImageAction } from "@/app/image-actions";
import { getDb } from "@/server/db";
import { eventPage } from "@/server/event-page";
import { eventPlayersSection } from "@/server/event-players";
import { requireEventStaffArea } from "@/server/event-staff-area";
import { eventTournamentsSection } from "@/server/event-tournaments-section";
import {
  deleteEventAction,
  saveEventBrandingAction,
  saveEventSettingsAction,
  setEventRegistrationOpenAction,
  setEventPublishedAction,
  setMaxTournamentsPerPlayerAction,
} from "./actions";
import { EventBrandingSection } from "./branding-section";
import { DeleteEvent } from "./delete-event";
import { EventPublishControl } from "./event-publish-control";
import { RegistrationNotice } from "../registration-notice";
import { PlayersSection } from "./players-section";
import { EventRegistrationSection } from "./registration-section";
import { EventReadOnlySettings } from "./readonly-settings";
import { EventSettingsSection } from "./settings-section";
import { EventStaffSection } from "./staff-section";
import { deleteEventTournamentAction } from "./tournaments-actions";
import { TournamentsSection } from "./tournaments-section";

export const metadata: Metadata = { title: "Manage Event" };

// `/e/{event}/manage`: the Event dashboard (events spec §6.3). Event Admins can change everything;
// Event Organizers see it read-only (spec §4): Settings and Staff, with Branding and Tournaments left
// out. Players (Registrations) is read-only for both roles.
// Each section saves on its own, and nothing here is live.

export default async function EventManagePage({ params }: PageProps<"/e/[event]/manage">) {
  const { event: slug } = await params;
  const area = await requireEventStaffArea(slug);
  const event = await eventPage(getDb(), area.user.id, { slug });

  const { players } = await eventPlayersSection(getDb(), area.user.id, { eventId: event.eventId });

  if (area.role !== "EVENT_ADMIN") {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Event dashboard</h1>
        <RegistrationNotice
          slug={event.slug}
          published={event.published}
          registrationOpen={event.registrationOpen}
          tournaments={event.tournaments}
          unpublishedCount={event.unpublishedTournamentCount}
          viewerRole={area.role}
          headingLevel="p"
        />
        <EventReadOnlySettings event={event} />
        <EventStaffSection
          eventId={event.eventId}
          slug={event.slug}
          role={area.role}
          currentUserId={area.user.id}
        />
        <PlayersSection players={players} />
      </div>
    );
  }

  const tournaments = await eventTournamentsSection(getDb(), area.user.id, { eventId: event.eventId });
  const inProgress = tournaments.tournaments.filter((t) => t.status === "STARTED").length;
  const completed = tournaments.tournaments.filter((t) => t.status === "COMPLETED").length;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <RegistrationNotice
        slug={event.slug}
        published={event.published}
        registrationOpen={event.registrationOpen}
        tournaments={event.tournaments}
        unpublishedCount={event.unpublishedTournamentCount}
        viewerRole={area.role}
        headingLevel="p"
      />
      <Card id="publishing" className="scroll-mt-20" aria-label="Publishing">
        <CardContent className="flex flex-wrap items-center justify-between gap-3">
          <EventPublishControl
            eventId={event.eventId}
            slug={event.slug}
            published={event.published}
            tournamentCount={tournaments.tournaments.length}
            action={setEventPublishedAction}
          />
          <Badge variant="outline">
            <span className="sr-only">Status: </span>
            {eventStatusNames[event.status]}
          </Badge>
        </CardContent>
      </Card>
      <EventSettingsSection event={event} action={saveEventSettingsAction} />
      <EventBrandingSection event={event} action={saveEventBrandingAction} upload={uploadImageAction} />
      <EventRegistrationSection
        eventId={event.eventId}
        slug={event.slug}
        open={event.registrationOpen}
        published={event.published}
        maxTournamentsPerPlayer={event.maxTournamentsPerPlayer}
        action={setEventRegistrationOpenAction}
        setMax={setMaxTournamentsPerPlayerAction}
      />
      <TournamentsSection
        section={tournaments}
        eventSlug={event.slug}
        actions={{
          remove: deleteEventTournamentAction,
        }}
      />
      <EventStaffSection
        eventId={event.eventId}
        slug={event.slug}
        role={area.role}
        currentUserId={area.user.id}
      />
      <PlayersSection players={players} />
      <DeleteEvent
        eventId={event.eventId}
        name={event.name}
        tournamentCount={tournaments.tournaments.length}
        inProgressCount={inProgress}
        completedCount={completed}
        action={deleteEventAction}
      />
    </div>
  );
}
