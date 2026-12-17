import type { StageStatus, TournamentStatus } from "@tournamentarc/db";
import { formatChainName } from "@tournamentarc/shared";
import Link from "next/link";
import { Bracket } from "@/components/bracket";
import { EventLogo } from "@/components/event-images";
import { TournamentSwitcher } from "@/components/tournament-switcher";
import { MarkdownContent } from "@/components/markdown/markdown-content";
import { LiveIndicator } from "@/components/live/live-indicator";
import { StartTime } from "@/components/schedule/start-time";
import { StaffBar } from "@/components/staff/staff-bar";
import { MatchBracket } from "@/components/staff/match-bracket";
import { Badge } from "@/components/ui/badge";
import { eventHref } from "@/lib/manage/event-sections";
import { ordinal } from "@/lib/ordinal";
import { tournamentHref } from "@/lib/tournament-paths";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { PagePlacement, PageStage, TournamentPage } from "@/server/tournament-page";
import { PoolGrid } from "./pool-grid";
import { bracketOf, isProjectedStage, matchesOfBracket } from "@/lib/page-segments";
import { isRoundRobinStage, RoundRobinStageContent } from "./round-robin-pool-grid";
import { RegisterPanel } from "./register-panel";

// What the Tournament page draws (ui-core spec §7.1) from the Tournament page read. Plain data in,
// so the route (a Server Component) renders it directly and tests render it with a fixture.

export const statusNames: Record<TournamentStatus | StageStatus, string> = {
  DRAFT: "Draft",
  STARTED: "Started",
  COMPLETED: "Completed",
};

export { ordinal };

export function TournamentView({ page }: { page: TournamentPage }) {
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 px-4 py-6 sm:py-8">
      {page.viewerRole !== null && (
        <StaffBar tournament={{ slug: page.slug, eventSlug: page.eventSlug }} role={page.viewerRole} />
      )}
      <Header page={page} />
      {page.projected ? <Draft page={page} /> : <Stages page={page} />}
      {!page.projected && <Placements page={page} />}
    </main>
  );
}

function Header({ page }: { page: TournamentPage }) {
  return (
    <header className="flex flex-col gap-2">
      {page.eventSlug && (
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-baseline gap-x-1.5 text-sm text-muted-foreground"
        >
          {page.eventLogoImageId && (
            <EventLogo imageId={page.eventLogoImageId} className="size-6 self-center" />
          )}
          <Link href={eventHref(page.eventSlug)} className="hover:underline">
            {page.eventName}
          </Link>
          <span aria-hidden>›</span>
          <span aria-current="page">{page.name}</span>
        </nav>
      )}
      <h1 className="text-2xl font-semibold tracking-tight break-words sm:text-3xl">{page.name}</h1>
      <p className="text-sm text-muted-foreground">
        <span>{page.title.name}</span>
        <span aria-hidden> · </span>
        <span>{formatChainName(page.formatChain)}</span>
      </p>
      {/* Once it has started, the start time is no longer shown. */}
      {page.status === "DRAFT" && page.schedule && (
        <p className="text-sm font-medium" data-testid="tournament-start">
          <StartTime schedule={page.schedule} />
        </p>
      )}
      {page.description && (
        <MarkdownContent images={page.descriptionImages}>{page.description}</MarkdownContent>
      )}
      <div className="flex flex-wrap gap-2">
        <Badge variant={page.status === "STARTED" ? "default" : "secondary"}>
          <span className="sr-only">Status: </span>
          {statusNames[page.status]}
        </Badge>
        {/* Only its staff ever see an Unpublished Tournament. */}
        {!page.published && <Badge variant="outline">Unpublished</Badge>}
        <LiveIndicator />
      </div>
      {/* The Player's own entry, here on the page (registration spec §5.1): standalone or in an Event. */}
      {page.published && (
        <RegisterPanel
          tournamentId={page.tournamentId}
          started={page.status !== "DRAFT"}
          registrationOpen={page.registrationOpen}
        />
      )}
      {page.eventSlug && (
        <TournamentSwitcher
          currentSlug={page.slug}
          // Only the Event's Published Tournaments are listed here.
          tournaments={page.eventTournaments.map((t) => ({
            ...t,
            published: true,
            href: tournamentHref({ slug: t.slug, eventSlug: page.eventSlug }),
          }))}
        />
      )}
    </header>
  );
}

