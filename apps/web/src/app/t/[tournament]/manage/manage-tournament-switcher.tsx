"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { manageHref, sectionFromPath } from "@/lib/manage/sections";
import type { StaffAreaTournament } from "@/server/staff-area";
import { cn } from "@/lib/utils";

/**
 * The Tournament switcher of the staff area (events spec §6.4): for staff with roles in more than
 * one of an Event's Tournaments, a link to each that opens the same screen (Queue, Bracket,
 * Participants, Setup) there. Setup is for Admins only, so a Tournament where the User is an
 * Organizer opens on Queue instead. Renders nothing for fewer than two Tournaments.
 */
export function ManageTournamentSwitcher({
  eventSlug,
  currentSlug,
  tournaments,
}: {
  eventSlug: string;
  currentSlug: string;
  tournaments: StaffAreaTournament[];
}) {
  const pathname = usePathname();
  if (tournaments.length < 2) return null;
  const section = sectionFromPath(pathname, { slug: currentSlug, eventSlug });

  return (
    <nav aria-label="Switch Tournament" className="-mx-4 overflow-x-auto px-4">
      <ul className="flex w-max gap-1.5">
        {tournaments.map((t) => {
          const current = t.slug === currentSlug;
          const target = section === "setup" && t.role !== "ADMIN" ? "queue" : (section ?? undefined);
          return (
            <li key={t.slug}>
              <Link
                href={manageHref({ slug: t.slug, eventSlug }, target)}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "inline-flex rounded-md border px-2.5 py-1 text-sm font-medium whitespace-nowrap transition-colors hover:bg-accent hover:text-accent-foreground",
                  current ? "bg-accent text-accent-foreground" : "text-muted-foreground",
                )}
              >
                {t.name}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
