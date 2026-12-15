import Link from "next/link";
import { EventLogo } from "@/components/event-images";
import { LiveIndicator } from "@/components/live/live-indicator";
import { MatchBracket } from "@/components/staff/match-bracket";
import { MatchRoundRobinPool } from "@/components/staff/match-round-robin-pool";
import { Badge } from "@/components/ui/badge";
import type { StagePage } from "@/server/stage-page";
import { eventHref } from "@/lib/manage/event-sections";
import { poolHref, stageHref, tournamentHref } from "@/lib/tournament-paths";
import { PoolGrid, poolName } from "../pool-grid";
import { isRoundRobinStage, RoundRobinStageContent } from "../round-robin-pool-grid";
import { statusNames } from "../tournament-view";

// The Stage page and the Pool page (ui-core spec §7.2) from the Stage page read. Plain data in, so
// the routes (Server Components) render it directly and tests render it with a fixture.

function Heading({ view }: { view: StagePage }) {
  const { page, stage, pool } = view;
  return (
    <header className="flex flex-col gap-2">
      <nav
        aria-label="Breadcrumb"
        className="flex flex-wrap items-baseline gap-x-1.5 text-sm text-muted-foreground"
      >
        {page.eventSlug && (
          <>
            {page.eventLogoImageId && (
              <EventLogo imageId={page.eventLogoImageId} className="size-6 self-center" />
            )}
            <Link href={eventHref(page.eventSlug)} className="hover:underline">
              {page.eventName}
            </Link>
            <span aria-hidden>/</span>
          </>
        )}
        <Link href={tournamentHref(page)} className="hover:underline">
          {page.name}
        </Link>
        {pool && (
          <>
            <span aria-hidden>/</span>
            <Link href={stageHref(page, stage.slug)} className="hover:underline">
              {stage.name}
            </Link>
          </>
        )}
      </nav>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold tracking-tight break-words sm:text-3xl">
          {pool ? poolName(pool) : stage.name}
        </h1>
        <Badge variant="secondary">
          <span className="sr-only">Stage status: </span>
          {statusNames[stage.status]}
        </Badge>
        {!page.published && <Badge variant="outline">Unpublished</Badge>}
        {page.projected && <Badge variant="outline">Projected, may change</Badge>}
        <LiveIndicator />
      </div>
    </header>
  );
}

function Drawing({ view, label }: { view: StagePage; label: string }) {
  const { page, stage, pool } = view;
  if (isRoundRobinStage(page, stage)) {
    // A round robin Pool is its Standings and Matches, not a Bracket.
    if (!page.roundRobin) return <RoundRobinStageContent page={page} stage={stage} />;
    return (
      <MatchRoundRobinPool
        tournamentId={page.tournamentId}
        slug={page.slug}
        data={page.roundRobin}
        pool={pool?.number ?? 1}
        label={label}
      />
    );
  }
  const section = pool?.section ?? stage.pools[0]?.section;
  if (!page.bracket || !section) {
    return (
      <div className="flex flex-col gap-1 text-sm text-muted-foreground">
        <p>The Bracket can&apos;t be laid out yet.</p>
        {page.blocked.map((problem) => (
          <p key={problem.code}>{problem.message}</p>
        ))}
      </div>
    );
  }
  return (
    <>
      {page.bracketProjected && <ProjectedNote />}
      <MatchBracket
        {...page.bracket}
        tournamentId={page.tournamentId}
        slug={page.slug}
        pageMatches={page.matches}
        section={section}
        label={label}
      />
    </>
  );
}

/** Pools before the Bracket that aren't complete: its Qualifiers are projected from the Standings. */
function ProjectedNote() {
  return (
    <p className="text-sm text-muted-foreground" data-testid="bracket-projected">
      <Badge variant="outline">Projected, may change</Badge> The Qualifiers are known once every Pool is
      complete. Until then they&apos;re projected from the Standings, assuming the higher Seed wins every
      Match.
    </p>
  );
}

/** A Stage with one Pool shows its Bracket; otherwise its Pool grid. */
export function StageView({ view }: { view: StagePage }) {
  const { page, stage } = view;
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 sm:py-8">
      <Heading view={view} />
      {stage.pools.length > 1 ? (
        isRoundRobinStage(page, stage) ? (
          <RoundRobinStageContent page={page} stage={stage} />
        ) : (
          <>
            {page.bracketProjected && <ProjectedNote />}
            <PoolGrid page={page} stage={stage} />
          </>
        )
      ) : (
        <Drawing view={view} label={stage.name} />
      )}
    </main>
  );
}

/** One Pool's section of the Bracket, ending in its Qualifier slots. */
export function PoolView({ view }: { view: StagePage }) {
  const { page, stage, pool } = view;
  if (!pool) return null;
  const siblings = stage.pools.length > 1;
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 sm:py-8">
      <Heading view={view} />
      <Drawing view={view} label={`${stage.name} ${poolName(pool)}`} />
      {siblings && (
        <nav aria-label="Other Pools" className="flex flex-wrap gap-2 text-sm">
          {stage.pools
            .filter((p) => p.poolId !== pool.poolId)
            .map((p) => (
              <Link
                key={p.poolId}
                href={poolHref(page, stage.slug, p)}
                className="rounded-md border px-2.5 py-1 hover:bg-accent"
              >
                {poolName(p)}
              </Link>
            ))}
        </nav>
      )}
    </main>
  );
}
