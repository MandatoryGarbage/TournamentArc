"use client";

import { CheckIcon, ChevronRightIcon, TrophyIcon } from "lucide-react";
import { createContext, useContext } from "react";
import { useFlashing } from "@/components/live/live-context";
import { cn } from "@/lib/utils";
import { positionKey } from "./section";
import type { BracketParticipant, BracketProps } from "./types";
import type { EntryView, NodeView } from "./view";

// The boxes both views draw: a Match, the faded "Reset (if needed)" slot and a Qualifier slot. Each
// fills its container, so the tree sizes them on its grid and Round-by-Round as list rows.

/** Which Matches are tappable, when not all of them are (see `BracketProps.canSelect`). */
export const CanSelectContext = createContext<BracketProps["canSelect"]>(undefined);

/** Box height in pixels: two Entry rows and the line between them. */
export const BOX_HEIGHT = 64;

export function Node({
  node,
  onMatchSelect,
}: {
  node: NodeView;
  onMatchSelect: BracketProps["onMatchSelect"];
}) {
  switch (node.kind) {
    case "match":
      return <MatchBox node={node} onMatchSelect={onMatchSelect} />;
    case "resetIfNeeded":
      return (
        <div
          role="note"
          aria-label="Grand Finals Reset"
          className="flex size-full items-center justify-center rounded-md border border-dashed bg-card text-sm text-muted-foreground opacity-60"
        >
          Reset (if needed)
        </div>
      );
    case "qualifier":
      return (
        <div
          role="group"
          aria-label={`Qualifier ${node.label}`}
          className="flex size-full flex-col justify-center gap-1 rounded-md border border-dashed bg-card px-2"
        >
          <span className="truncate text-xs text-muted-foreground">{node.label}</span>
          <span className="flex min-w-0 items-center gap-1.5 text-sm">
            <EntryLabel entry={node.entry} />
          </span>
        </div>
      );
    case "winner": {
      const projected = node.entry.projected ?? false;
      const label = projected ? "Projected winner" : "Winner";
      return (
        <div
          role="group"
          aria-label={`${label}: ${entryText(node.entry)}`}
          data-projected={projected || undefined}
          className={cn(
            "flex size-full flex-col justify-center gap-1 rounded-md border bg-card px-2",
            projected && "border-dashed border-muted-foreground/60",
          )}
        >
          <span className="flex items-center gap-1 truncate text-xs text-muted-foreground">
            <TrophyIcon aria-hidden className="size-3.5 shrink-0" />
            {label}
          </span>
          <span className={cn("flex min-w-0 items-center gap-1.5 text-sm", !projected && "font-semibold")}>
            <EntryLabel entry={node.entry} />
          </span>
        </div>
      );
    }
  }
}

function MatchBox({
  node,
  onMatchSelect,
}: {
  node: Extract<NodeView, { kind: "match" }>;
  onMatchSelect: BracketProps["onMatchSelect"];
}) {
  const [a, b] = node.entries;
  const label = `${node.name}: ${entryText(a)} vs ${entryText(b)}`;
  const onNow = node.status === "inProgress";
  // A Match that just changed on a live page flashes (ui-core spec §8).
  const flash = useFlashing().has(positionKey(node.position));
  const canSelect = useContext(CanSelectContext);
  const content = (
    <>
      <EntryRow entry={a} />
      <span aria-hidden className="block h-px bg-border" />
      <EntryRow entry={b} />
      {node.provisional && (
        <span className="absolute -top-2.5 left-2 rounded-full border border-dashed bg-background px-1.5 text-[10px] leading-4 font-semibold text-foreground uppercase">
          not sent
        </span>
      )}
      {onNow && (
        <span className="absolute -top-2.5 right-2 rounded-full bg-primary px-1.5 text-[10px] leading-4 font-semibold text-primary-foreground uppercase">
          on now
        </span>
      )}
    </>
  );
  const boxClass = cn(
    "relative flex size-full flex-col justify-center rounded-md border bg-card text-left text-card-foreground shadow-xs",
    // Decided by a Queued report, not the server (offline reporting): drawn differently from a confirmed result.
    node.provisional && "provisional-surface",
    // Projected (assumes Seeds win): dashed, unlike any reported or provisional result.
    node.projected && "border-dashed border-muted-foreground/60 shadow-none",
    onNow && "border-primary ring-1 ring-primary",
    flash && "match-flash",
  );
  if (onMatchSelect && (canSelect?.(node.position) ?? true)) {
    return (
      <button
        type="button"
        aria-label={label}
        data-provisional={node.provisional || undefined}
        className={cn(
          boxClass,
          "cursor-pointer outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50",
        )}
        onClick={() => onMatchSelect(node.position)}
      >
        {content}
      </button>
    );
  }
  return (
    <div
      role="group"
      aria-label={label}
      data-provisional={node.provisional || undefined}
      className={boxClass}
    >
      {content}
    </div>
  );
}

function EntryRow({ entry }: { entry: EntryView }) {
  return (
    <span
      data-slot="entry"
      data-winner={entry.winner || undefined}
      className={cn(
        "flex h-[30px] min-w-0 items-center gap-1.5 px-2 text-sm",
        entry.participant && !entry.winner && entry.score !== null && "text-muted-foreground",
        entry.winner && "font-semibold",
      )}
    >
      <EntryLabel entry={entry} />
      {entry.winner && (
        <>
          <CheckIcon aria-hidden className="size-3.5 shrink-0 text-success" />
          <span className="sr-only">winner</span>
        </>
      )}
      {entry.projectedWinner && (
        <>
          <ChevronRightIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="sr-only">projected winner</span>
        </>
      )}
      <span
        className={cn(
          "ml-auto w-6 shrink-0 text-right tabular-nums",
          entry.score === "DQ" && "text-xs font-semibold text-destructive",
        )}
      >
        {entry.score}
      </span>
    </span>
  );
}

/** The Seed and Entry Name (with a "DQ'd" tag), or the placeholder while the Participant isn't known. */
function EntryLabel({ entry }: { entry: EntryView }) {
  const p = entry.participant;
  if (!p) {
    return (
      <span className="truncate text-muted-foreground italic" title={entry.placeholder ?? undefined}>
        {entry.placeholder ?? (
          <>
            <span aria-hidden>—</span>
            <span className="sr-only">To be decided</span>
          </>
        )}
      </span>
    );
  }
  return (
    <>
      <span className="w-6 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{p.seed}</span>
      <span
        data-projected={entry.projected || undefined}
        className={cn("truncate", entry.projected && "font-normal text-muted-foreground italic")}
      >
        {p.entryName}
        {entry.projected && <span className="sr-only"> (projected)</span>}
      </span>
      {p.dqFromTournament && <DqTag />}
    </>
  );
}

function DqTag() {
  return (
    <span className="shrink-0 rounded-sm border border-destructive/40 px-1 text-[10px] leading-4 font-semibold text-destructive">
      DQ&apos;d
    </span>
  );
}

const participantText = (p: BracketParticipant) => `${p.entryName}${p.dqFromTournament ? " (DQ'd)" : ""}`;
const entryText = (e: EntryView) =>
  e.participant
    ? `${participantText(e.participant)}${e.projected ? " (projected)" : ""}`
    : (e.placeholder ?? "to be decided");
