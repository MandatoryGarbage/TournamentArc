import type { Role } from "@tournamentarc/db";
import { LiveIndicator } from "@/components/live/live-indicator";
import { Badge } from "@/components/ui/badge";
import { ProvisionalPool } from "@/components/offline/provisional-pool";
import { StageBoundaryNotice } from "@/components/offline/stage-boundary-notice";
import { MatchBracket } from "@/components/staff/match-bracket";
import { poolName } from "../../pool-grid";
import { statusNames } from "../../tournament-view";
import type { TournamentPage } from "@/server/tournament-page";
import { startStageAction } from "./actions";
import { StartStageButton } from "./start-stage-button";

/** Whether `stage` can be started from this view: a later Stage, in Draft, once the one before it is Completed. */
export function canStartStage(page: Pick<TournamentPage, "stages">, stageNumber: number): boolean {
  const stage = page.stages.find((s) => s.number === stageNumber);
  const previous = page.stages.find((s) => s.number === stageNumber - 1);
  return stage?.status === "DRAFT" && previous?.status === "COMPLETED";
}

/**
 * The staff Bracket view (ui-core spec §4, §5.8, §6.4): every Stage's Bracket, a Pool at a time, with
 * tappable Matches and, for Admins, each later Stage's Start button. Organizers see the Stage's status.
 */
export function StaffBracket({
  page,
  role,
  start = startStageAction,
}: {
  page: TournamentPage;
  role: Role;
  start?: React.ComponentProps<typeof StartStageButton>["action"];
}) {
  if (!page.bracket) {
    return (
      <div className="flex flex-col gap-1 text-sm text-muted-foreground">
        <LiveIndicator className="self-start" />
        <p>The Bracket can&apos;t be laid out yet.</p>
        {page.blocked.map((problem) => (
          <p key={problem.code}>{problem.message}</p>
        ))}
      </div>
    );
  }
  const bracket = page.bracket;
  return (
    // `data-staff-bracket` widens the staff area (manage/layout.tsx).
    <div data-staff-bracket className="flex flex-col gap-8">
      <LiveIndicator className="self-start" />
      <StageBoundaryNotice />
      {page.stages.map((stage) => (
        <section key={stage.stageId} aria-label={stage.name} className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-lg font-semibold">{stage.name}</h2>
            <Badge variant="secondary">
              <span className="sr-only">Stage status: </span>
              {statusNames[stage.status]}
            </Badge>
            {role === "ADMIN" && canStartStage(page, stage.number) && (
              <StartStageButton
                tournamentId={page.tournamentId}
                slug={page.slug}
                stageId={stage.stageId}
                stageName={stage.name}
                action={start}
              />
            )}
          </div>
          {stage.pools.map((pool) => (
            <div key={pool.poolId} className="flex flex-col gap-2">
              {stage.pools.length > 1 && <h3 className="font-medium">{poolName(pool)}</h3>}
              <ProvisionalPool poolId={pool.poolId} complete={pool.complete} />
              <MatchBracket
                {...bracket}
                staff
                tournamentId={page.tournamentId}
                slug={page.slug}
                pageMatches={page.matches}
                section={pool.section}
                label={stage.pools.length > 1 ? `${stage.name} ${poolName(pool)}` : stage.name}
              />
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
