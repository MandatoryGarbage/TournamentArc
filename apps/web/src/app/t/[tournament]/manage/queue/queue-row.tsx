"use client";

import { ChevronDownIcon, ExternalLinkIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CorrectResult } from "@/components/match-panel/correct-result";
import { isStale, MatchChangedNotice, useFreshMatch } from "@/components/match-panel/match-changed";
import { SaveStatus } from "@/components/save-status";
import { useOfflineReporting } from "@/components/offline/offline-reporting";
import { resultText } from "@/components/offline/queue-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { elapsedLabel } from "@/lib/matches/score";
import type { QueueRowData } from "@/lib/offline/overlay";
import type { ActionResult } from "@/lib/operations/result";
import { DEFAULT_TIMEOUT_MS, useOperation } from "@/lib/operations/use-operation";
import { cn } from "@/lib/utils";
import { callMatchAction, reportResultAction, uncallMatchAction } from "./actions";
import { ScoreInput } from "./score-input";

export interface QueueRowProps {
  row: QueueRowData;
  tournamentId: string;
  slug: string;
  /** Epoch ms "now", for the time since called. */
  now: number;
  /** Opens the full Match panel (#59). Without it the control is disabled. */
  onOpenMatchPanel?: (matchId: string) => void;
  /** The Match just became Ready: it slides in and is marked "new". */
  isNew?: boolean;
  /** The Organizer acted on the row, so its "new" mark can go. */
  onTouched?: (matchId: string) => void;
  /** Whether the row is expanded to report a Score. Without it the row keeps this itself. */
  open?: boolean;
  onOpenChange?: (matchId: string, open: boolean) => void;
  /**
   * The Match has left the queue (someone reported it) but the Organizer had the row open, so it is
   * kept, with what they entered, until they correct the result or cancel (spec §6.7).
   */
  gone?: boolean;
}

