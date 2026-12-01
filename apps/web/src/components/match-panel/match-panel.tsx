"use client";

import type { MatchPanelMatch, MatchPanelParticipant } from "@tournamentarc/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { ScoreInput } from "@/app/t/[tournament]/manage/queue/score-input";
import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import { CorrectResult } from "./correct-result";
import {
  callMatchPanelAction,
  dqInMatchPanelAction,
  loadMatchPanelAction,
  reportResultPanelAction,
  uncallMatchPanelAction,
} from "./actions";

export interface MatchPanelProps {
  tournamentId: string;
  slug: string;
  /** The Match to show. `null` keeps the panel closed, so a screen opens it by setting this. */
  matchId: string | null;
  onClose: () => void;
  /**
   * What tapping a Participant's name does. The Participant panel (#62) plugs in here. Without it
   * the names are plain text.
   */
  onParticipantSelect?: (participantId: string) => void;
  /**
   * Overrides what "Correct result" does for a Completed Match. Without it the panel offers the
   * corrections flow itself (correct-result.tsx), so no screen needs to pass it.
   */
  onCorrectResult?: (match: MatchPanelMatch) => void;
}

const statusLabel = {
  PENDING: "Pending",
  READY: "Ready",
  IN_PROGRESS: "In Progress",
  COMPLETED: "Completed",
} as const;

/** "Round 2", "Losers Round 3", "Grand Finals": where the Match sits in its Bracket. */
function roundLabel(m: Pick<MatchPanelMatch, "side" | "round">): string {
  if (m.side === "GRAND_FINALS") return "Grand Finals";
  return `${m.side === "LOSERS" ? "Losers Round" : "Round"} ${m.round}`;
}

/**
 * The Match panel (ui-core spec §6.4): a bottom sheet any staff screen opens by Match id. It reads
 * the Match itself, shows both Participants with their Seeds, the status, First To and the result,
 * and offers what the status allows: Call/Uncall, report a Score and DQ either Participant while
 * Ready or In Progress, and Correct result once Completed.
 */
export function MatchPanel({ matchId, onClose, ...rest }: MatchPanelProps) {
  return (
    <Sheet open={matchId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto">
        {matchId !== null && <PanelBody key={matchId} matchId={matchId} {...rest} />}
      </SheetContent>
    </Sheet>
  );
}

type Loaded =
  { status: "loading" } | { status: "failed"; message: string } | { status: "ready"; match: MatchPanelMatch };

function PanelBody({
  tournamentId,
  slug,
  matchId,
  onParticipantSelect,
  onCorrectResult,
}: Omit<MatchPanelProps, "matchId" | "onClose"> & { matchId: string }) {
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    let result: ActionResult<MatchPanelMatch>;
    try {
      result = await loadMatchPanelAction({ tournamentId, matchId });
    } catch {
      if (mine === latest.current) setLoaded({ status: "failed", message: "Couldn't load this Match." });
      return;
    }
    if (mine !== latest.current) return;
    setLoaded(
      result.ok
        ? { status: "ready", match: result.value }
        : { status: "failed", message: "Couldn't load this Match." },
    );
  }, [tournamentId, matchId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loaded.status !== "ready") {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Match</SheetTitle>
          <SheetDescription>{loaded.status === "loading" ? "Loading…" : loaded.message}</SheetDescription>
        </SheetHeader>
        {loaded.status === "failed" && (
          <div className="px-4 pb-4">
            <Button type="button" variant="outline" className="h-12" onClick={() => void load()}>
              Retry
            </Button>
          </div>
        )}
      </>
    );
  }

  return (
    <MatchDetails
      match={loaded.match}
      tournamentId={tournamentId}
      slug={slug}
      reload={load}
      onParticipantSelect={onParticipantSelect}
      onCorrectResult={onCorrectResult}
    />
  );
}

