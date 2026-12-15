import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { MatchRoundRobinPool } from "@/components/staff/match-round-robin-pool";
import { poolModels, type PoolModel, type RoundRobinData } from "@/components/round-robin/model";
import { DqTag } from "@/components/round-robin/standings";
import { poolHref } from "@/lib/tournament-paths";
import type { PageStage, TournamentPage } from "@/server/tournament-page";
import { isProjectedStage, roundRobinOf } from "@/lib/page-segments";
import { poolName } from "./pool-grid";

// A round robin Stage's Pools as a grid of cards (round-robin spec §7.1): each with its progress, its
// top Standings so far and, when a Bracket follows, its Qualifiers once known. The round robin twin of
// the Bracket's PoolGrid.

/** How many Standings rows a card shows. */
const ROWS_SHOWN = 4;

export function RoundRobinPoolGrid({
  page,
  stage,
  data,
}: {
  page: Pick<TournamentPage, "slug" | "eventSlug">;
  stage: PageStage;
  data: RoundRobinData;
}) {
  const models = poolModels(data);
  return (
    <ul aria-label={`${stage.name} Pools`} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {stage.pools.map((pool) => {
        const model = models.find((m) => m.number === pool.number);
        return (
          <li key={pool.poolId}>
            {model && <PoolCard page={page} stage={stage} pool={pool} model={model} data={data} />}
          </li>
        );
      })}
    </ul>
  );
}

function PoolCard({
  page,
  stage,
  pool,
  model,
  data,
}: {
  page: Pick<TournamentPage, "slug" | "eventSlug">;
  stage: PageStage;
  pool: PageStage["pools"][number];
  model: PoolModel;
  data: RoundRobinData;
}) {
  const name = poolName(pool);
  const started = data.matches.length > 0;
  const progress = !started
    ? "Not started"
    : model.complete
      ? "Complete"
      : `${model.played} of ${model.total} played`;
  const names = new Map(data.participants.map((p) => [p.seed, p]));
  const perPool = data.stage.qualifiersPerPool ?? null;
  const cut = data.cut;
  const goesOn = (row: PoolModel["standings"][number]) =>
    model.complete && perPool !== null && cut !== null && row.position <= perPool && !row.dqFromTournament;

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
      <div className="flex flex-col gap-1">
        <p className="text-xs font-medium text-muted-foreground">
          {!model.anyPlayed ? "In Seed order" : model.complete ? "Standings" : "Standings so far"}
        </p>
        <ol className="flex flex-col gap-0.5 text-sm">
          {model.standings.slice(0, ROWS_SHOWN).map((row) => {
            const p = names.get(row.seed);
            return (
              <li key={row.seed} className="flex items-baseline gap-2">
                <span className="w-5 text-right text-xs text-muted-foreground tabular-nums">
                  {model.anyPlayed ? row.position : row.seed}
                </span>
                <span className="min-w-0 break-words">{p?.entryName ?? `Seed ${row.seed}`}</span>
                {row.dqFromTournament && <DqTag />}
                {goesOn(row) && (
                  <span className="text-xs font-semibold whitespace-nowrap text-success">→ Top {cut}</span>
                )}
                <span className="ml-auto text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                  {row.matchesWon}–{row.matchesLost}
                </span>
              </li>
            );
          })}
        </ol>
        {model.standings.length > ROWS_SHOWN && (
          <p className="text-xs text-muted-foreground">+{model.standings.length - ROWS_SHOWN} more</p>
        )}
      </div>
      {perPool !== null && (
        <p className="text-xs text-muted-foreground">
          {model.complete
            ? `Qualifiers: top ${perPool}`
            : `Top ${perPool} qualify, known once the Pool completes`}
        </p>
      )}
    </article>
  );
}

/** Whether a Stage is a round robin Stage: each Stage is drawn by its own Format (stage-sequences spec §8). */
export const isRoundRobinStage = (_page: unknown, stage: Pick<PageStage, "format">) =>
  stage.format === "ROUND_ROBIN";

/**
 * A round robin Stage's content (round-robin spec §7.1): a Stage with several Pools shows the grid of
 * Pools, a Stage with one Pool shows that Pool's Standings and Matches directly, as a Bracket Stage
 * with one Pool shows its Bracket. Its Matches open the Match panel for staff.
 */
export function RoundRobinStageContent({
  page,
  stage,
}: {
  page: Pick<TournamentPage, "slug" | "eventSlug" | "tournamentId" | "segments" | "blocked">;
  stage: PageStage;
}) {
  const data = roundRobinOf(page, stage);
  if (!data) {
    return (
      <div className="flex flex-col gap-1 text-sm text-muted-foreground">
        <p>The Pools can&apos;t be laid out yet.</p>
        {page.blocked.map((problem) => (
          <p key={problem.code}>{problem.message}</p>
        ))}
      </div>
    );
  }
  const projected = isProjectedStage(page, stage) && (
    <p className="text-sm text-muted-foreground" data-testid="stage-projected">
      <Badge variant="outline">Projected, may change</Badge> Who plays here is known once the Stage before is
      Completed. Until then it&apos;s projected from its Standings, assuming the higher Seed wins every Match.
    </p>
  );
  if (stage.pools.length > 1) {
    return (
      <>
        {projected}
        <RoundRobinPoolGrid page={page} stage={stage} data={data} />
      </>
    );
  }
  return (
    <>
      {projected}
      <MatchRoundRobinPool
        tournamentId={page.tournamentId}
        slug={page.slug}
        data={data}
        pool={1}
        label={stage.name}
      />
    </>
  );
}
