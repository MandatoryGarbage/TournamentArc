import type { EventStaffRole, Format } from "@tournamentarc/db";
import type { HomeEntry, MyEntry, TournamentListItem } from "@tournamentarc/shared";
import Link from "next/link";
import { SignInAgreement } from "@/components/site-footer";
import { StartTime } from "@/components/schedule/start-time";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { eventStatusNames, formatEventDates } from "@/lib/events/format";
import { eventHref, eventManageHref } from "@/lib/manage/event-sections";
import { tournamentHref, tournamentManageHref } from "@/lib/tournament-paths";
import type { HomePageData } from "@/server/home-page";
import { EnteredSection } from "./entered-section";

// What the home page draws (ui-core spec §4, events spec §6.4). Plain data in, so tests render it
// with fixtures.

const formatNames: Record<Format, string> = {
  SINGLE_ELIMINATION: "Single Elimination",
  DOUBLE_ELIMINATION: "Double Elimination",
  ROUND_ROBIN: "Round robin",
};

const statusNames: Record<TournamentListItem["status"], string> = {
  DRAFT: "Draft",
  STARTED: "Started",
  COMPLETED: "Completed",
};

const roleNames = {
  ADMIN: "Admin",
  ORGANIZER: "Organizer",
} as const;

const eventRoleNames: Record<EventStaffRole, string> = {
  EVENT_ADMIN: "Event Admin",
  EVENT_ORGANIZER: "Event Organizer",
};

const rowLink =
  "flex flex-col gap-1.5 px-3 py-3 hover:bg-accent focus-visible:bg-accent focus-visible:outline-none sm:flex-row sm:items-center sm:justify-between sm:gap-4";

// Each top-level entry (Event or standalone Tournament) is its own card; the list spaces them apart.
// The cards don't clip (no overflow-hidden), so the links carry matching corners for their hover
// background instead.
const entryList = "flex flex-col gap-3";
const entryCard = "rounded-lg border";

export interface HomeViewProps extends HomePageData {
  /** BETA_ALLOWED_DISCORD_IDS is set, so only listed Discord accounts can become Users (ADR-0005). */
  signUpClosed?: boolean;
}

export function HomeView({ tournaments, mine, entered, signUpClosed = false }: HomeViewProps) {
  const enteredEntries = entered ?? [];
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 px-4 py-6 sm:py-8">
      {mine === null && (
        <div
          role="note"
          className="flex flex-col gap-1 rounded-lg border bg-muted px-3 py-2 text-sm text-muted-foreground"
        >
          <p>
            TournamentArc runs brackets for local tournaments, live from your phone.{" "}
            {signUpClosed ? "Closed beta: invite only." : "Open beta: sign in with Discord to run your own."}
          </p>
          <SignInAgreement />
        </div>
      )}
      {mine !== null && (
        <section aria-labelledby="mine-heading" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id="mine-heading" className="text-lg font-semibold">
              My Tournaments
            </h2>
            <div className="flex items-center gap-2">
              <Link href="/new/event" className={buttonVariants({ size: "sm", variant: "outline" })}>
                Create Event
              </Link>
              <Link href="/new" className={buttonVariants({ size: "sm" })}>
                Create Tournament
              </Link>
            </div>
          </div>
          {mine.length === 0 && enteredEntries.length === 0 && (
            <p className="text-sm text-muted-foreground">
              You aren&apos;t staff on any Tournament yet. Create one to get started.
            </p>
          )}
          {mine.length > 0 && <MyList entries={mine} />}
          {enteredEntries.length > 0 && <EnteredSection entries={enteredEntries} />}
        </section>
      )}
      <section aria-labelledby="public-heading" className="flex flex-col gap-3">
        <h1 id="public-heading" className="text-lg font-semibold">
          Tournaments
        </h1>
        {tournaments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No Tournaments right now. Check back soon.</p>
        ) : (
          <PublicList entries={tournaments} />
        )}
      </section>
    </main>
  );
}

function PublicList({ entries }: { entries: HomeEntry[] }) {
  return (
    <ul className={entryList}>
      {entries.map((entry) =>
        entry.kind === "tournament" ? (
          <li key={entry.tournamentId} className={entryCard}>
            <TournamentRow rounded tournament={entry} href={tournamentHref(entry)} />
          </li>
        ) : (
          <li key={entry.eventId} className={entryCard}>
            <EventCard
              name={entry.name}
              href={eventHref(entry.slug)}
              status={entry.status}
              dates={formatEventDates(entry.startDate, entry.endDate)}
              location={entry.location}
            >
              {entry.tournaments.map((t) => (
                <li key={t.tournamentId}>
                  <TournamentRow tournament={t} href={tournamentHref(t)} />
                </li>
              ))}
            </EventCard>
          </li>
        ),
      )}
    </ul>
  );
}

