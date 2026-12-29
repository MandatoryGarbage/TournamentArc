"use client";

import type { Role, TournamentStatus } from "@tournamentarc/db";
import type { LiveMatch } from "@tournamentarc/shared";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import {
  currentUserAction,
  loadBracketSnapshotAction,
  loadMatchAction,
  sendQueuedReportAction,
} from "@/app/t/[tournament]/manage/offline-actions";
import {
  createOfflineStore,
  type OfflineState,
  type OfflineStore,
  type QueueOwner,
} from "@/lib/offline/store";
import { indexedDbPersistence } from "@/lib/offline/persistence";
import { setUnsent } from "@/lib/offline/unsent";
import { LiveBridgeContext, type LiveBridge } from "./live-bridge";

// The offline-reporting provider (ui-core §6.9, ADR-0003). It lives in the `manage` layout, so it
// outlives every page render and `router.refresh()`: the snapshot and the queue are kept in a store
// (lib/offline/store.ts) it renders from. Every `manage` screen reads Provisional state from it.

export interface OfflineReportingValue extends OfflineState {
  tournamentId: string;
  slug: string;
  /** The Event the Tournament is in, if any: where its `manage` pages are. */
  eventSlug?: string | null;
  role: Role;
  submitReport: OfflineStore["submitReport"];
  previewEdit: OfflineStore["previewEdit"];
  edit: OfflineStore["edit"];
  previewDiscard: OfflineStore["previewDiscard"];
  discard: OfflineStore["discard"];
  /** An online correction of this Match saved: any Conflict on it is resolved and the held reports are checked again. */
  correctionSaved: OfflineStore["correctionSaved"];
  requestCorrection: OfflineStore["requestCorrection"];
  clearCorrectionRequest: OfflineStore["clearCorrectionRequest"];
  /** After an in-page sign-in: send the queue again. */
  resume: OfflineStore["resume"];
  /** Send now, without waiting for the backoff timer or the Live indicator. */
  sendNow: OfflineStore["sendNow"];
}

const OfflineContext = createContext<OfflineReportingValue | null>(null);

/**
 * Offline reporting's state and actions, or `null` outside the `manage` layout. Also `null` while it
 * is inert (the Tournament hasn't started, or the snapshot isn't loaded yet), so a screen that gets
 * a value can rely on `snapshot` and `projection`.
 */
export function useOfflineReporting(): OfflineReportingValue | null {
  const value = useContext(OfflineContext);
  return value?.enabled ? value : null;
}

/** Whether the provider is mounted, loaded or not. For the counter chip and notices that need the raw state. */
export function useOfflineState(): OfflineReportingValue | null {
  return useContext(OfflineContext);
}

const unwrap = async <T,>(
  call: Promise<{ ok: true; value: T } | { ok: false; error: unknown }>,
): Promise<T> => {
  const result = await call;
  if (!result.ok) throw new Error("The server refused the read");
  return result.value;
};

