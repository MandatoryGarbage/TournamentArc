import type { ReactNode } from "react";
import Link from "next/link";
import { QueueChip } from "@/components/offline/queue-chip";
import { OfflineReporting } from "@/components/offline/offline-reporting";
import { ResultsPausedNotice } from "@/components/results-paused-notice";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { eventHref, eventManageHref } from "@/lib/manage/event-sections";
import { tournamentHref } from "@/lib/tournament-paths";
import { requireStaffArea } from "@/server/staff-area";
import { tournamentSlugsOf, type TournamentRouteParams } from "../route-params";
import { ManageNav } from "./manage-nav";
import { ManageTournamentSwitcher } from "./manage-tournament-switcher";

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
      <div className="mx-auto max-w-5xl px-4 pt-4 pb-24 md:pb-8">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {area.eventSlug && (
            <>
              <Link
                // Event staff land on the Event's dashboard; a Tournament-only member would get a 404 there.
                href={area.eventStaff ? eventManageHref(area.eventSlug) : eventHref(area.eventSlug)}
                className="text-sm text-muted-foreground hover:underline"
              >
                {area.eventName}
              </Link>
              <span aria-hidden className="text-muted-foreground">
                ›
              </span>
            </>
          )}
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
        {area.eventSlug && (
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <ManageTournamentSwitcher
              eventSlug={area.eventSlug}
              currentSlug={area.slug}
              tournaments={area.eventTournaments}
            />
            {area.eventStaff && (
              <Link
                href={eventManageHref(area.eventSlug)}
                className={buttonVariants({
                  size: "sm",
                  variant: "outline",
                  className: "min-h-10 sm:min-h-8",
                })}
              >
                Event setup
                <span className="sr-only"> for {area.eventName}</span>
              </Link>
            )}
          </div>
        )}
        <div className="flex gap-8">
          <ManageNav tournament={area} role={area.role} />
          <main className="min-w-0 flex-1">{children}</main>
        </div>
      </div>
    </OfflineReporting>
  );
}