export function QueueRow({
  row,
  tournamentId,
  slug,
  now,
  onOpenMatchPanel,
  isNew,
  onTouched,
  open: controlledOpen,
  onOpenChange,
  gone = false,
}: QueueRowProps) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = (next: boolean) => {
    setOwnOpen(next);
    onOpenChange?.(row.matchId, next);
  };
  /** A Score entered before the Match turned out to be reported, now offered as a correction. */
  const [correcting, setCorrecting] = useState<{ scoreA: number; scoreB: number; preview?: boolean } | null>(
    null,
  );
  const base = { tournamentId, slug, matchId: row.matchId, version: row.version };
  const call = useOperation(callMatchAction);
  const uncall = useOperation(uncallMatchAction);
  // The row leaves the queue once the refresh lands, so closing is only a courtesy.
  //
  // Inside `manage`, a report goes through offline reporting (ui-core §6.9): sent, or Queued when
  // there's no connection or the queue isn't empty. A Queued report isn't confirmed, so it never
  // shows as "Reported": the row closes and draws as Provisional.
  const offline = useOfflineReporting();
  const submit = offline?.submitReport;
  const [queued, setQueued] = useState(false);
  const reportAction = useMemo(
    () =>
      submit
        ? async (input: Parameters<typeof reportResultAction>[0]): Promise<ActionResult<void>> => {
            const outcome = await submit({
              matchId: input.matchId,
              version: input.version,
              result: { outcome: "PLAYED", scoreA: input.scoreA, scoreB: input.scoreB },
            });
            setQueued(outcome.kind === "queued");
            return outcome.kind === "rejected"
              ? { ok: false, error: outcome.error }
              : { ok: true, value: undefined };
          }
        : reportResultAction,
    [submit],
  );
  const report = useOperation(reportAction, {
    // The store's own 15s timeout comes first and queues; this one is only the backstop.
    timeoutMs: submit ? DEFAULT_TIMEOUT_MS + 5_000 : DEFAULT_TIMEOUT_MS,
    onSaved: () => setOpen(false),
  });
  const inProgress = row.status === "IN_PROGRESS";
  const calling = inProgress ? uncall : call;
  // Calling is online-only, and a Provisional Match isn't callable on the server (it's Pending, or
  // already reported as far as this device is concerned).
  const callable = !row.provisional;
  const queuedReport =
    row.provisional === "reported" && offline?.snapshot
      ? offline.queue.find((r) => r.id === row.queuedReportId)
      : undefined;
  const names = [row.participantA.entryName, row.participantB.entryName] as const;
  const saving = call.saving || uncall.saving || report.saving;

  // The Match changed under the Organizer (spec §6.7): the row left the queue, or the server
  // rejected a save as stale. Look at it as it is now. Waits out the Organizer's own save, which
  // also takes the row out of the queue.
  const { fresh, check, clear } = useFreshMatch({
    tournamentId,
    matchId: row.matchId,
    trigger: open && gone ? "gone" : null,
    paused: saving,
  });
  const ops = [call, uncall, report];
  const stale = ops.some((op) => op.state.status === "failed" && isStale(op.state.error));
  useEffect(() => {
    if (!stale) return;
    for (const op of ops) op.reset();
    void check();
    // `ops` is rebuilt every render; `stale` is what changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stale, check]);
  const changed = open ? fresh : null;
  const reported = changed?.status === "COMPLETED";
  const cancel = () => {
    setCorrecting(null);
    clear();
    setOpen(false);
  };

  return (
    <li
      data-provisional={row.provisional}
      data-queue-status={row.queueStatus}
      className={cn(
        "rounded-lg border bg-card text-card-foreground",
        row.provisional && "provisional-surface",
        isNew && "queue-slide-in border-primary/60",
      )}
    >
      <div className="flex items-center gap-2 p-3">
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${names[0]} vs ${names[1]}`}
          onClick={() => {
            onTouched?.(row.matchId);
            setOpen(!open);
          }}
          className="min-h-12 min-w-0 flex-1 rounded-md text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="flex items-center gap-1 font-medium">
            <span className="truncate">{names[0]}</span>
            <span className="text-muted-foreground">vs</span>
            <span className="truncate">{names[1]}</span>
            <ChevronDownIcon
              className={cn(
                "ml-auto size-4 shrink-0 text-muted-foreground transition-transform",
                open && "rotate-180",
              )}
              aria-hidden
            />
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
            <span>
              {row.stageName} · {row.poolLabel ?? `Pool ${row.poolNumber}`}
            </span>
            <span>{row.roundName}</span>
            {/* Round robin: a Participant playing another Match. The Match can still be called or reported. */}
            {row.busyParticipantIds.map((id) => (
              <span key={id} data-busy={id} className="rounded-md bg-secondary px-1.5 text-foreground">
                {row.participantA.participantId === id
                  ? row.participantA.entryName
                  : row.participantB.entryName}{" "}
                is playing
              </span>
            ))}
            {row.provisional === "ready" && <span>Ready once the unsent reports are sent</span>}
            {queuedReport && offline?.snapshot && (
              <span
                data-queued-result
                className="provisional-surface rounded-md border px-1.5 text-foreground"
              >
                {resultText(offline.snapshot, queuedReport)}
              </span>
            )}
            {inProgress && row.calledAt && <span>Called {elapsedLabel(row.calledAt, now)} ago</span>}
          </span>
        </button>
        {isNew && <Badge variant="secondary">New</Badge>}
        {inProgress && <Badge>On now</Badge>}
        {row.provisional && (
          <Badge variant="outline" className="bg-background">
            Not sent
          </Badge>
        )}
        {callable && (
          <Button
            type="button"
            variant={inProgress ? "outline" : "secondary"}
            disabled={calling.saving || gone}
            onClick={() => {
              onTouched?.(row.matchId);
              void calling.run(base);
            }}
            className="h-12 min-w-20"
          >
            {inProgress ? "Uncall" : "Call"}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-12"
          aria-label={`Open Match panel for ${names[0]} vs ${names[1]}`}
          disabled={!onOpenMatchPanel}
          onClick={() => onOpenMatchPanel?.(row.matchId)}
        >
          <ExternalLinkIcon />
        </Button>
      </div>
      {/* A confirmed Call or Uncall shows as the row's new state, so only Saving… and failures show. */}
      <SaveStatus
        state={calling.state.status === "saved" ? { status: "idle" } : calling.state}
        onRetry={calling.retry}
        className="px-3 pb-3"
      />
      {open && (
        <div className="space-y-3 border-t p-3">
          {changed && (
            <>
              <MatchChangedNotice match={changed} reported={reported} correcting={correcting !== null} />
              <Button
                type="button"
                variant="outline"
                className="h-12 w-full"
                onClick={reported ? cancel : clear}
              >
                {reported ? "Cancel" : "Dismiss"}
              </Button>
            </>
          )}
          <ScoreInput
            names={names}
            firstTo={row.firstTo}
            saving={report.saving || correcting !== null}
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
            state={queued && report.state.status === "saved" ? { status: "idle" } : report.state}
            onRetry={report.retry}
            savedLabel="Reported"
          />
          {reported && correcting && changed && (
            <CorrectResult
              match={changed}
              tournamentId={tournamentId}
              slug={slug}
              proposed={correcting}
              onClose={() => setCorrecting(null)}
              onCorrected={() => {
                offline?.correctionSaved(row.matchId);
                cancel();
              }}
            />
          )}
        </div>
      )}
    </li>
  );
}
