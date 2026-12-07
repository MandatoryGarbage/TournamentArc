import Link from "next/link";
import { tournamentHref } from "@/lib/tournament-paths";
import { cn } from "@/lib/utils";

/**
 * The switcher on a public Tournament page inside an Event (events spec §6.4): a link to each of the
 * Event's Published Tournaments, the current one marked. Plain links, so it works without script.
 * Renders nothing when there's no other Tournament to switch to.
 */
export function EventTournamentSwitcher({
  eventSlug,
  tournaments,
  currentSlug,
}: {
  eventSlug: string;
  tournaments: { slug: string; name: string }[];
  currentSlug: string;
}) {
  if (!tournaments.some((t) => t.slug !== currentSlug)) return null;
  return (
    <nav aria-label="Tournaments in this Event" className="-mx-4 overflow-x-auto px-4">
      <ul className="flex w-max gap-1.5">
        {tournaments.map((t) => {
          const current = t.slug === currentSlug;
          return (
            <li key={t.slug}>
              <Link
                href={tournamentHref({ slug: t.slug, eventSlug })}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "inline-flex rounded-md border px-2.5 py-1 text-sm font-medium whitespace-nowrap transition-colors hover:bg-accent hover:text-accent-foreground",
                  current ? "border-event-accent bg-accent text-accent-foreground" : "text-muted-foreground",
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
