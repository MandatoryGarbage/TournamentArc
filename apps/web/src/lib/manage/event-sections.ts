// The Event's URLs (docs/specs/events.md §6.1). Pure, so the server, the client and the proxy share them.

/** The Event page. */
export function eventHref(eventSlug: string): string {
  return `/e/${eventSlug}`;
}

/** The Event dashboard, whose first section is Settings (spec §6.3). */
export function eventManageHref(eventSlug: string): string {
  return `/e/${eventSlug}/manage`;
}
