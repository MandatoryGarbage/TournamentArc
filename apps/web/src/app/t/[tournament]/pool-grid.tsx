import Link from "next/link";
import { bracketOf } from "@/lib/page-segments";
import { poolHref } from "@/lib/tournament-paths";
import type { PagePool, PageStage, TournamentPage } from "@/server/tournament-page";

// A Stage's Pools as a grid of cards, each with its progress and Qualifiers so far (ui-core spec
// §7.1). Shared by the Tournament page and the Stage page.

/** A Pool's name: its label, or else "Pool N". */
export const poolName = (pool: Pick<PagePool, "label" | "number">) => pool.label ?? `Pool ${pool.number}`;

/** A Stage's Pool grid: each card links to the Pool's page. */
export function PoolGrid({ page, stage }: { page: TournamentPage; stage: PageStage }) {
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

function PoolCard({ page, stage, pool }: { page: TournamentPage; stage: PageStage; pool: PagePool }) {
  const name = poolName(pool);
  const matches = page.matches.filter((m) => m.poolId === pool.poolId);
  const cut = bracketOf(page, stage)?.handOverCut;
  const done = matches.filter((m) => m.status === "COMPLETED").length;
  const progress =
    stage.status === "DRAFT"
      ? "Not started"
      : pool.complete
        ? "Complete"
        : `${done} of ${matches.length} Matches done`;
  const expected = pool.qualifierCount && pool.qualifierCount.winners + pool.qualifierCount.losers;
  const doubleElimination = stage.format === "DOUBLE_ELIMINATION";

  return (
    <article
      aria-label={name}
      className="relative flex h-full flex-col gap-3 rounded-xl border bg-card p-4 text-card-foreground shadow-sm transition-colors focus-within:ring-[3px] focus-within:ring-ring/50 hover:bg-accent/50"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-semibold">
          {/* The whole card is the link (the ::after covers it); the name is its accessible name. */}
          <Link
            href={poolHref(page, stage.slug, pool)}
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
            {cut !== undefined &&
              stage.number === page.stages.findLast((s) => s.segment === stage.segment)?.number && (
                <span className="ml-1 font-semibold text-success">→ Top {cut}</span>
              )}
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