function MyList({ entries }: { entries: MyEntry[] }) {
  return (
    <ul className={entryList}>
      {entries.map((entry) =>
        entry.kind === "tournament" ? (
          <li key={entry.tournamentId} className={entryCard}>
            <TournamentRow
              rounded
              tournament={entry}
              href={tournamentManageHref(entry)}
              eventName={entry.eventName}
              badges={
                <>
                  {!entry.published && <Badge variant="outline">Unpublished</Badge>}
                  <Badge variant="outline">
                    <span className="sr-only">Your role: </span>
                    {roleNames[entry.role]}
                  </Badge>
                </>
              }
            />
          </li>
        ) : (
          <li key={entry.eventId} className={entryCard}>
            <EventCard
              name={entry.name}
              href={eventManageHref(entry.slug)}
              status={entry.status}
              dates={formatEventDates(entry.startDate, entry.endDate)}
              badges={
                <>
                  {!entry.published && <Badge variant="outline">Unpublished</Badge>}
                  <Badge variant="outline">
                    <span className="sr-only">Your role: </span>
                    {eventRoleNames[entry.role]}
                  </Badge>
                </>
              }
            >
              {entry.tournaments.map((t) => (
                <li key={t.tournamentId}>
                  <TournamentRow
                    tournament={t}
                    href={tournamentManageHref(t)}
                    badges={!t.published && <Badge variant="outline">Unpublished</Badge>}
                  />
                </li>
              ))}
            </EventCard>
          </li>
        ),
      )}
    </ul>
  );
}

/** An Event as one card: its header (linking to `href`), then its Tournaments nested under it. */
function EventCard({
  name,
  href,
  status,
  dates,
  location,
  badges,
  children,
}: {
  name: string;
  href: string;
  status: keyof typeof eventStatusNames;
  dates: string;
  location?: string;
  badges?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div>
      <Link href={href} className={`${rowLink} rounded-t-lg`}>
        <span className="min-w-0">
          <span className="block font-medium break-words">{name}</span>
          <span className="block text-sm text-muted-foreground">
            Event
            <span aria-hidden> · </span>
            {dates}
            {location && (
              <>
                <span aria-hidden> · </span>
                {location}
              </>
            )}
          </span>
        </span>
        <span className="flex flex-wrap gap-2">
          <Badge variant={status === "IN_PROGRESS" ? "default" : "secondary"}>
            <span className="sr-only">Status: </span>
            {eventStatusNames[status]}
          </Badge>
          {badges}
        </span>
      </Link>
      <ul aria-label={`${name} Tournaments`} className="mb-2 ml-3 divide-y border-l">
        {children}
      </ul>
    </div>
  );
}

function TournamentRow({
  tournament: t,
  href,
  eventName,
  badges,
  rounded,
}: {
  tournament: TournamentListItem;
  href: string;
  /** For a Tournament on its own in "My Tournaments": the Event it's in. */
  eventName?: string | null;
  badges?: React.ReactNode;
  /** A Tournament that is a card of its own (not nested in an Event): round the link to match. */
  rounded?: boolean;
}) {
  return (
    <Link href={href} className={rounded ? `${rowLink} rounded-lg` : rowLink}>
      <span className="min-w-0">
        <span className="block font-medium break-words">{t.name}</span>
        <span className="block text-sm text-muted-foreground">
          {eventName && (
            <>
              {eventName}
              <span aria-hidden> · </span>
            </>
          )}
          {t.title.name}
          <span aria-hidden> · </span>
          {formatNames[t.format]}
          <span aria-hidden> · </span>
          {t.participantCount} {t.participantCount === 1 ? "Participant" : "Participants"}
        </span>
        {t.schedule && (
          <span className="block text-sm font-medium" data-testid="tournament-start">
            <StartTime schedule={t.schedule} />
          </span>
        )}
        {t.progress !== null && <span className="block text-sm font-medium">{t.progress}</span>}
      </span>
      <span className="flex flex-wrap gap-2">
        <Badge variant={t.status === "STARTED" ? "default" : "secondary"}>
          <span className="sr-only">Status: </span>
          {statusNames[t.status]}
        </Badge>
        {badges}
      </span>
    </Link>
  );
}
