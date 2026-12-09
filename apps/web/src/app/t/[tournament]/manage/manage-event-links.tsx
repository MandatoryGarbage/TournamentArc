import Link from "next/link";
import { ChevronLeftIcon } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { eventHref, eventManageHref } from "@/lib/manage/event-sections";
import type { StaffArea } from "@/server/staff-area";
import { cn } from "@/lib/utils";
import { ManageTournamentSwitcher } from "./manage-tournament-switcher";

type EventArea = Pick<StaffArea, "slug" | "eventName" | "eventStaff" | "eventTournaments"> & {
  eventSlug: string;
};

/**
 * The way back to a Tournament's Event and across to its other Tournaments, kept in reach while a
 * staff page scrolls: at the top of the sticky sidebar on desktop (`sidebar`), and in a sticky bar
 * under the site header on a phone (`bar`), where the bottom tab bar has no room for it.
 */
export function ManageEventLinks({ area, variant }: { area: EventArea; variant: "sidebar" | "bar" }) {
  // Event staff land on the Event's dashboard; a Tournament-only member would get a 404 there.
  const href = area.eventStaff ? eventManageHref(area.eventSlug) : eventHref(area.eventSlug);
  const back = (
    <Link
      href={href}
      title={area.eventName ?? undefined}
      className={cn(
        "flex min-h-10 min-w-0 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground hover:underline sm:min-h-8",
        variant === "bar" && "max-w-[40%] shrink-0",
      )}
    >
      <ChevronLeftIcon aria-hidden className="size-4 shrink-0" />
      <span className={cn("min-w-0", variant === "bar" ? "truncate" : "break-words")}>{area.eventName}</span>
    </Link>
  );
  const switcher = (
    <ManageTournamentSwitcher
      eventSlug={area.eventSlug}
      currentSlug={area.slug}
      tournaments={area.eventTournaments}
      layout={variant === "bar" ? "compact" : "stacked"}
      className={variant === "bar" ? "flex-1" : undefined}
    />
  );

  if (variant === "bar") {
    return (
      <nav
        aria-label="Event"
        data-sticky-event-bar
        className="sticky top-14 z-30 -mx-4 -mt-4 mb-4 flex h-[3.375rem] items-center gap-3 border-b bg-background/95 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] backdrop-blur supports-[backdrop-filter]:bg-background/80 md:hidden"
      >
        {back}
        {switcher}
      </nav>
    );
  }
  return (
    <nav aria-label="Event" className="flex flex-col gap-2 border-b pb-4">
      {back}
      {switcher}
      {area.eventStaff && (
        <Link
          href={eventManageHref(area.eventSlug)}
          className={buttonVariants({ size: "sm", variant: "outline", className: "min-h-10 sm:min-h-8" })}
        >
          Event setup
          <span className="sr-only"> for {area.eventName}</span>
        </Link>
      )}
    </nav>
  );
}
