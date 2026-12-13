import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createTitleAction, createTournamentAction } from "@/app/new/actions";
import { CreateTournamentForm } from "@/app/new/create-tournament-form";
import { getDb } from "@/server/db";
import { eventPage } from "@/server/event-page";
import { requireEventStaffArea } from "@/server/event-staff-area";
import { isSiteAdmin, listTitles } from "@/server/titles";

export const metadata: Metadata = { title: "Create a Tournament in the Event" };

// `/e/{event}/manage/new`: Create a Tournament in the Event (events spec §2.5), for Event Admins.
// The usual fields; it starts Unpublished and its Admins are the Event's.
export default async function NewEventTournamentPage({ params }: PageProps<"/e/[event]/manage/new">) {
  const { event: slug } = await params;
  const area = await requireEventStaffArea(slug);
  // Organizers see the dashboard read-only: creating Tournaments is for Event Admins.
  if (area.role !== "EVENT_ADMIN") notFound();
  const db = getDb();
  const [event, titles, canCreateTitle] = await Promise.all([
    eventPage(db, area.user.id, { slug }),
    listTitles(db),
    isSiteAdmin(db, area.user.id),
  ]);

  return (
    <div className="max-w-xl">
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Create a Tournament in {event.name}</h1>
      <p className="mb-6 text-sm text-muted-foreground">
        It starts Unpublished. The Event&rsquo;s Admins are its Admins. It&rsquo;s Published with the Event,
        or on its own once the Event is Published.
      </p>
      <CreateTournamentForm
        titles={titles}
        action={createTournamentAction}
        canCreateTitle={canCreateTitle}
        createTitle={createTitleAction}
        event={{
          eventId: event.eventId,
          slug: event.slug,
          timeZone: event.timeZone,
          startDate: event.startDate,
          endDate: event.endDate,
          checkInEnabledDefault: event.checkInEnabledDefault,
        }}
      />
    </div>
  );
}