/** A Published Tournament in Draft: the Participants in Seed order and the Projected Bracket. */
function Draft({ page }: { page: TournamentPage }) {
  const segments = page.stages.flatMap((stage) => {
    const first = page.stages.find((s) => s.segment === stage.segment);
    return first === stage ? [stage] : [];
  });
  const count = (round: boolean) => segments.filter((s) => (s.format === "ROUND_ROBIN") === round).length;
  return (
    <>
      <section aria-labelledby="participants-heading" className="flex flex-col gap-3">
        <h2 id="participants-heading" className="text-lg font-semibold">
          Participants
        </h2>
        {page.participants.length === 0 ? (
          <p className="text-sm text-muted-foreground">No Participants yet.</p>
        ) : (
          <ol className="divide-y rounded-lg border">
            {page.participants.map((p) => (
              <li key={p.participantId} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="w-6 text-right text-muted-foreground tabular-nums">
                  {p.seed ?? "–"}
                  <span className="sr-only">{p.seed === null ? " not seeded" : " Seed"}</span>
                </span>
                <span className="min-w-0 break-words">{p.entryName}</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {segments.length === 0 && (
        <section aria-labelledby="projected-heading" className="flex flex-col gap-3">
          <h2 id="projected-heading" className="text-lg font-semibold">
            Projected Bracket
          </h2>
          <div className="flex flex-col gap-1 text-sm text-muted-foreground">
            <p>The Bracket can&apos;t be laid out yet.</p>
            {page.blocked.map((problem) => (
              <p key={problem.code}>{problem.message}</p>
            ))}
          </div>
        </section>
      )}
      {segments.map((stage, i) => {
        const round = stage.format === "ROUND_ROBIN";
        const stagesOf = page.stages.filter((s) => s.segment === stage.segment);
        const several = count(round) > 1;
        const base = round
          ? stage.pools.length > 1
            ? "Projected Pools"
            : "Projected Pool"
          : "Projected Bracket";
        const heading = several ? `${base}: ${stagesOf.map((s) => s.name).join(", ")}` : base;
        const before = i > 0 ? page.stages.findLast((s) => s.segment === stage.segment - 1) : undefined;
        return (
          <section
            key={stage.stageId}
            aria-labelledby={`projected-heading-${i}`}
            className="flex flex-col gap-3"
          >
            <div className="flex flex-wrap items-center gap-2">
              <h2 id={`projected-heading-${i}`} className="text-lg font-semibold">
                {heading}
              </h2>
              <Badge variant="outline">Projected, may change</Badge>
            </div>
            {before?.cut != null && (
              <p className="text-sm text-muted-foreground">
                The top {before.cut} of {before.name} enter it by their Entry Seed, assuming the higher Seed
                wins every Match.
              </p>
            )}
            {round ? (
              // A round robin Stage shows its Pool or Pools and their schedule (round-robin spec §6).
              <RoundRobinStageContent page={page} stage={stage} />
            ) : (
              <BracketOfStage page={page} stage={stage} label={i > 0 ? "Bracket" : undefined} />
            )}
          </section>
        );
      })}
    </>
  );
}

function BracketOfStage({ page, stage, label }: { page: TournamentPage; stage: PageStage; label?: string }) {
  const bracket = bracketOf(page, stage);
  if (!bracket) {
    return (
      <div className="flex flex-col gap-1 text-sm text-muted-foreground">
        <p>The Bracket can&apos;t be laid out yet.</p>
        {page.blocked.map((problem) => (
          <p key={problem.code}>{problem.message}</p>
        ))}
      </div>
    );
  }
  return <Bracket {...bracket} label={label} />;
}

/** The Stage to open on: the latest one that has started, or else the first. */
function currentStage(stages: PageStage[]): PageStage | undefined {
  return stages.findLast((s) => s.status !== "DRAFT") ?? stages[0];
}

function Stages({ page }: { page: TournamentPage }) {
  const open = currentStage(page.stages);
  if (!open) return null;
  if (page.stages.length === 1) {
    return (
      <section aria-labelledby="stage-heading" className="flex flex-col gap-3">
        <StageHeading id="stage-heading" stage={open} />
        <StageContent page={page} stage={open} />
      </section>
    );
  }
  return (
    <Tabs defaultValue={open.stageId} className="gap-4">
      <div className="-mx-4 overflow-x-auto px-4">
        <TabsList aria-label="Stages">
          {page.stages.map((stage) => (
            <TabsTrigger key={stage.stageId} value={stage.stageId} className="px-3">
              {stage.name}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {page.stages.map((stage) => (
        <TabsContent key={stage.stageId} value={stage.stageId} className="flex flex-col gap-3">
          <StageHeading stage={stage} />
          <StageContent page={page} stage={stage} />
        </TabsContent>
      ))}
    </Tabs>
  );
}

function StageHeading({ stage, id }: { stage: PageStage; id?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h2 id={id} className="text-lg font-semibold">
        {stage.name}
      </h2>
      <Badge variant="secondary">{statusNames[stage.status]}</Badge>
    </div>
  );
}

/** A Stage with several Pools shows the Pool grid; a Stage with one Pool shows its Bracket. */
function StageContent({ page, stage }: { page: TournamentPage; stage: PageStage }) {
  if (isRoundRobinStage(page, stage)) return <RoundRobinStageContent page={page} stage={stage} />;
  // Pools before the Bracket that aren't complete yet: who is in it is projected from the Standings.
  const bracket = bracketOf(page, stage);
  const projected = isProjectedStage(page, stage) && (
    <p className="text-sm text-muted-foreground" data-testid="bracket-projected">
      <Badge variant="outline">Projected, may change</Badge> Who is in it is known once the Stage before is
      Completed. Until then it&apos;s projected from its results so far, assuming the higher Seed wins every
      Match.
    </p>
  );
  if (stage.pools.length > 1) {
    return (
      <>
        {projected}
        <PoolGrid page={page} stage={stage} />
      </>
    );
  }
  const pool = stage.pools[0];
  if (!pool || !bracket) return null;
  return (
    <>
      {projected}
      <MatchBracket
        {...bracket}
        tournamentId={page.tournamentId}
        slug={page.slug}
        pageMatches={matchesOfBracket(page, bracket)}
        section={pool.section}
        label={stage.name}
      />
    </>
  );
}

/** Placements grouped by number: everyone knocked out in the same Round shares one. */
function groupPlacements(placements: PagePlacement[]): { number: number; entries: PagePlacement[] }[] {
  const groups: { number: number; entries: PagePlacement[] }[] = [];
  for (const p of placements) {
    const last = groups.at(-1);
    if (last?.number === p.number) last.entries.push(p);
    else groups.push({ number: p.number, entries: [p] });
  }
  return groups;
}

function Placements({ page }: { page: TournamentPage }) {
  const final = page.status === "COMPLETED";
  const groups = groupPlacements(page.placements);
  return (
    <section aria-labelledby="placements-heading" className="flex flex-col gap-3">
      <h2 id="placements-heading" className="text-lg font-semibold">
        {final ? "Placements" : "Placements so far"}
      </h2>
      {groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {page.stages.at(-1)?.format === "ROUND_ROBIN"
            ? "Placements are set once the Pool completes. The Standings show the order so far."
            : "Nobody has been knocked out yet."}
        </p>
      ) : (
        <ol className="divide-y rounded-lg border">
          {groups.map((group) => {
            const shared = group.entries.length > 1;
            return (
              <li
                key={group.number}
                aria-label={`${ordinal(group.number)}${shared ? " (shared)" : ""}`}
                className="flex gap-3 px-3 py-2 text-sm"
              >
                <div className="flex w-16 shrink-0 flex-col">
                  <span className="font-semibold tabular-nums">{ordinal(group.number)}</span>
                  {shared && <span className="text-xs text-muted-foreground">shared</span>}
                </div>
                <ul className="flex min-w-0 flex-col gap-0.5">
                  {group.entries.map((p) => (
                    <li key={p.participantId} className="flex flex-wrap items-baseline gap-x-2">
                      <span className="break-words">{p.entryName}</span>
                      <span className="text-xs text-muted-foreground">
                        Seed {p.seed}
                        {p.byDq && " · by DQ"}
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
