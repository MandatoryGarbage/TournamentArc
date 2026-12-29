"use client";

import type { MatchPanelMatch, MatchPanelParticipant } from "@tournamentarc/shared";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScoreInput } from "@/app/t/[tournament]/manage/queue/score-input";
import { SaveStatus } from "@/components/save-status";
import { useOfflineReporting } from "@/components/offline/offline-reporting";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Panel,
  PanelActions,
  PanelBody,
  PanelDescription,
  PanelHeader,
  PanelInactiveProvider,
  PanelTitle,
  useIsDesktop,
} from "@/components/ui/panel";
import { isSyntheticMatchId } from "@/lib/offline/engine-state";
import { panelMatchFromSnapshot, type LocalPanelMatch } from "@/lib/offline/overlay";
import type { ActionResult } from "@/lib/operations/result";
import { DEFAULT_TIMEOUT_MS, useOperation } from "@/lib/operations/use-operation";
import { CorrectResult } from "./correct-result";
import { isReset, isStale, MatchChangedNotice, mayBeGone, useFreshMatch } from "./match-changed";
import { outcomeOf, WinnerBlock } from "./outcome";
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
   * Shows a Participant inside this panel instead, on desktop (spec §6.4): one dialog, whose Back
   * returns to the Match as it was left, Score entered and all. It's given the Participant's id and
   * what Back does. Without it, or on a phone, tapping a name calls `onParticipantSelect`.
   */
  renderParticipant?: (participantId: string, onBack: () => void) => ReactNode;
  /**
   * Overrides what "Correct result" does for a Completed Match. Without it the panel offers the
   * corrections flow itself (correct-result.tsx), so no screen needs to pass it.
   */
  onCorrectResult?: (match: MatchPanelMatch) => void;
  /**
   * The Match's version on the screen behind the panel, which live updates keep current. When it's
   * ahead of the version the panel loaded (or `"gone"`: the Match left the list it was opened from), someone else changed the Match and the panel says so
   * (spec §6.7). Without it only a rejected save notices.
   */
  liveVersion?: number | "gone";
}

const statusLabel = {
  PENDING: "Pending",
  READY: "Ready",
  IN_PROGRESS: "In Progress",
  COMPLETED: "Completed",
} as const;

/**
 * The Match panel (ui-core spec §6.4), which any staff screen opens by Match id: a bottom sheet on a
 * phone, a centered dialog on desktop. It reads the Match itself, shows the winner of a Completed
 * Match first and biggest, then the status, First To and both Participants with their Seeds, and offers what the status allows: Call/Uncall, report
 * a Score and DQ either Participant while Ready or In Progress, and Correct result once Completed.
 */
export function MatchPanel({ matchId, onClose, ...rest }: MatchPanelProps) {
  return (
    <Panel open={matchId !== null} onClose={onClose}>
      {matchId !== null && <MatchOrParticipant key={matchId} matchId={matchId} {...rest} />}
    </Panel>
  );
}

/**
 * The Match, or on desktop a Participant opened from it. The Match stays mounted underneath, hidden,
 * so Back finds it as it was left.
 */
function MatchOrParticipant({
  renderParticipant,
  onParticipantSelect,
  ...rest
}: Omit<MatchPanelProps, "matchId" | "onClose"> & { matchId: string }) {
  const desktop = useIsDesktop();
  const [participantId, setParticipantId] = useState<string | null>(null);
  /** The name that opened the Participant, which gets focus back once the Match shows again. */
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (participantId !== null || !opener.current) return;
    opener.current.focus();
    opener.current = null;
  }, [participantId]);

  const select = onParticipantSelect
    ? (id: string, from: HTMLElement) => {
        if (desktop && renderParticipant) {
          opener.current = from;
          setParticipantId(id);
        } else {
          onParticipantSelect(id);
        }
      }
    : undefined;
  const back = () => setParticipantId(null);

  const showing = participantId !== null && renderParticipant;
  return (
    <>
      {showing && renderParticipant(participantId, back)}
      <PanelInactiveProvider value={!!showing}>
        <div hidden={!!showing}>
          <MatchLoader {...rest} onParticipantSelect={select} />
        </div>
      </PanelInactiveProvider>
    </>
  );
}

