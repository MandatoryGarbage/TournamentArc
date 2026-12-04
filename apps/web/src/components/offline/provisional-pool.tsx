"use client";

import { Badge } from "@/components/ui/badge";
import { usePoolCompletion } from "./use-overlays";

/**
 * A Pool that Queued reports have completed (ui-core §6.9: Pool completion is Provisional too).
 * Shows nothing for a Pool the server already has complete, or when nothing is queued. The Pool's
 * Qualifiers and Placements are not drawn from Queued reports.
 */
export function ProvisionalPool({ poolId, complete }: { poolId: string; complete: boolean }) {
  const { provisional } = usePoolCompletion(poolId, complete);
  if (!provisional) return null;
  return (
    <p
      data-pool-complete="provisional"
      className="provisional-surface w-fit rounded-md border px-2 py-1 text-sm"
    >
      Pool complete{" "}
      <Badge variant="outline" className="ml-1 bg-background">
        Not sent
      </Badge>
    </p>
  );
}
