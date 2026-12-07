import type { Format } from "@tournamentarc/db";
import type { MyTournamentItem, TournamentListItem } from "@tournamentarc/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { tournamentHref, tournamentManageHref } from "@/lib/tournament-paths";
import type { HomePageData } from "@/server/home-page";

// What the home page draws (ui-core spec §4). Plain data in, so tests render it with fixtures.

const formatNames: Record<Format, string> = {
  SINGLE_ELIMINATION: "Single Elimination",
  DOUBLE_ELIMINATION: "Double Elimination",
};

const statusNames: Record<TournamentListItem["status"], string> = {
  DRAFT: "Draft",
  STARTED: "Started",
  COMPLETED: "Completed",
};

const roleNames: Record<MyTournamentItem["role"], string> = {
  ADMIN: "Admin",
  ORGANIZER: "Organizer",
};

export function HomeView({ tournaments, mine }: HomePageData) {
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 px-4 py-6 sm:py-8">
      {mine === null && (
        <p role="note" className="rounded-lg border bg-muted px-3 py-2 text-sm text-muted-foreground">
          TournamentArc runs brackets for local tournaments, live from your phone. Closed beta: invite only.
        </p>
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
          {mine.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              You aren&apos;t staff on any Tournament yet. Create one to get started.
            </p>
          ) : (
            <TournamentList items={mine} href={(t) => tournamentManageHref(t)} mine />
          )}
        </section>
      )}
      <section aria-labelledby="public-heading" className="flex flex-col gap-3">
        <h1 id="public-heading" className="text-lg font-semibold">
          Tournaments
        </h1>
        {tournaments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No Tournaments right now. Check back soon.</p>
        ) : (
          <TournamentList items={tournaments} href={(t) => tournamentHref(t)} />
        )}
      </section>
    </main>
  );
}

function TournamentList<T extends TournamentListItem>({
  items,
  href,
  mine = false,
}: {
  items: T[];
  href: (t: T) => string;
  mine?: boolean;
}) {
  return (
    <ul className="divide-y rounded-lg border">
      {items.map((t) => {
        const own = mine ? (t as unknown as MyTournamentItem) : null;
        return (
          <li key={t.tournamentId}>
            <Link
              href={href(t)}
              className="flex flex-col gap-1.5 px-3 py-3 hover:bg-accent focus-visible:bg-accent focus-visible:outline-none sm:flex-row sm:items-center sm:justify-between sm:gap-4"
            >
              <span className="min-w-0">
                <span className="block font-medium break-words">{t.name}</span>
                <span className="block text-sm text-muted-foreground">
                  {t.title.name}
                  <span aria-hidden> · </span>
                  {formatNames[t.format]}
                  <span aria-hidden> · </span>
                  {t.participantCount} {t.participantCount === 1 ? "Participant" : "Participants"}
                </span>
              </span>
              <span className="flex flex-wrap gap-2">
                <Badge variant={t.status === "STARTED" ? "default" : "secondary"}>
                  <span className="sr-only">Status: </span>
                  {statusNames[t.status]}
                </Badge>
                {own && !own.published && <Badge variant="outline">Unpublished</Badge>}
                {own && (
                  <Badge variant="outline">
                    <span className="sr-only">Your role: </span>
                    {roleNames[own.role]}
                  </Badge>
                )}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
