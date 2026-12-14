/**
 * The id of an Event's banner or logo (ADR-0006), or `null` if it has none or the Image was removed or
 * taken down (its `/img` URL is a 404 then). Pass the Image the Event's relation loaded.
 */
export function liveImageId(image: { id: string; removedAt: Date | null } | null | undefined): string | null {
  return image && !image.removedAt ? image.id : null;
}
