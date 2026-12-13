// How a Tournament's start is shown (docs/specs/ui-core.md §5.1): in the venue's time zone, as
// "Sat, Mar 14 · 7:00 PM EST", and beside it the viewer's own time when their zone differs, as
// "4:00 PM your time". The venue part only needs the stored zone, so the server renders it. The
// viewer's zone is only known in the browser, so the local part is added there after mount.

/** Recent ICU puts a narrow no-break space before AM and PM. Plain spaces read and compare better. */
const plain = (text: string): string => text.replace(/[\u202f\u00a0]/g, " ");

function dayFormatter(zone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: zone,
  });
}

function timeFormatter(zone: string, withZoneName: boolean): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: zone,
    ...(withZoneName && { timeZoneName: "short" }),
  });
}

/** The start in the venue's zone: `Sat, Mar 14 · 7:00 PM EST`. */
export function formatVenueTime(startsAt: string, zone: string): string {
  const instant = new Date(startsAt);
  return plain(`${dayFormatter(zone).format(instant)} · ${timeFormatter(zone, true).format(instant)}`);
}

/**
 * The start in the viewer's zone, as `4:00 PM your time`, with the day in front (`Fri, Mar 13 · …`)
 * when it falls on another day than at the venue. `null` when their clocks read the same as the
 * venue's, whatever the zones are called.
 */
export function formatLocalTime(startsAt: string, venueZone: string, viewerZone: string): string | null {
  const instant = new Date(startsAt);
  const venueDay = dayFormatter(venueZone).format(instant);
  const viewerDay = dayFormatter(viewerZone).format(instant);
  const venueClock = plain(timeFormatter(venueZone, false).format(instant));
  const viewerClock = plain(timeFormatter(viewerZone, false).format(instant));
  if (venueDay === viewerDay && venueClock === viewerClock) return null;
  return venueDay === viewerDay ? `${viewerClock} your time` : `${viewerDay} · ${viewerClock} your time`;
}
