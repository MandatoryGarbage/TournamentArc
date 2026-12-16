"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { LiveIndicator } from "@/components/live/live-indicator";
import { UnstartedQueue } from "@/components/unstarted/unstarted-queue";
import type { QueueRowData } from "@/lib/offline/overlay";
import type { NextStage } from "@tournamentarc/shared";
import { QueueRow } from "./queue-row";

export const POOL_FILTER_KEY = "tournamentarc:queue-pool:";
const ALL = "all";

export interface MatchQueueProps {
  rows: QueueRowData[];
  tournamentId: string;
  slug: string;
  /** Epoch ms when the server rendered, so the first paint and the server agree on the timers. */
  renderedAt: number;
  /** Wired to the Match panel by #59. Rows show the control disabled until then. */
  onOpenMatchPanel?: (matchId: string) => void;
  /** The next Stage still in Draft: its Matches can be reported, which starts it. */
  next?: NextStage | null;
}

/** Holds the choice for this page view when storage refuses it, so the filter still works. */
const unsaved = new Map<string, string>();

function readFilter(slug: string): string {
  try {
    return localStorage.getItem(POOL_FILTER_KEY + slug) ?? unsaved.get(slug) ?? ALL;
  } catch {
    return unsaved.get(slug) ?? ALL;
  }
}

function writeFilter(slug: string, value: string) {
  try {
    localStorage.setItem(POOL_FILTER_KEY + slug, value);
    unsaved.delete(slug);
  } catch {
    // Storage off or full: the choice lasts until the page is reloaded.
    unsaved.set(slug, value);
  }
  for (const listener of listeners) listener();
}

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** The Match queue (ui-core spec §6.1): In Progress first, then Ready, with a remembered Pool filter. */
export function MatchQueue({
  rows,
  tournamentId,
  slug,
  renderedAt,
  onOpenMatchPanel,
  next = null,
}: MatchQueueProps) {
  // The remembered filter lives in the browser, so the server render (and hydration) shows All Pools.
  const filter = useSyncExternalStore(
    subscribe,
    () => readFilter(slug),
    () => ALL,
  );
  const [now, setNow] = useState(renderedAt);

  // Matches that appear in a later read than the one before were just made Ready (or Called), so they
  // slide in marked "new" until the Organizer touches them. Adjusting state while rendering, as React
  // recommends for state derived from a changed prop. Rows already there are never re-marked.
  const [previous, setPrevious] = useState(rows);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [held, setHeld] = useState<ReadonlyMap<string, QueueRowData>>(new Map());
  const setOpen = (matchId: string, open: boolean) => {
    setExpanded((e) => {
      if (e.has(matchId) === open) return e;
      const next = new Set(e);
      if (open) next.add(matchId);
      else next.delete(matchId);
      return next;
    });
    if (!open) {
      setHeld((h) => {
        if (!h.has(matchId)) return h;
        const next = new Map(h);
        next.delete(matchId);
        return next;
      });
    }
  };
  if (rows !== previous) {
    setPrevious(rows);
    const was = new Set(previous.map((r) => r.matchId));
    const here = new Set(rows.map((r) => r.matchId));
    const marked = new Set([...fresh].filter((id) => here.has(id)));
    for (const id of here) if (!was.has(id)) marked.add(id);
    setFresh(marked);

    // A row the Organizer has open stays when its Match leaves the queue (someone else reported
    // it), as last seen, until they correct the result or cancel (spec §6.7).
    const nextHeld = new Map(held);
    for (const id of expanded) {
      const last = nextHeld.get(id) ?? previous.find((r) => r.matchId === id);
      if (last && !here.has(id)) nextHeld.set(id, last);
    }
    for (const id of here) nextHeld.delete(id);
    setHeld(nextHeld);
  }
  const seenNew = (matchId: string) =>
    setFresh((f) => {
      if (!f.has(matchId)) return f;
      const next = new Set(f);
      next.delete(matchId);
      return next;
    });

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const visible = useMemo(() => [...rows, ...held.values()], [rows, held]);

  const pools = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of visible) seen.set(r.poolId, `${r.stageName} · ${r.poolLabel ?? `Pool ${r.poolNumber}`}`);
    return [...seen].map(([id, name]) => ({ id, name }));
  }, [visible]);

  // A remembered Pool with no Matches right now (or one that's gone) shows everything.
  const active = pools.some((p) => p.id === filter) ? filter : ALL;
  const shown = active === ALL ? visible : visible.filter((r) => r.poolId === active);

  const list = (title: string, items: QueueRowData[]) =>
    items.length > 0 && (
      <section aria-label={title} className="space-y-2">
        <h2 className="text-sm font-medium text-muted-foreground">
          {title} ({items.length})
        </h2>
        <ul className="space-y-2">
          {items.map((row) => (
            <QueueRow
              key={row.matchId}
              row={row}
              tournamentId={tournamentId}
              slug={slug}
              now={now}
              onOpenMatchPanel={onOpenMatchPanel}
              isNew={fresh.has(row.matchId)}
              onTouched={seenNew}
              open={expanded.has(row.matchId)}
              onOpenChange={setOpen}
              gone={held.has(row.matchId)}
            />
          ))}
        </ul>
      </section>
    );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          Match queue
          <LiveIndicator />
        </h1>
        {pools.length > 1 && (
          <label className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">Pool</span>
            <select
              value={active}
              onChange={(e) => {
                writeFilter(slug, e.target.value);
              }}
              className="h-10 rounded-md border border-input bg-background px-2 text-base md:text-sm dark:bg-input/30"
            >
              <option value={ALL}>All Pools</option>
              {pools.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <UnstartedQueue tournamentId={tournamentId} stage={next} />
      {shown.length === 0 ? (
        !(next && !(next.status === "notReady" && next.waiting)) && (
          <p className="text-muted-foreground">No Matches are ready to play.</p>
        )
      ) : (
        <>
          {list(
            "In Progress",
            shown.filter((r) => r.status === "IN_PROGRESS"),
          )}
          {list(
            "Ready",
            shown.filter((r) => r.status === "READY"),
          )}
        </>
      )}
    </div>
  );
}
