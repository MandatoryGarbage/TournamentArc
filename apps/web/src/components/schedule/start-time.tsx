"use client";

import type { Schedule } from "@tournamentarc/shared";
import { useBrowserTimeZone } from "@/lib/schedule/browser-time-zone";
import { formatLocalTime, formatVenueTime } from "@/lib/schedule/format";

/**
 * A Tournament's start (docs/specs/ui-core.md §5.1): the venue's time, and beside it the viewer's own
 * when their zone differs. The server renders the venue's time only. The viewer's is worked out in the
 * browser once it has mounted, so the HTML hydration compares is the same on both sides.
 */
export function StartTime({ schedule, className }: { schedule: Schedule; className?: string }) {
  const viewerZone = useBrowserTimeZone();
  const local = viewerZone && formatLocalTime(schedule.startsAt, schedule.timeZone, viewerZone);
  return (
    <time dateTime={schedule.startsAt} className={className}>
      {formatVenueTime(schedule.startsAt, schedule.timeZone)}
      {local && (
        <>
          <span aria-hidden> · </span>
          <span className="text-muted-foreground">{local}</span>
        </>
      )}
    </time>
  );
}