export function OfflineReporting({
  tournamentId,
  slug,
  eventSlug = null,
  role,
  status,
  resetCount = 0,
  owner,
  children,
}: {
  tournamentId: string;
  slug: string;
  eventSlug?: string | null;
  role: Role;
  /** Only a started Tournament has a Bracket to snapshot. */
  status: TournamentStatus;
  /** How many times the Tournament has been reset: a saved queue may be from before. */
  resetCount?: number;
  /** The signed-in User when the provider mounts: the queue's owner (spec §6.9). */
  owner: QueueOwner;
  children: ReactNode;
}) {
  const [store] = useState(() =>
    createOfflineStore({
      tournamentId,
      owner,
      persistence: indexedDbPersistence(tournamentId, owner.id),
      currentUser: () => unwrap(currentUserAction()),
      loadSnapshot: () => loadBracketSnapshotAction({ tournamentId }),
      send: (input) => sendQueuedReportAction({ ...input, slug }),
      loadMatch: (matchId): Promise<LiveMatch | null> => unwrap(loadMatchAction({ tournamentId, matchId })),
    }),
  );

  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);

  useEffect(() => store.start(), [store]);
  useEffect(() => {
    if (status === "STARTED" || resetCount > 0) void store.load();
  }, [store, status, resetCount]);

  // Said until dismissed: what was entered on this device is gone.
  const resetAt = state.resetDiscarded?.at;
  const resetReports = state.resetDiscarded?.count ?? 0;
  useEffect(() => {
    if (resetAt === undefined) return;
    toast.warning("This Tournament was reset", {
      description:
        resetReports === 1
          ? "1 queued report on this device was discarded. It wasn't sent."
          : `${resetReports} queued reports on this device were discarded. They weren't sent.`,
      duration: Infinity,
      closeButton: true,
    });
  }, [resetAt, resetReports]);

  // "N reports sent" once the queue has drained (spec §6.9). The changed Matches flash through the live refresh.
  const drainedAt = state.lastDrained?.at;
  const drainedCount = state.lastDrained?.count ?? 0;
  useEffect(() => {
    if (drainedAt === undefined) return;
    toast(drainedCount === 1 ? "1 report sent" : `${drainedCount} reports sent`);
  }, [drainedAt, drainedCount]);

  // "Leave this page?" while reports are waiting. They're kept on this device, but one being sent right
  // now, or a refresh that fails mid-flight, is worth a warning.
  const waiting = state.counts.notSent > 0;

  // Tell the header's Sign out how many reports this device holds (it sits outside this provider).
  const notSent = state.counts.notSent;
  useEffect(() => {
    setUnsent({ count: notSent, ownerName: owner.name });
    return () => setUnsent(null);
  }, [notSent, owner.name]);
  useEffect(() => {
    if (!waiting) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [waiting]);

  const value = useMemo<OfflineReportingValue>(
    () => ({
      ...state,
      tournamentId,
      slug,
      eventSlug,
      role,
      submitReport: store.submitReport,
      previewEdit: store.previewEdit,
      edit: store.edit,
      previewDiscard: store.previewDiscard,
      discard: store.discard,
      correctionSaved: store.correctionSaved,
      requestCorrection: store.requestCorrection,
      clearCorrectionRequest: store.clearCorrectionRequest,
      resume: store.resume,
      sendNow: store.sendNow,
    }),
    [state, store, tournamentId, slug, eventSlug, role],
  );

  // A stable object: the bridge's functions never change.
  const bridge = useMemo<LiveBridge>(() => {
    const canRefresh = () => {
      const { connection, replaying, paused, counts } = store.getState();
      // Reports still to send (or being sent) hold it back: the refresh can wait for the drain, the queue can't be re-made.
      const sending = replaying || counts.queued + counts.sending > 0;
      return connection === "live" && (paused !== null || !sending);
    };
    return {
      reportConnection: store.reportConnection,
      reportEvent: store.reportEvent,
      reportResync: store.reportResync,
      canRefresh,
      onRefreshable(callback) {
        let was = canRefresh();
        return store.subscribe(() => {
          const now = canRefresh();
          if (now && !was) callback();
          was = now;
        });
      },
    };
  }, [store]);

  // Between `manage` sections a <Link> whose fetch fails makes Next hard-navigate, which loses the
  // snapshot and the queue. While offline, stay on the page instead.
  useEffect(() => {
    const block = state.connection === "offline" || (waiting && state.connection !== "live");
    if (!state.enabled || !block) return;
    const guard = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (
        !anchor ||
        (anchor.getAttribute("target") ?? "_self") !== "_self" ||
        anchor.hasAttribute("download")
      ) {
        return;
      }
      const url = new URL(anchor.getAttribute("href")!, window.location.href);
      if (url.origin !== window.location.origin) return;
      event.preventDefault();
      // Capture phase on the document: before React's root listener, so Next's Link never starts.
      event.stopPropagation();
      toast.message(
        waiting
          ? "You're offline. Stay on this page until your reports are sent."
          : "You're offline. Stay on this page until you're back online.",
        { id: "offline-nav-blocked" },
      );
    };
    document.addEventListener("click", guard, true);
    return () => document.removeEventListener("click", guard, true);
  }, [state.enabled, state.connection, waiting]);

  return (
    <OfflineContext value={value}>
      <LiveBridgeContext value={bridge}>{children}</LiveBridgeContext>
    </OfflineContext>
  );
}
