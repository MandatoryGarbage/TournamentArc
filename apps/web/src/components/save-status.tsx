"use client";

import { CheckIcon, LoaderCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SaveState } from "@/lib/operations/use-operation";
import { cn } from "@/lib/utils";

/**
 * Shows a save's state on its row or panel: "Saving…", then the confirmation, or the reason it
 * failed with a Retry. Pair it with useOperation.
 */
export function SaveStatus({
  state,
  onRetry,
  savedLabel = "Saved",
  className,
}: {
  state: SaveState<unknown>;
  onRetry: () => void;
  savedLabel?: string;
  className?: string;
}) {
  switch (state.status) {
    case "idle":
      return null;
    case "saving":
      return (
        <p role="status" className={cn("flex items-center gap-1.5 text-sm text-muted-foreground", className)}>
          <LoaderCircleIcon className="size-4 animate-spin" aria-hidden />
          Saving…
        </p>
      );
    case "saved":
      return (
        <p role="status" className={cn("flex items-center gap-1.5 text-sm text-success", className)}>
          <CheckIcon className="size-4" aria-hidden />
          {savedLabel}
        </p>
      );
    case "failed":
      return (
        <div
          role="alert"
          className={cn("flex flex-wrap items-center gap-2 text-sm text-destructive", className)}
        >
          <span>{state.message}</span>
          {/* The same picture can't get under the limit, so there's nothing to retry. */}
          {state.error.kind !== "ImageTooLargeError" && (
            <Button type="button" size="sm" variant="outline" onClick={onRetry}>
              Retry
            </Button>
          )}
        </div>
      );
  }
}
