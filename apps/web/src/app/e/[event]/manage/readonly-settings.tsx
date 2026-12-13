import { MarkdownContent } from "@/components/markdown/markdown-content";
import { formatEventDates } from "@/lib/events/format";
import type { EventPage } from "@/server/event-page";
import { EventSection } from "./event-section";

/** Settings as an Event Organizer sees them: the same details, with nothing to change (events spec §4). */
export function EventReadOnlySettings({ event }: { event: EventPage }) {
  return (
    <EventSection
      id="settings"
      title="Settings"
      description="You're an Event Organizer, so you can see the Event's details but only an Event Admin can change them."
    >
      <dl className="grid gap-3 text-sm md:grid-cols-2">
        <Detail label="Name" value={event.name} />
        <Detail label="Address" value={`/e/${event.slug}`} />
        <Detail label="Dates" value={formatEventDates(event.startDate, event.endDate)} />
        <Detail label="Location" value={event.location} />
        <Detail label="Time zone" value={event.timeZone?.replaceAll("_", " ") ?? "Not set"} />
        <Detail label="Status" value={event.published ? "Published" : "Unpublished"} />
        {event.description && (
          <div className="flex flex-col gap-0.5 md:col-span-2">
            <dt className="text-muted-foreground">Description</dt>
            <dd>
              <MarkdownContent images={event.descriptionImages}>{event.description}</MarkdownContent>
            </dd>
          </div>
        )}
      </dl>
    </EventSection>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  );
}
