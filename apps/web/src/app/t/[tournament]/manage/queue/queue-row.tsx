"use client";

import type { MatchQueueRow } from "@tournamentarc/shared";
import { ChevronDownIcon, ExternalLinkIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { CorrectResult } from "@/components/match-panel/correct-result";
import { isStale, MatchChangedNotice, useFreshMatch } from "@/components/match-panel/match-changed";
import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { elapsedLabel } from "@/lib/matches/score";
import { useOperation } from "@/lib/operations/use-operation";
import { cn } from "@/lib/utils";
import { callMatchAction, reportResultAction, uncallMatchAction } from "./actions";
import { ScoreInput } from "./score-input";

export interface QueueRowProps {
  row: MatchQueueRow;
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

/** "Round 2", "Losers Round 3", "Grand Finals": where the Match sits in its Bracket. */
export function roundLabel(row: Pick<MatchQueueRow, "side" | "round">): string {
  if (row.side === "GRAND_FINALS") return "Grand Finals";
  return `${row.side === "LOSERS" ? "Losers Round" : "Round"} ${row.round}`;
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
  const [correcting, setCorrecting] = useState<{ scoreA: number; scoreB: number } | null>(null);
  const base = { tournamentId, slug, matchId: row.matchId, version: row.version };
  const call = useOperation(callMatchAction);
  const uncall = useOperation(uncallMatchAction);
  // The row leaves the queue once the refresh lands, so closing is only a courtesy.
  const report = useOperation(reportResultAction, { onSaved: () => setOpen(false) });
  const inProgress = row.status === "IN_PROGRESS";
  const calling = inProgress ? uncall : call;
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
      className={cn(
        "rounded-lg border bg-card text-card-foreground",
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
            <span>{roundLabel(row)}</span>
            {inProgress && row.calledAt && <span>Called {elapsedLabel(row.calledAt, now)} ago</span>}
          </span>
        </button>
        {isNew && <Badge variant="secondary">New</Badge>}
        {inProgress && <Badge>On now</Badge>}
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
              <MatchChangedNotice match={changed} reported={reported} />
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
            submitLabel={reported ? "Correct instead?" : undefined}
            onSubmit={(score) => (reported ? setCorrecting(score) : void report.run({ ...base, ...score }))}
          />
          <SaveStatus state={report.state} onRetry={report.retry} savedLabel="Reported" />
          {reported && correcting && changed && (
            <CorrectResult
              match={changed}
              tournamentId={tournamentId}
              slug={slug}
              proposed={correcting}
              onClose={() => setCorrecting(null)}
              onCorrected={cancel}
            />
          )}
        </div>
      )}
    </li>
  );
}
