import type { Format, StageStatus, TournamentStatus } from "@tournamentarc/db";
import Link from "next/link";
import { Bracket } from "@/components/bracket";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { PagePlacement, PagePool, PageStage, TournamentPage } from "@/server/tournament-page";

// What the Tournament page draws (ui-core spec §7.1) from the Tournament page read. Plain data in,
// so the route (a Server Component) renders it directly and tests render it with a fixture.

const formatNames: Record<Format, string> = {
  SINGLE_ELIMINATION: "Single Elimination",
  DOUBLE_ELIMINATION: "Double Elimination",
};

const statusNames: Record<TournamentStatus | StageStatus, string> = {
  DRAFT: "Draft",
  STARTED: "Started",
  COMPLETED: "Completed",
};

/** "1st", "2nd", "3rd", "5th", "13th", "33rd"… */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${{ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th"}`;
}

/** A Pool's name: its label, or else "Pool N". */
export const poolName = (pool: Pick<PagePool, "label" | "number">) => pool.label ?? `Pool ${pool.number}`;

/** The Pool page's URL (spec §4): `/t/{tournament}/{stage}/{pool}`, the Pool by label or else number. */
export const poolHref = (tournamentSlug: string, stage: Pick<PageStage, "slug">, pool: PagePool) =>
  `/t/${tournamentSlug}/${stage.slug}/${encodeURIComponent(pool.label ?? String(pool.number))}`;

export function TournamentView({ page }: { page: TournamentPage }) {
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 px-4 py-6 sm:py-8">
      <Header page={page} />
      {page.projected ? <Draft page={page} /> : <Stages page={page} />}
      {!page.projected && <Placements page={page} />}
    </main>
  );
}

function Header({ page }: { page: TournamentPage }) {
  return (
    <header className="flex flex-col gap-2">
      <h1 className="text-2xl font-semibold tracking-tight break-words sm:text-3xl">{page.name}</h1>
      <p className="text-sm text-muted-foreground">
        <span>{page.title.name}</span>
        <span aria-hidden> · </span>
        <span>{formatNames[page.format]}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        <Badge variant={page.status === "STARTED" ? "default" : "secondary"}>
          <span className="sr-only">Status: </span>
          {statusNames[page.status]}
        </Badge>
        {/* Only its staff ever see an Unpublished Tournament. */}
        {!page.published && <Badge variant="outline">Unpublished</Badge>}
      </div>
    </header>
  );
}

/** A Published Tournament in Draft: the Participants in Seed order and the Projected Bracket. */
function Draft({ page }: { page: TournamentPage }) {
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

      <section aria-labelledby="projected-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="projected-heading" className="text-lg font-semibold">
            Projected Bracket
          </h2>
          <Badge variant="outline">Projected, may change</Badge>
        </div>
        {page.bracket ? (
          <Bracket {...page.bracket} />
        ) : (
          <div className="flex flex-col gap-1 text-sm text-muted-foreground">
            <p>The Bracket can&apos;t be laid out yet.</p>
            {page.blocked.map((problem) => (
              <p key={problem.code}>{problem.message}</p>
            ))}
          </div>
        )}
      </section>
    </>
  );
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
  if (stage.pools.length > 1) {
    return (
      <ul aria-label={`${stage.name} Pools`} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {stage.pools.map((pool) => (
          <li key={pool.poolId}>
            <PoolCard page={page} stage={stage} pool={pool} />
          </li>
        ))}
      </ul>
    );
  }
  const pool = stage.pools[0];
  if (!pool || !page.bracket) return null;
  return <Bracket {...page.bracket} section={pool.section} label={stage.name} />;
}

function PoolCard({ page, stage, pool }: { page: TournamentPage; stage: PageStage; pool: PagePool }) {
  const name = poolName(pool);
  const matches = page.matches.filter((m) => m.poolId === pool.poolId);
  const done = matches.filter((m) => m.status === "COMPLETED").length;
  const progress =
    stage.status === "DRAFT"
      ? "Not started"
      : pool.complete
        ? "Complete"
        : `${done} of ${matches.length} Matches done`;
  const expected = pool.qualifierCount && pool.qualifierCount.winners + pool.qualifierCount.losers;
  const doubleElimination = page.format === "DOUBLE_ELIMINATION";

  return (
    <article
      aria-label={name}
      className="relative flex h-full flex-col gap-3 rounded-xl border bg-card p-4 text-card-foreground shadow-sm transition-colors focus-within:ring-[3px] focus-within:ring-ring/50 hover:bg-accent/50"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-semibold">
          {/* The whole card is the link (the ::after covers it); the name is its accessible name. */}
          <Link
            href={poolHref(page.slug, stage, pool)}
            className="outline-none after:absolute after:inset-0 after:rounded-xl"
          >
            {name}
          </Link>
        </h3>
        <span className="text-xs text-muted-foreground">{progress}</span>
      </div>
      {expected !== null && (
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium text-muted-foreground">
            {pool.complete ? "Qualifiers" : "Qualifiers so far"} ({pool.qualifiers.length} of {expected})
          </p>
          {pool.qualifiers.length === 0 ? (
            <p className="text-sm text-muted-foreground">None yet</p>
          ) : (
            <ul className="flex flex-col gap-0.5 text-sm">
              {pool.qualifiers.map((q) => (
                <li key={q.participantId} className="flex items-baseline gap-2">
                  <span className="w-5 text-right text-xs text-muted-foreground tabular-nums">{q.seed}</span>
                  <span className="min-w-0 break-words">{q.entryName}</span>
                  {doubleElimination && (
                    <span className="ml-auto text-xs whitespace-nowrap text-muted-foreground">
                      {q.side === "winners" ? "Winners Bracket" : "Losers Bracket"}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </article>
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
        <p className="text-sm text-muted-foreground">Nobody has been knocked out yet.</p>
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
