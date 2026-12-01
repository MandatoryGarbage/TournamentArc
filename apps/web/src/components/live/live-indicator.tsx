"use client";

import { cn } from "@/lib/utils";
import type { ConnectionState } from "@/lib/live/use-live-tournament";
import { useLive } from "./live-context";

const labels: Record<ConnectionState, string> = {
  connecting: "Connecting…",
  live: "Live",
  reconnecting: "Reconnecting…",
  offline: "Offline",
};

/**
 * The Live indicator (ui-core spec §8, §6.8): "Live" while connected, "Reconnecting…" when the
 * connection drops, "Offline" when the device has no network. Shows nothing outside a live page.
 */
export function LiveIndicator({ className }: { className?: string }) {
  const live = useLive();
  if (!live) return null;
  const { state } = live;
  return (
    <span
      role="status"
      data-state={state}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium",
        state === "live" ? "text-success" : "text-muted-foreground",
        state === "offline" && "text-destructive",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-full",
          state === "live" && "bg-success",
          state === "connecting" && "bg-muted-foreground",
          state === "reconnecting" && "animate-pulse bg-muted-foreground",
          state === "offline" && "bg-destructive",
        )}
      />
      {labels[state]}
    </span>
  );
}
