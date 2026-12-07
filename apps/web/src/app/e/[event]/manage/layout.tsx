import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { eventHref } from "@/lib/manage/event-sections";
import { requireEventStaffArea } from "@/server/event-staff-area";

// The Event dashboard shell (events spec §4, §6.3). requireEventStaffArea sends signed-out visitors
// to sign-in and gives everyone who isn't an Event Admin or Organizer a 404 before anything renders.
// Each section
// page calls it again (it's cached per request) to get the Event and the User.

export default async function EventManageLayout({ children, params }: LayoutProps<"/e/[event]/manage">) {
  const { event } = await params;
  const area = await requireEventStaffArea(event);

  return (
    <div className="mx-auto max-w-5xl px-4 pt-4 pb-24 md:pb-8">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link href={eventHref(area.slug)} className="text-lg font-semibold tracking-tight hover:underline">
          {area.name}
        </Link>
        <Badge variant="secondary">{area.role === "EVENT_ADMIN" ? "Event Admin" : "Event Organizer"}</Badge>
        {area.role === "EVENT_ORGANIZER" && <span className="text-sm text-muted-foreground">Read only</span>}
      </div>
      <main className="min-w-0">{children}</main>
    </div>
  );
}
