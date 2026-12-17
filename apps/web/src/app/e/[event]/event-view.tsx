import { formatChainName } from "@tournamentarc/shared";
import Link from "next/link";
import { MarkdownContent } from "@/components/markdown/markdown-content";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EventLogo } from "@/components/event-images";
import { LiveIndicator } from "@/components/live/live-indicator";
import { StartTime } from "@/components/schedule/start-time";
import { isHexColor } from "@/lib/events/branding";
import { ordinal } from "@/lib/ordinal";
import { eventStatusNames, formatEventDates } from "@/lib/events/format";
import { eventManageHref } from "@/lib/manage/event-sections";
import { tournamentHref } from "@/lib/tournament-paths";
import type { EventPage, EventPageTournament } from "@/server/event-page";
import { PlayersList } from "./players-list";
import { RegistrationNotice } from "./registration-notice";
import { EventRegisterSection } from "./register-section";

const tournamentStatusNames = { DRAFT: "Draft", STARTED: "Started", COMPLETED: "Completed" } as const;

/**
 * The Event page (events spec §6.2): the header, the Tournaments (each with where it is, or its top 8
 * once Completed), the Players, then Register (the Player's own entries). Plain data in, so tests render
 * it with fixtures; `LiveEvent` around it makes it live.
 */
export function EventView({ page }: { page: EventPage }) {
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 px-4 py-6 sm:py-8">
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            variant={isHexColor(page.mainColor) || page.status === "IN_PROGRESS" ? "default" : "secondary"}
          >
            <span className="sr-only">Status: </span>
            {eventStatusNames[page.status]}
          </Badge>
          {!page.published && <Badge variant="outline">Unpublished</Badge>}
          <LiveIndicator />
          {page.viewerRole !== null && (
            <Link
              href={eventManageHref(page.slug)}
              className={buttonVariants({ size: "sm", variant: "outline" })}
            >
              {page.viewerRole === "EVENT_ADMIN" ? "Manage Event" : "Event dashboard"}
            </Link>
          )}
        </div>
        <div className="flex items-center gap-3">
          {page.logoImageId && <EventLogo imageId={page.logoImageId} className="size-12 sm:size-14" />}
          <h1 className="min-w-0 text-3xl font-semibold tracking-tight break-words">{page.name}</h1>
        </div>
        <p className="text-muted-foreground">
          <time>{formatEventDates(page.startDate, page.endDate)}</time>
          <span aria-hidden> · </span>
          {page.location}
        </p>
        {page.description && (
          <MarkdownContent images={page.descriptionImages}>{page.description}</MarkdownContent>
        )}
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
                <TournamentCard tournament={t} eventSlug={page.slug} />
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

      <RegistrationNotice
        slug={page.slug}
        published={page.published}
        registrationOpen={page.registrationOpen}
        tournaments={page.tournaments}
        unpublishedCount={page.unpublishedTournamentCount}
        viewerRole={page.viewerRole}
      />

      {/* Shown to a Player who has entries after registration closes too: an entered row never disappears. */}
      {page.tournaments.length > 0 && (
        <EventRegisterSection eventId={page.eventId} registrationOpen={page.registrationOpen} />
      )}
    </main>
  );
}

/** One Tournament of the Event: Title, Format, status and Participants, then where it is or its top 8. */
function TournamentCard({
  tournament: t,
  eventSlug,
}: {
  tournament: EventPageTournament;
  eventSlug: string;
}) {
  return (
    <div className="flex flex-col">
      <Link
        href={tournamentHref({ slug: t.slug, eventSlug })}
        className="flex flex-col gap-1 px-3 py-3 hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
      >
        <span className="font-medium">{t.name}</span>
        <span className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          <span>{t.title}</span>
          <span aria-hidden>·</span>
          <span>{formatChainName(t.formatChain)}</span>
          <span aria-hidden>·</span>
          <span>{tournamentStatusNames[t.status]}</span>
          <span aria-hidden>·</span>
          <span>
            {t.participantCount} {t.participantCount === 1 ? "Participant" : "Participants"}
          </span>
        </span>
        {t.schedule && (
          <span className="text-sm font-medium" data-testid="tournament-start">
            <StartTime schedule={t.schedule} />
          </span>
        )}
        {t.progress !== null && (
          <span className="text-sm font-medium" data-testid="tournament-progress">
            {t.progress}
          </span>
        )}
      </Link>
      {t.top8.length > 0 && (
        <ol aria-label={`${t.name} top 8`} className="flex flex-col gap-0.5 px-3 pb-3 text-sm">
          {t.top8.map((p) => (
            <li key={p.participantId} className="flex gap-2">
              <span className="w-10 font-medium tabular-nums">{ordinal(p.number)}</span>
              <span className="break-words">{p.entryName}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
