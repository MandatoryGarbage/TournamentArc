import type { Role } from "@tournamentarc/db";
import { LiveIndicator } from "@/components/live/live-indicator";
import { Badge } from "@/components/ui/badge";
import { ProvisionalPool } from "@/components/offline/provisional-pool";
import { StageBoundaryNotice } from "@/components/offline/stage-boundary-notice";
import { MatchBracket } from "@/components/staff/match-bracket";
import { MatchRoundRobinPool } from "@/components/staff/match-round-robin-pool";
import { type NextStage } from "@tournamentarc/shared";
import { bracketOf, isProjectedStage, matchesOfBracket, roundRobinOf } from "@/lib/page-segments";
import { poolName } from "../../pool-grid";
import { isRoundRobinStage, RoundRobinStageContent } from "../../round-robin-pool-grid";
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

/** Whether a Stage starts a segment after the first: its Participants are the Qualifiers of the Stage before (a hand-over). */
function handsOverInto(page: Pick<TournamentPage, "stages">, stageNumber: number): boolean {
  const stage = page.stages.find((s) => s.number === stageNumber);
  const before = page.stages.find((s) => s.number === stageNumber - 1);
  return stage !== undefined && before !== undefined && stage.segment !== before.segment;
}

/**
 * The staff Bracket view (ui-core spec §4, §5.8, §6.4): every Stage's Bracket, a Pool at a time, with
 * tappable Matches and, for Admins, each later Stage's Start button. Organizers see the Stage's status.
 */
export function StaffBracket({
  page,
  role,
  next = null,
  start = startStageAction,
}: {
  page: TournamentPage;
  role: Role;
  /** The next Stage still in Draft: recording a result in one of its Matches starts it. */
  next?: NextStage | null;
  start?: React.ComponentProps<typeof StartStageButton>["action"];
}) {
  if (page.segments.length === 0) {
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
  const unstartedOf = (stageId: string) =>
    next?.status === "ready" && next.stageId === stageId ? next : undefined;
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
                // A Stage after a hand-over is built from the Qualifiers of the Stage before when it starts.
                fromPools={handsOverInto(page, stage.number)}
              />
            )}
          </div>
          {next?.stageId === stage.stageId && (
            <p className="text-sm wrap-anywhere">
              {next.status === "ready"
                ? `${stage.name} hasn't started. Tap a Match to record its result, which starts it.`
                : `No result can be recorded yet. ${next.reason}`}
            </p>
          )}
          {isRoundRobinStage(page, stage) && !roundRobinOf(page, stage) && (
            <RoundRobinStageContent page={page} stage={stage} />
          )}
          {!isRoundRobinStage(page, stage) && !bracketOf(page, stage) && (
            <p className="text-sm text-muted-foreground">
              The Bracket is laid out once the Stage before completes.
            </p>
          )}
          {isProjectedStage(page, stage) && (
            <p className="text-sm text-muted-foreground" data-testid="bracket-projected">
              <Badge variant="outline">Projected, may change</Badge> Who is in it is known once the Stage
              before is Completed. Until then it&apos;s projected from its results so far.
            </p>
          )}
          {stage.pools.map((pool) => (
            <div key={pool.poolId} className="flex flex-col gap-2">
              {stage.pools.length > 1 && <h3 className="font-medium">{poolName(pool)}</h3>}
              <ProvisionalPool poolId={pool.poolId} complete={pool.complete} />
              {isRoundRobinStage(page, stage)
                ? roundRobinOf(page, stage) && (
                    <MatchRoundRobinPool
                      staff
                      unstarted={unstartedOf(stage.stageId)}
                      tournamentId={page.tournamentId}
                      slug={page.slug}
                      data={roundRobinOf(page, stage)!}
                      pool={pool.number}
                      label={stage.pools.length > 1 ? `${stage.name} ${poolName(pool)}` : stage.name}
                    />
                  )
                : bracketOf(page, stage) && (
                    <MatchBracket
                      {...bracketOf(page, stage)!}
                      staff
                      unstarted={unstartedOf(stage.stageId)}
                      tournamentId={page.tournamentId}
                      slug={page.slug}
                      pageMatches={matchesOfBracket(page, bracketOf(page, stage)!)}
                      section={pool.section}
                      label={stage.pools.length > 1 ? `${stage.name} ${poolName(pool)}` : stage.name}
                    />
                  )}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
