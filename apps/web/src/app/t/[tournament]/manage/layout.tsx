import type { ReactNode } from "react";
import Link from "next/link";
import { QueueChip } from "@/components/offline/queue-chip";
import { OfflineReporting } from "@/components/offline/offline-reporting";
import { ResultsPausedNotice } from "@/components/results-paused-notice";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { tournamentHref } from "@/lib/tournament-paths";
import { cn } from "@/lib/utils";
import { requireStaffArea } from "@/server/staff-area";
import { tournamentSlugsOf, type TournamentRouteParams } from "../route-params";
import { ManageNav } from "./manage-nav";
import { ManageEventLinks } from "./manage-event-links";

// The staff area shell (ui-core spec §3, §4). requireStaffArea sends signed-out visitors to sign-in
// and gives non-staff a 404 before anything renders. Each section page calls it again (it's cached
// per request) to get the Tournament and role.

export default async function ManageLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<TournamentRouteParams>;
}) {
  const { slug, eventSlug } = await tournamentSlugsOf(params);
  const area = await requireStaffArea(slug, eventSlug);
  const eventArea = area.eventSlug ? { ...area, eventSlug: area.eventSlug } : null;

  // The provider sits above every page, so Queued reports and the snapshot survive a page's own refreshes.
  return (
    <OfflineReporting
      tournamentId={area.tournamentId}
      slug={area.slug}
      eventSlug={area.eventSlug}
      role={area.role}
      status={area.status}
      owner={{ id: area.user.id, name: area.user.name }}
    >
      <div
        className={cn(
          "mx-auto max-w-5xl px-4 pt-4 pb-24 md:pb-8",
          // Where a page's own sticky content starts: below the site header (h-14), and below the
          // phone Event bar too when there is one (its height is fixed in manage-event-links.tsx).
          "[--staff-sticky-top:3.5rem]",
          eventArea && "max-md:[--staff-sticky-top:6.875rem]",
        )}
      >
        {eventArea && <ManageEventLinks area={eventArea} variant="bar" />}
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Link href={tournamentHref(area)} className="text-lg font-semibold tracking-tight hover:underline">
            {area.name}
          </Link>
          <Badge variant="secondary">{area.role === "ADMIN" ? "Admin" : "Organizer"}</Badge>
          <Link
            href={tournamentHref(area)}
            className={buttonVariants({ size: "sm", variant: "outline", className: "min-h-10 sm:min-h-8" })}
          >
            View
            <span className="sr-only"> public page</span>
          </Link>
          {/* One place on every manage screen, so it never moves between sections (spec §6.9). */}
          <QueueChip className="ml-auto" />
        </div>
        {area.status === "STARTED" && !area.published && <ResultsPausedNotice className="mb-4" />}
        {/* The Bracket section uses the whole window (issue #260): the sidebar moves to its left edge and
            the drawings get the rest. The rows above stay where they are on every section. */}
        <div className="flex gap-8 lg:has-[[data-staff-bracket]]:[margin-inline:min(0px,calc(50%_-_50vw_+_1.5rem))]">
          <ManageNav
            tournament={area}
            role={area.role}
            eventLinks={eventArea && <ManageEventLinks area={eventArea} variant="sidebar" />}
          />
          {/* The column beside the sidebar is 48rem, left-aligned, and not centered in the window. */}
          <main className="min-w-0 flex-1 [--bracket-bleed:0px] [--bracket-column:48rem] [--bracket-justify:flex-start]">
            {children}
          </main>
        </div>
      </div>
    </OfflineReporting>
  );
}
