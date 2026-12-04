"use client";

import { useOfflineReporting } from "./offline-reporting";

/**
 * "Next Stage starts once you're back online" (ui-core §6.9): every Pool of the Stage is complete
 * in the projection and reports are still queued, so the chain ends here. Nothing outside `manage`
 * and nothing with an empty queue shows it.
 */
export function StageBoundaryNotice() {
  const offline = useOfflineReporting();
  if (!offline?.stageBoundaryReached) return null;
  return (
    <p
      role="status"
      data-stage-boundary
      className="w-fit rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground"
    >
      Next Stage starts once you&apos;re back online.
    </p>
  );
}