function MatchDetails({
  match,
  tournamentId,
  slug,
  reload,
  onParticipantSelect,
  onCorrectResult,
}: {
  match: MatchPanelMatch;
  tournamentId: string;
  slug: string;
  reload: () => Promise<void>;
  onParticipantSelect?: (participantId: string) => void;
  onCorrectResult?: (match: MatchPanelMatch) => void;
}) {
  const [dqTarget, setDqTarget] = useState<MatchPanelParticipant | null>(null);
  const base = { tournamentId, slug, matchId: match.matchId, version: match.version };
  const onSaved = () => {
    setDqTarget(null);
    void reload();
  };
  const call = useOperation(callMatchPanelAction, { onSaved });
  const uncall = useOperation(uncallMatchPanelAction, { onSaved });
  const report = useOperation(reportResultPanelAction, { onSaved });
  const dq = useOperation(dqInMatchPanelAction, { onSaved });

  const { participantA: a, participantB: b } = match;
  const open = match.status === "READY" || match.status === "IN_PROGRESS";
  const inProgress = match.status === "IN_PROGRESS";
  const calling = inProgress ? uncall : call;
  const busy = call.saving || uncall.saving || report.saving || dq.saving;
  const both = a && b ? ([a, b] as const) : null;

  const participant = (p: MatchPanelParticipant | null) => {
    if (!p) return <span className="flex min-h-12 items-center text-muted-foreground">To be decided</span>;
    const label = (
      <>
        <span className="min-w-0 truncate font-medium">{p.entryName}</span>
        {p.seed !== null && <span className="shrink-0 text-sm text-muted-foreground">Seed {p.seed}</span>}
      </>
    );
    return onParticipantSelect ? (
      <button
        type="button"
        aria-label={`Open ${p.entryName}`}
        onClick={() => onParticipantSelect(p.participantId)}
        className="flex min-h-12 w-full min-w-0 items-center gap-2 rounded-md text-left underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        {label}
      </button>
    ) : (
      <span className="flex min-h-12 min-w-0 items-center gap-2">{label}</span>
    );
  };

  return (
    <>
      <SheetHeader>
        <SheetTitle className="flex flex-wrap items-center gap-2 pr-8">
          {a?.entryName ?? "TBD"} vs {b?.entryName ?? "TBD"}
          {inProgress && <Badge>On now</Badge>}
        </SheetTitle>
        <SheetDescription>
          {match.stageName} · {match.poolLabel ?? `Pool ${match.poolNumber}`} · {roundLabel(match)}
        </SheetDescription>
      </SheetHeader>

      <div className="space-y-4 px-4 pb-6">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Status</dt>
          <dd>{statusLabel[match.status]}</dd>
          <dt className="text-muted-foreground">First To</dt>
          <dd>{match.firstTo}</dd>
          {match.result && (
            <>
              <dt className="text-muted-foreground">Result</dt>
              <dd>{resultText(match, a, b)}</dd>
            </>
          )}
        </dl>

        <div className="space-y-1">
          {participant(a)}
          {participant(b)}
        </div>

        {open && both && (
          <>
            <div>
              <Button
                type="button"
                variant={inProgress ? "outline" : "secondary"}
                disabled={busy}
                onClick={() => void calling.run(base)}
                className="h-12 w-full"
              >
                {inProgress ? "Uncall" : "Call"}
              </Button>
              <SaveStatus state={calling.state} onRetry={calling.retry} className="mt-2" />
            </div>

            <div className="space-y-2 border-t pt-4">
              <h3 className="text-sm font-medium">Report result</h3>
              <ScoreInput
                names={[both[0].entryName, both[1].entryName]}
                firstTo={match.firstTo}
                saving={busy}
                onSubmit={(score) => void report.run({ ...base, ...score })}
              />
              <SaveStatus state={report.state} onRetry={report.retry} savedLabel="Reported" />
            </div>

            <div className="space-y-2 border-t pt-4">
              <h3 className="text-sm font-medium">DQ in this Match</h3>
              {dqTarget ? (
                <div
                  role="alertdialog"
                  aria-label={`Confirm DQ of ${dqTarget.entryName}`}
                  className="space-y-3 rounded-lg border border-destructive/50 p-3"
                >
                  <p className="text-sm">
                    DQ <strong>{dqTarget.entryName}</strong>? They lose this Match as a DQ and{" "}
                    {opponent(both, dqTarget).entryName} wins.
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <Button
                      type="button"
                      variant="destructive"
                      className="h-12 whitespace-normal"
                      disabled={busy}
                      onClick={() => void dq.run({ ...base, dqParticipantId: dqTarget.participantId })}
                    >
                      Confirm DQ {dqTarget.entryName}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-12"
                      disabled={busy}
                      onClick={() => setDqTarget(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {both.map((p) => (
                    <Button
                      key={p.participantId}
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => setDqTarget(p)}
                      className="h-12 whitespace-normal text-destructive"
                    >
                      DQ {p.entryName}
                    </Button>
                  ))}
                </div>
              )}
              <SaveStatus state={dq.state} onRetry={dq.retry} savedLabel="DQ recorded" />
            </div>
          </>
        )}

        {match.status === "COMPLETED" &&
          (onCorrectResult ? (
            <Button
              type="button"
              variant="outline"
              className="h-12 w-full"
              onClick={() => onCorrectResult(match)}
            >
              Correct result
            </Button>
          ) : (
            <CorrectResult match={match} tournamentId={tournamentId} slug={slug} onCorrected={onSaved} />
          ))}
      </div>
    </>
  );
}

function opponent(both: readonly [MatchPanelParticipant, MatchPanelParticipant], p: MatchPanelParticipant) {
  return both[0].participantId === p.participantId ? both[1] : both[0];
}

function resultText(
  match: MatchPanelMatch,
  a: MatchPanelParticipant | null,
  b: MatchPanelParticipant | null,
) {
  const result = match.result;
  if (!result) return "";
  const winner = result.winnerId === a?.participantId ? a : b;
  if (result.outcome === "DQ") {
    const dqd = result.dqParticipantId === a?.participantId ? a : b;
    return `${dqd?.entryName ?? "A Participant"} DQ'd, ${winner?.entryName ?? "the opponent"} wins`;
  }
  return `${a?.entryName ?? "TBD"} ${result.scoreA}–${result.scoreB} ${b?.entryName ?? "TBD"}, ${winner?.entryName ?? "the winner"} wins`;
}
