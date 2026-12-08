"use client";

import { usePathname } from "next/navigation";
import { TournamentSwitcher, type SwitcherLayout } from "@/components/tournament-switcher";
import { manageHref, sectionFromPath } from "@/lib/manage/sections";
import type { StaffAreaTournament } from "@/server/staff-area";

/**
 * The Tournament switcher of the staff area (events spec §6.4): for staff with roles in more than
 * one of an Event's Tournaments, the shared switcher, opening the same screen (Queue, Bracket,
 * Participants, Setup) in the one picked. Setup is for Admins only, so a Tournament where the User
 * is an Organizer opens on Queue instead. Renders nothing for fewer than two Tournaments.
 */
export function ManageTournamentSwitcher({
  eventSlug,
  currentSlug,
  tournaments,
  layout,
  className,
}: {
  eventSlug: string;
  currentSlug: string;
  tournaments: StaffAreaTournament[];
  layout?: SwitcherLayout;
  className?: string;
}) {
  const section = sectionFromPath(usePathname(), { slug: currentSlug, eventSlug });
  return (
    <TournamentSwitcher
      currentSlug={currentSlug}
      layout={layout}
      className={className}
      tournaments={tournaments.map((t) => ({
        ...t,
        href: manageHref(
          { slug: t.slug, eventSlug },
          section === "setup" && t.role !== "ADMIN" ? "queue" : (section ?? undefined),
        ),
      }))}
    />
  );
}
