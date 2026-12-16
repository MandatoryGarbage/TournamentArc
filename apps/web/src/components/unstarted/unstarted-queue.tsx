"use client";

import type { NextStage, UnstartedMatch } from "@tournamentarc/shared";
import { ChevronDownIcon, ExternalLinkIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { UnstartedMatchPanel } from "./unstarted-match-panel";
import { type ReadyStage, unstartedKey, UnstartedReport } from "./unstarted-report";

/**
 * The Match queue's part for a Stage that hasn't started: the Matches that would be Ready, each
 * reportable (which starts the Stage), or why none can be. Nothing while it's only waiting for the
 * Stage before it.
 */
export function UnstartedQueue({ tournamentId, stage }: { tournamentId: string; stage: NextStage | null }) {
  if (!stage) return null;
  if (stage.status === "notReady") {
    return stage.waiting ? null : (
      <p role="note" className="rounded-md border p-3 text-sm wrap-anywhere">
        No result can be recorded yet. {stage.reason}
      </p>
    );
  }
  return <ReadyRows key={stage.stageId} tournamentId={tournamentId} stage={stage} />;
}

function ReadyRows({ tournamentId, stage }: { tournamentId: string; stage: ReadyStage }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [panel, setPanel] = useState<string | null>(null);
  const toggle = (key: string) =>
    setOpen((was) => {
      const next = new Set(was);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const names = (m: UnstartedMatch) => `${m.participantA.entryName} vs ${m.participantB.entryName}`;
  return (
    <section aria-label={`Ready once ${stage.stageName} starts`} className="space-y-2">
      <h2 className="text-sm font-medium text-muted-foreground">
        Ready once {stage.stageName} starts ({stage.matches.length})
      </h2>
      <p className="text-sm">{stage.stageName} hasn&apos;t started. Recording a result starts it.</p>
      <ul className="space-y-2">
        {stage.matches.map((m) => {
          const key = unstartedKey(m);
          const expanded = open.has(key);
          return (
            <li key={key} className="rounded-lg border bg-card text-card-foreground">
              <div className="flex items-center gap-2 p-3">
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-label={names(m)}
                  onClick={() => toggle(key)}
                  className="min-h-12 min-w-0 flex-1 rounded-md text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  <span className="flex items-center gap-1 font-medium">
                    <span className="truncate">{m.participantA.entryName}</span>
                    <span className="text-muted-foreground">vs</span>
                    <span className="truncate">{m.participantB.entryName}</span>
                    <ChevronDownIcon
                      className={cn(
                        "ml-auto size-4 shrink-0 text-muted-foreground transition-transform",
                        expanded && "rotate-180",
                      )}
                      aria-hidden
                    />
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                    <span>
                      {stage.stageName} · {m.poolLabel ?? `Pool ${m.poolNumber}`}
                    </span>
                    <span>{m.roundName}</span>
                  </span>
                </button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-12"
                  aria-label={`Open Match panel for ${names(m)}`}
                  onClick={() => setPanel(key)}
                >
                  <ExternalLinkIcon />
                </Button>
              </div>
              {expanded && (
                <div className="border-t p-3">
                  <UnstartedReport tournamentId={tournamentId} stage={stage} match={m} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <UnstartedMatchPanel
        tournamentId={tournamentId}
        stage={stage}
        match={stage.matches.find((m) => unstartedKey(m) === panel) ?? null}
        onClose={() => setPanel(null)}
      />
    </section>
  );
}
