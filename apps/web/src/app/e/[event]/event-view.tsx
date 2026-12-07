import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { eventStatusNames, formatEventDates } from "@/lib/events/format";
import { eventManageHref } from "@/lib/manage/event-sections";
import { tournamentHref } from "@/lib/tournament-paths";
import type { EventPage } from "@/server/event-page";
import { PlayersList } from "./players-list";

const tournamentStatusNames = { DRAFT: "Draft", STARTED: "Started", COMPLETED: "Completed" } as const;

/**
 * The Event page (events spec §6.2): the header, the Tournaments, then the Players. Top 8s and
 * Register come with later issues. Plain data in, so tests render it with fixtures.
 */
export function EventView({ page }: { page: EventPage }) {
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 px-4 py-6 sm:py-8">
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={page.status === "IN_PROGRESS" ? "default" : "secondary"}>
            <span className="sr-only">Status: </span>
            {eventStatusNames[page.status]}
          </Badge>
          {!page.published && <Badge variant="outline">Unpublished</Badge>}
          {page.viewerRole !== null && (
            <Link
              href={eventManageHref(page.slug)}
              className={buttonVariants({ size: "sm", variant: "outline" })}
            >
              {page.viewerRole === "EVENT_ADMIN" ? "Manage Event" : "Event dashboard"}
            </Link>
          )}
        </div>
        <h1 className="text-3xl font-semibold tracking-tight break-words">{page.name}</h1>
        <p className="text-muted-foreground">
          <time>{formatEventDates(page.startDate, page.endDate)}</time>
          <span aria-hidden> · </span>
          {page.location}
        </p>
        {page.description && <p className="max-w-prose whitespace-pre-line">{page.description}</p>}
      </header>

      <section aria-labelledby="event-tournaments-heading" className="flex flex-col gap-3">
        <h2 id="event-tournaments-heading" className="text-lg font-semibold text-event-accent">
          Tournaments
        </h2>
        {page.tournaments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No Tournaments have been announced yet.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {page.tournaments.map((t) => (
              <li key={t.tournamentId}>
                <Link
                  href={tournamentHref({ slug: t.slug, eventSlug: page.slug })}
                  className="flex flex-col gap-1 px-3 py-3 hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                >
                  <span className="font-medium">{t.name}</span>
                  <span className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                    <span>{t.title}</span>
                    <span aria-hidden>·</span>
                    <span>
                      {t.format === "SINGLE_ELIMINATION" ? "Single Elimination" : "Double Elimination"}
                    </span>
                    <span aria-hidden>·</span>
                    <span>{tournamentStatusNames[t.status]}</span>
                    <span aria-hidden>·</span>
                    <span>
                      {t.participantCount} {t.participantCount === 1 ? "Participant" : "Participants"}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="event-players-heading" className="flex flex-col gap-3">
        <h2 id="event-players-heading" className="text-lg font-semibold text-event-accent">
          Players
        </h2>
        {page.players.length === 0 ? (
          <p className="text-sm text-muted-foreground">No Players have entered yet.</p>
        ) : (
          <PlayersList players={page.players} />
        )}
      </section>
    </main>
  );
}