type Loaded =
  | { status: "loading" }
  | { status: "reset" }
  | { status: "failed"; message: string }
  | { status: "ready"; match: LocalPanelMatch };

/** What a panel left open on a deleted Match shows. */
function ResetNotice() {
  return (
    <PanelHeader>
      <PanelTitle>This Tournament was reset</PanelTitle>
      <PanelDescription>This Match and its result no longer exist.</PanelDescription>
    </PanelHeader>
  );
}

type SelectParticipant = (participantId: string, from: HTMLElement) => void;

function MatchLoader({
  tournamentId,
  slug,
  matchId,
  onParticipantSelect,
  onCorrectResult,
  liveVersion,
}: Omit<MatchPanelProps, "matchId" | "onClose" | "onParticipantSelect" | "renderParticipant"> & {
  matchId: string;
  onParticipantSelect?: SelectParticipant;
}) {
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const latest = useRef(0);

  // Offline reporting (ui-core §6.9): a Match that Queued reports touch, or made Ready, doesn't
  // exist on the server in that state, and with no connection nothing loads from it. Either way the
  // panel is built from the snapshot and the projection instead.
  const offline = useOfflineReporting();
  const snapshot = offline?.snapshot ?? null;
  const projection = offline?.projection ?? null;
  const local = useMemo(
    () => (snapshot && projection ? panelMatchFromSnapshot(snapshot, projection, matchId) : null),
    [snapshot, projection, matchId],
  );
  const preferLocal =
    local !== null &&
    offline !== null &&
    (isSyntheticMatchId(matchId) ||
      offline.projection!.provisionalMatchIds.has(matchId) ||
      offline.connection === "offline" ||
      offline.connection === "reconnecting");
  const localRef = useRef({ local, preferLocal });
  useEffect(() => {
    localRef.current = { local, preferLocal };
  });

  const load = useCallback(async () => {
    if (localRef.current.preferLocal) return;
    const mine = ++latest.current;
    // The device went offline between the check and the answer: show the snapshot's Match.
    const fallBack = () => {
      const { local: copy } = localRef.current;
      setLoaded(
        copy ? { status: "ready", match: copy } : { status: "failed", message: "Couldn't load this Match." },
      );
    };
    let result: ActionResult<MatchPanelMatch>;
    try {
      result = await loadMatchPanelAction({ tournamentId, matchId });
    } catch {
      if (mine === latest.current) fallBack();
      return;
    }
    if (mine !== latest.current) return;
    if (result.ok) setLoaded({ status: "ready", match: result.value });
    else if (result.error.kind === "NetworkError" || result.error.kind === "TimeoutError") fallBack();
    else if (isReset(result.error)) setLoaded({ status: "reset" });
    else setLoaded({ status: "failed", message: "Couldn't load this Match." });
  }, [tournamentId, matchId]);

  useEffect(() => {
    // Fetching, then setting state when the answer arrives: the effect only starts the request.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, preferLocal]);

  const shown: Loaded = preferLocal && local ? { status: "ready", match: local } : loaded;

  if (shown.status === "reset") return <ResetNotice />;

  if (shown.status !== "ready") {
    return (
      <>
        <PanelHeader>
          <PanelTitle>Match</PanelTitle>
          <PanelDescription>{shown.status === "loading" ? "Loading…" : shown.message}</PanelDescription>
        </PanelHeader>
        {shown.status === "failed" && (
          <PanelBody>
            <Button type="button" variant="outline" className="h-12" onClick={() => void load()}>
              Retry
            </Button>
          </PanelBody>
        )}
      </>
    );
  }

  return (
    <MatchDetails
      match={shown.match}
      tournamentId={tournamentId}
      slug={slug}
      reload={load}
      liveVersion={liveVersion}
      onParticipantSelect={onParticipantSelect}
      onCorrectResult={onCorrectResult}
    />
  );
}

const isOpen = (m: Pick<MatchPanelMatch, "status">) => m.status === "READY" || m.status === "IN_PROGRESS";

function MatchDetails({
  match: loadedMatch,
  tournamentId,
  slug,
  reload,
  liveVersion,
  onParticipantSelect,
  onCorrectResult,
}: {
  match: LocalPanelMatch;
  tournamentId: string;
  slug: string;
  reload: () => Promise<void>;
  liveVersion?: number | "gone";
  onParticipantSelect?: SelectParticipant;
  onCorrectResult?: (match: MatchPanelMatch) => void;
}) {
  const [dqTarget, setDqTarget] = useState<MatchPanelParticipant | null>(null);
  /** A Score entered before the Match turned out to be reported, now offered as a correction. */
  const [correcting, setCorrecting] = useState<{ scoreA: number; scoreB: number; preview?: boolean } | null>(
    null,
  );
  /** The Organizer's own save is being confirmed and reloaded: it changes the Match too, so it's no news. */
  const [own, setOwn] = useState(false);
  const onSaved = () => {
    setDqTarget(null);
    setCorrecting(null);
    setOwn(true);
    void reload().finally(() => setOwn(false));
  };
  const call = useOperation(callMatchPanelAction, { onSaved });
  const uncall = useOperation(uncallMatchPanelAction, { onSaved });

  // Inside `manage`, a result or DQ goes through offline reporting (ui-core §6.9): sent, or Queued
  // when there's no connection or the queue isn't empty. A Queued one isn't confirmed, so it never
  // shows as "Reported"/"DQ recorded": the Match shows as Provisional instead. Everything else here
  // (Call, Uncall, corrections) stays online-only.
  const offline = useOfflineReporting();
  const submit = offline?.submitReport;
  const [queued, setQueued] = useState<{ report: boolean; dq: boolean }>({ report: false, dq: false });
  const reportAction = useMemo(
    () =>
      submit
        ? async (input: Parameters<typeof reportResultPanelAction>[0]): Promise<ActionResult<void>> => {
            const outcome = await submit({
              matchId: input.matchId,
              version: input.version,
              result: { outcome: "PLAYED", scoreA: input.scoreA, scoreB: input.scoreB },
            });
            setQueued((q) => ({ ...q, report: outcome.kind === "queued" }));
            return outcome.kind === "rejected"
              ? { ok: false, error: outcome.error }
              : { ok: true, value: undefined };
          }
        : reportResultPanelAction,
    [submit],
  );
  const dqAction = useMemo(
    () =>
      submit
        ? async (input: Parameters<typeof dqInMatchPanelAction>[0]): Promise<ActionResult<void>> => {
            const outcome = await submit({
              matchId: input.matchId,
              version: input.version,
              result: { outcome: "DQ", dqParticipantId: input.dqParticipantId },
            });
            setQueued((q) => ({ ...q, dq: outcome.kind === "queued" }));
            return outcome.kind === "rejected"
              ? { ok: false, error: outcome.error }
              : { ok: true, value: undefined };
          }
        : dqInMatchPanelAction,
    [submit],
  );
  // The store's own 15s timeout comes first and queues; this one is only the backstop.
  const timeoutMs = submit ? DEFAULT_TIMEOUT_MS + 5_000 : DEFAULT_TIMEOUT_MS;
  const report = useOperation(reportAction, { onSaved, timeoutMs });
  const dq = useOperation(dqAction, { onSaved, timeoutMs });
  const onCorrectionSaved = () => {
    offline?.correctionSaved(loadedMatch.matchId);
    onSaved();
  };
  const provisional = loadedMatch.provisional;
  // Ready only because of Queued reports on this device: the server still has it Pending.
  const provisionalReady =
    !provisional &&
    loadedMatch.status === "READY" &&
    (offline?.projection?.provisionalMatchIds.has(loadedMatch.matchId) ?? false);
  const busy = call.saving || uncall.saving || report.saving || dq.saving;

  // The Match changed under the Organizer (spec §6.7): the screen's live version moved ahead of the
  // one loaded, or the server rejected a save as stale. Either way look at it as it is now.
  const { fresh, reset, check } = useFreshMatch({
    tournamentId,
    matchId: loadedMatch.matchId,
    resetCount: loadedMatch.resetCount,
    trigger:
      liveVersion === "gone" || (liveVersion !== undefined && liveVersion > loadedMatch.version)
        ? liveVersion
        : null,
    paused: busy || own,
  });
  const ops = [call, uncall, report, dq];
  const stale = ops.some((op) => op.state.status === "failed" && isStale(op.state.error));
  useEffect(() => {
    if (!stale) return;
    for (const op of ops) op.reset();
    void check();
    // `ops` is rebuilt every render; `stale` is what changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stale, check]);

  const gone = ops.some((op) => op.state.status === "failed" && mayBeGone(op.state.error));
  useEffect(() => {
    if (gone) void check();
  }, [gone, check]);

  const changed = fresh && fresh.version > loadedMatch.version ? fresh : null;
  // Someone else completed a Match this panel still had open: keep what was entered, offer to correct.
  const reported = changed !== null && isOpen(loadedMatch) && changed.status === "COMPLETED";
  const match = changed ?? loadedMatch;

  const { participantA: a, participantB: b } = match;
  // The winner leads the panel (#311). While someone else's change is being shown, the notice for it
  // says who won; while a correction waits for Confirm, its new winner is the only big one.
  const [previewing, setPreviewing] = useState(false);
  const outcome = match.status === "COMPLETED" && match.result ? outcomeOf(match.result, a, b) : null;
  const headline = !changed && !previewing ? outcome : null;
  // Reporting happens further down, so bring the winner into view when the Match turns Completed.
  const winnerRef = useRef<HTMLDivElement>(null);
  const completed = loadedMatch.status === "COMPLETED";
  const wasCompleted = useRef(completed);
  useEffect(() => {
    if (completed && !wasCompleted.current) winnerRef.current?.scrollIntoView?.({ block: "nearest" });
    wasCompleted.current = completed;
  }, [completed]);
  const base = { tournamentId, slug, matchId: match.matchId, version: match.version };
  const open = isOpen(match);
  const inProgress = match.status === "IN_PROGRESS";
  const calling = inProgress ? uncall : call;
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
        onClick={(e) => onParticipantSelect(p.participantId, e.currentTarget)}
        className="flex min-h-12 w-full min-w-0 items-center gap-2 rounded-md text-left underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        {label}
      </button>
    ) : (
      <span className="flex min-h-12 min-w-0 items-center gap-2">{label}</span>
    );
  };

  if (reset) return <ResetNotice />;

  return (
    <>
      <PanelHeader>
        <PanelTitle
          className="flex flex-wrap items-center gap-2 pr-8 wrap-anywhere"
          data-provisional={provisional ? "reported" : undefined}
        >
          {a?.entryName ?? "TBD"} vs {b?.entryName ?? "TBD"}
          {inProgress && <Badge>On now</Badge>}
        </PanelTitle>
        <PanelDescription>
          {match.stageName} · {match.poolLabel ?? `Pool ${match.poolNumber}`} · {match.roundName}
        </PanelDescription>
      </PanelHeader>

      <PanelBody>
        {changed && (
          <div className="space-y-3">
            <MatchChangedNotice match={changed} reported={reported} correcting={correcting !== null} />
            <PanelActions>
              <Button type="button" variant="outline" className="h-12" onClick={() => void reload()}>
                {reported ? "Cancel" : "Dismiss"}
              </Button>
            </PanelActions>
          </div>
        )}
        {/* Always here, so a screen reader announces the winner when it arrives. */}
        <div ref={winnerRef} role="status" aria-label="Winner" className="empty:absolute">
          {headline && (
            <WinnerBlock label={provisional ? "Winner · Not sent" : "Winner"} outcome={headline} />
          )}
        </div>
        {provisional && (
          <p
            role="status"
            data-provisional="reported"
            data-queue-status={provisional.status}
            className="provisional-surface rounded-md border p-3 text-sm"
          >
            <strong className="mr-1 rounded-full border bg-background px-2 py-0.5 text-xs">Not sent.</strong>{" "}
            This result is queued on this device until you&apos;re back online.
          </p>
        )}
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm wrap-anywhere">
          <dt className="text-muted-foreground">Status</dt>
          {provisionalReady ? (
            <dd data-provisional="ready" className="provisional-surface w-fit rounded-md border px-1.5">
              Ready once the unsent reports are sent
            </dd>
          ) : (
            <dd>{statusLabel[match.status]}</dd>
          )}
          <dt className="text-muted-foreground">First To</dt>
          <dd>{match.firstTo}</dd>
          {outcome && previewing && (
            <>
              <dt className="text-muted-foreground">Result</dt>
              <dd>
                {outcome.winner} won {outcome.dq ? `(${outcome.loser} DQ'd)` : outcome.score}
              </dd>
            </>
          )}
        </dl>

        <div className="space-y-1">
          {participant(a)}
          {participant(b)}
        </div>

        {open && both && !provisional && !provisionalReady && (
          <div>
            <PanelActions>
              <Button
                type="button"
                variant={inProgress ? "outline" : "secondary"}
                disabled={busy}
                onClick={() => void calling.run(base)}
                className="h-12 md:min-w-32"
              >
                {inProgress ? "Uncall" : "Call"}
              </Button>
            </PanelActions>
            <SaveStatus state={calling.state} onRetry={calling.retry} className="mt-2" />
          </div>
        )}

        {(open || reported) && both && (
          <div className="space-y-2 border-t pt-4">
            <h3 className="text-sm font-medium">Report result</h3>
            <ScoreInput
              names={[both[0].entryName, both[1].entryName]}
              firstTo={match.firstTo}
              saving={busy || correcting !== null}
              keyboard
              enterLabel={reported ? "review" : "report"}
              submitLabel={reported ? "Correct instead?" : offline?.wouldQueue ? "Queue report" : undefined}
              onSubmit={(score, via) =>
                reported
                  ? setCorrecting({ ...score, preview: via.keyboard })
                  : void report.run({ ...base, ...score })
              }
            />
            <SaveStatus
              state={queued.report && report.state.status === "saved" ? { status: "idle" } : report.state}
              onRetry={report.retry}
              savedLabel="Reported"
            />
          </div>
        )}

        {reported && correcting && (
          <CorrectResult
            match={match}
            tournamentId={tournamentId}
            slug={slug}
            proposed={correcting}
            onClose={() => setCorrecting(null)}
            onStale={() => void check()}
            onCorrected={onCorrectionSaved}
          />
        )}

        {open && both && (
          <>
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
                  <PanelActions>
                    <Button
                      type="button"
                      variant="destructive"
                      className="h-12 whitespace-normal"
                      disabled={busy}
                      onClick={() => void dq.run({ ...base, dqParticipantId: dqTarget.participantId })}
                    >
                      {offline?.wouldQueue ? "Queue DQ of" : "Confirm DQ"} {dqTarget.entryName}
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
                  </PanelActions>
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
              <SaveStatus
                state={queued.dq && dq.state.status === "saved" ? { status: "idle" } : dq.state}
                onRetry={dq.retry}
                savedLabel="DQ recorded"
              />
            </div>
          </>
        )}

        {match.status === "COMPLETED" &&
          !reported &&
          !provisional &&
          (onCorrectResult ? (
            <PanelActions>
              <Button type="button" variant="outline" className="h-12" onClick={() => onCorrectResult(match)}>
                Correct result
              </Button>
            </PanelActions>
          ) : (
            <CorrectResult
              match={match}
              tournamentId={tournamentId}
              slug={slug}
              onCorrected={onCorrectionSaved}
              onStale={() => void check()}
              onPreviewChange={setPreviewing}
            />
          ))}
      </PanelBody>
    </>
  );
}

function opponent(both: readonly [MatchPanelParticipant, MatchPanelParticipant], p: MatchPanelParticipant) {
  return both[0].participantId === p.participantId ? both[1] : both[0];
}
