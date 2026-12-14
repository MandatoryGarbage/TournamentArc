import { slug as slugSchema, type TakeDownTarget } from "@tournamentarc/shared";

/** What the Take down page's field accepts, as said when the pasted text is none of it. */
export const TAKE_DOWN_ACCEPTS =
  "Paste a Tournament link (/t/…), an Event link (/e/…), an Image link (/img/…/…) or a Tournament or Event slug.";

const IMAGE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const IMAGE_SIZE = /^[a-z]{1,16}$/;

function isSlug(value: string | undefined): value is string {
  return value !== undefined && slugSchema.safeParse(value).success;
}

/**
 * Reads what a site admin pasted on the Take down page. `siteOrigin` is this site's own origin, so a
 * full URL works only on it; a bare path (`/t/weekly`) works anywhere. Query strings, fragments and a
 * trailing slash are ignored. Returns null for anything else.
 *
 * - `/t/{slug}` and any page under it (`manage` included): a standalone Tournament.
 * - `/e/{event}` and its other pages (`/e/{event}/manage…`): the Event.
 * - `/e/{event}/{tournament}` and any page under it: that one Tournament inside the Event. `manage` is
 *   never a Tournament's slug (RESERVED_EVENT_TOURNAMENT_SLUGS), so it's the Event's dashboard.
 * - `/img/{id}/{size}`: an Image.
 * - A bare lowercase slug: could be a standalone Tournament, an Event or both, so the lookup tries both.
 */
export function parseTakeDownTarget(raw: string, siteOrigin: string): TakeDownTarget | null {
  const text = raw.trim();
  if (text === "") return null;

  let path: string;
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return null;
    }
    if (url.origin !== new URL(siteOrigin).origin || url.username || url.password) return null;
    path = url.pathname;
  } else if (text.startsWith("/")) {
    path = text.split(/[?#]/, 1)[0]!;
  } else {
    return isSlug(text) ? { type: "slug", slug: text } : null;
  }

  if (path.includes("//")) return null;
  const [first, second, third, ...rest] = path.split("/").filter((part) => part !== "");

  if (first === "t" && isSlug(second)) return { type: "tournament", slug: second, eventSlug: null };
  if (first === "e" && isSlug(second)) {
    if (third === undefined || third === "manage") return { type: "event", slug: second };
    return isSlug(third) ? { type: "tournament", slug: third, eventSlug: second } : null;
  }
  if (first === "img" && rest.length === 0 && IMAGE_ID.test(second ?? "") && IMAGE_SIZE.test(third ?? "")) {
    return { type: "image", imageId: second! };
  }
  return null;
}
