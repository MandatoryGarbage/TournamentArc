"use client";

import type { Role } from "@tournamentarc/db";
import { ListOrdered, Network, Settings, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { manageSections, sectionFromPath, type ManageSection } from "@/lib/manage/sections";
import type { TournamentRef } from "@/lib/tournament-paths";
import { cn } from "@/lib/utils";

const ICONS: Record<ManageSection, LucideIcon> = {
  queue: ListOrdered,
  bracket: Network,
  participants: Users,
  setup: Settings,
};

/**
 * The staff area's sections (ui-core spec §4): a sidebar on desktop, a bottom tab bar on a phone.
 * Both are rendered and CSS shows one, so the server HTML is the same for every screen size.
 */
export function ManageNav({ tournament, role }: { tournament: TournamentRef; role: Role }) {
  const current = sectionFromPath(usePathname(), tournament);
  const sections = manageSections(tournament, role);

  return (
    <>
      <nav aria-label="Staff sections" className="hidden w-48 shrink-0 md:block">
        <ul className="sticky top-20 flex flex-col gap-1">
          {sections.map(({ section, label, href }) => {
            const Icon = ICONS[section];
            const active = section === current;
            return (
              <li key={section}>
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
                    active && "bg-accent text-accent-foreground",
                  )}
                >
                  <Icon className="size-4" aria-hidden />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <nav
        aria-label="Staff tabs"
        className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur supports-[backdrop-filter]:bg-background/80 md:hidden"
      >
        <ul className="flex">
          {sections.map(({ section, label, href }) => {
            const Icon = ICONS[section];
            const active = section === current;
            return (
              <li key={section} className="flex-1">
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-14 flex-col items-center justify-center gap-1 text-xs font-medium text-muted-foreground transition-colors",
                    active && "text-foreground",
                  )}
                >
                  <Icon className={cn("size-5", active && "text-primary")} aria-hidden />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
