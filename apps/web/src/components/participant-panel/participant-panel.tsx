"use client";

import type { ParticipantPanelData, UndoDqPreview, UndoPreviewMatch } from "@tournamentarc/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import {
  dqFromTournamentPanelAction,
  loadParticipantPanelAction,
  undoDqPanelAction,
  undoDqPreviewPanelAction,
} from "./actions";

export interface ParticipantPanelProps {
  tournamentId: string;
  slug: string;
  /** The Participant to show. `null` keeps the panel closed, so a screen opens it by setting this. */
  participantId: string | null;
  onClose: () => void;
}

/**
 * The Participant panel (ui-core spec §6.6): a bottom sheet any staff screen opens by Participant id.
 * It shows the Entry Name, Seed and whether they're DQ'd from the Tournament, and is the only place
 * to DQ from the Tournament (with a stronger confirmation) or to undo it (with a preview of what
 * will be cleared). Participants aren't edited here.
 */
export function ParticipantPanel({ participantId, onClose, ...rest }: ParticipantPanelProps) {
  return (
    <Sheet open={participantId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto">
        {participantId !== null && <PanelBody key={participantId} participantId={participantId} {...rest} />}
      </SheetContent>
    </Sheet>
  );
}

type Loaded =
  | { status: "loading" }
  | { status: "failed"; message: string }
  | { status: "ready"; participant: ParticipantPanelData };

function PanelBody({
  tournamentId,
  slug,
  participantId,
}: Omit<ParticipantPanelProps, "participantId" | "onClose"> & { participantId: string }) {
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    let result: ActionResult<ParticipantPanelData>;
    try {
      result = await loadParticipantPanelAction({ tournamentId, participantId });
    } catch {
      if (mine === latest.current)
        setLoaded({ status: "failed", message: "Couldn't load this Participant." });
      return;
    }
    if (mine !== latest.current) return;
    setLoaded(
      result.ok
        ? { status: "ready", participant: result.value }
        : { status: "failed", message: "Couldn't load this Participant." },
    );
  }, [tournamentId, participantId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loaded.status !== "ready") {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Participant</SheetTitle>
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
  return <Details participant={loaded.participant} tournamentId={tournamentId} slug={slug} reload={load} />;
}

function Details({
  participant,
  tournamentId,
  slug,
  reload,
}: {
  participant: ParticipantPanelData;
  tournamentId: string;
  slug: string;
  reload: () => Promise<void>;
}) {
  const [confirmingDq, setConfirmingDq] = useState(false);
  const base = { tournamentId, participantId: participant.participantId };
  const dq = useOperation(dqFromTournamentPanelAction, {
    onSaved: () => {
      setConfirmingDq(false);
      void reload();
    },
  });

  const started = participant.tournamentStatus === "STARTED";

  return (
    <>
      <SheetHeader>
        <SheetTitle className="flex flex-wrap items-center gap-2 pr-8">
          {participant.entryName}
          {participant.dqFromTournament && <Badge variant="destructive">DQ&apos;d from the Tournament</Badge>}
        </SheetTitle>
        <SheetDescription>
          {participant.seed !== null ? `Seed ${participant.seed}` : "No Seed yet"}
        </SheetDescription>
      </SheetHeader>

      <div className="space-y-4 px-4 pb-6">
        <h3 className="text-sm font-medium">DQ from the Tournament</h3>
        {participant.dqFromTournament ? (
          <UndoSection
            participant={participant}
            tournamentId={tournamentId}
            slug={slug}
            onUndone={() => void reload()}
          />
        ) : !started ? (
          <p className="text-sm text-muted-foreground">
            {participant.tournamentStatus === "DRAFT"
              ? "Available once the Tournament has started."
              : "The Tournament is Completed, so a Participant can't be DQ'd from it."}
          </p>
        ) : confirmingDq ? (
          <div
            role="alertdialog"
            aria-label={`Confirm DQ of ${participant.entryName} from the Tournament`}
            className="space-y-3 rounded-lg border border-destructive/50 p-3"
          >
            <p className="text-sm font-medium">
              DQ <strong>{participant.entryName}</strong> from the Tournament?
            </p>
            <p className="text-sm">Ends their current Match and every later Match as a DQ.</p>
            <p className="text-sm text-muted-foreground">
              Their opponents advance without playing. You can undo it from this panel, as long as no later
              Stage has started.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <Button
                type="button"
                variant="destructive"
                className="h-12 whitespace-normal"
                disabled={dq.saving}
                onClick={() => void dq.run({ ...base, slug })}
              >
                Confirm: DQ {participant.entryName} from the Tournament
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-12"
                disabled={dq.saving}
                onClick={() => setConfirmingDq(false)}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <Button
            type="button"
            variant="outline"
            className="h-12 w-full whitespace-normal text-destructive"
            onClick={() => setConfirmingDq(true)}
          >
            DQ {participant.entryName} from the Tournament
          </Button>
        )}
        <SaveStatus state={dq.state} onRetry={dq.retry} savedLabel="DQ'd from the Tournament" />
      </div>
    </>
  );
}

type Preview = { status: "loading" } | { status: "ready"; preview: UndoDqPreview; changed: boolean };

function UndoSection({
  participant,
  tournamentId,
  slug,
  onUndone,
}: {
  participant: ParticipantPanelData;
  tournamentId: string;
  slug: string;
  onUndone: () => void;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const base = { tournamentId, participantId: participant.participantId };
  const previewing = useOperation(undoDqPreviewPanelAction, {
    onSaved: (value) =>
      setPreview((p) => ({ status: "ready", preview: value, changed: p?.status === "ready" })),
  });
  const undo = useOperation(undoDqPanelAction, {
    onSaved: onUndone,
  });

  const showPreview = () => {
    setPreview({ status: "loading" });
    void previewing.run(base);
  };

  // If the list changed since the preview (WinnerChangeNotConfirmedError), or a Match moved on
  // (StaleMatchVersionError), show the new preview instead of applying anything.
  const failedState = undo.state.status === "failed" ? undo.state : null;
  const outdated =
    failedState !== null &&
    (failedState.error.kind === "WinnerChangeNotConfirmedError" ||
      failedState.error.kind === "StaleMatchVersionError");
  const handled = useRef<unknown>(null);
  useEffect(() => {
    if (outdated && handled.current !== failedState) {
      handled.current = failedState;
      void previewing.run(base);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outdated, failedState]);

  const busy = previewing.saving || undo.saving;
  const since = participant.dqAt ? ` on ${new Date(participant.dqAt).toLocaleString()}` : "";

  if (!preview) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">
          DQ&apos;d from the Tournament{since}. Their remaining Matches count as DQ losses.
        </p>
        <Button type="button" variant="outline" className="h-12 w-full" disabled={busy} onClick={showPreview}>
          Undo DQ from the Tournament
        </Button>
      </div>
    );
  }
  if (preview.status === "loading") {
    return (
      <div className="space-y-2">
        <SaveStatus state={previewing.state} onRetry={previewing.retry} savedLabel="Loaded" />
        {previewing.state.status === "failed" && (
          <Button type="button" variant="outline" className="h-12" onClick={() => setPreview(null)}>
            Back
          </Button>
        )}
      </div>
    );
  }

  const { matches, clears, blockedBy } = preview.preview;
  const blocked = blockedBy.length > 0;
  const total = matches.length + clears.length;
  return (
    <div
      role="alertdialog"
      aria-label={`Undo DQ of ${participant.entryName} from the Tournament`}
      className="space-y-3 rounded-lg border p-3"
    >
      {preview.changed && (
        <p role="status" className="text-sm font-medium">
          Matches changed while you were looking. Check this list again.
        </p>
      )}
      <p className="text-sm">
        Undoing clears {participant.entryName}&apos;s DQ-decided {matches.length === 1 ? "Match" : "Matches"}
        {clears.length > 0 ? ` and ${clears.length} later ${clears.length === 1 ? "Match" : "Matches"}` : ""}.
        Results they played and DQs in a Match stay.
      </p>
      <MatchList title="Their DQ-decided Matches" matches={matches} />
      <MatchList title="Later Matches cleared too" matches={clears} />
      {blocked && (
        <div className="space-y-2 rounded-md border border-destructive/50 p-3 text-sm">
          <p className="font-medium text-destructive">Can&apos;t undo: a later Stage has already started.</p>
          <p>Undoing would clear these Matches in a Stage that has started:</p>
          <MatchList matches={blockedBy} />
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Button
          type="button"
          variant="destructive"
          className="h-12 whitespace-normal"
          disabled={busy || blocked}
          onClick={() =>
            void undo.run({
              ...base,
              slug,
              confirmedClears: clears.map((m) => ({ matchId: m.matchId, version: m.version })),
            })
          }
        >
          Undo DQ and clear {total} {total === 1 ? "Match" : "Matches"}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-12"
          disabled={busy}
          onClick={() => setPreview(null)}
        >
          Cancel
        </Button>
      </div>
      <SaveStatus state={undo.state} onRetry={undo.retry} savedLabel="DQ undone" />
    </div>
  );
}

function MatchList({ title, matches }: { title?: string; matches: UndoPreviewMatch[] }) {
  if (matches.length === 0) return null;
  return (
    <div className="space-y-1">
      {title && <h4 className="text-sm font-medium">{title}</h4>}
      <ul className="space-y-1 text-sm">
        {matches.map((m) => (
          <li key={m.matchId} className="rounded-md bg-muted/50 px-3 py-2">
            <span className="font-medium">
              {m.participantA ?? "TBD"} vs {m.participantB ?? "TBD"}
            </span>
            <span className="block text-muted-foreground">
              {m.stageName} · {m.poolLabel ?? `Pool ${m.poolNumber}`} · {roundLabel(m)}
              {m.result ? ` · ${m.result}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function roundLabel(m: Pick<UndoPreviewMatch, "side" | "round">): string {
  if (m.side === "GRAND_FINALS") return "Grand Finals";
  return `${m.side === "LOSERS" ? "Losers Round" : "Round"} ${m.round}`;
}
