import { getDb } from "../db";
import { readCard, type CardTarget } from "../og-card";
import { renderCard } from "./render";

// What the `/og/…` image routes do (ui-core spec §4 Link previews). Both routes pass the path segments
// after `/og/t` or `/og/e`, and this reads the card and draws it.
//
// Caching, by the `v` the URL carries (the version `readCard` works out, which the page's `og:image`
// tag puts there):
// - the current version: `public, max-age=31536000, immutable`. The same URL always draws the same
//   picture, so anything may keep it. When the Tournament changes, the page's tag has a new version.
// - an old version, or none: the picture is drawn from the Tournament as it is now (nothing is stored, so
//   an older picture can't be drawn again) with `public, max-age=300`. Copies of the old picture that
//   Discord, a CDN or a browser already hold stay as they were, and a request that finds none gets today's.
// - Unpublished, deleted, taken down or not there: 404, never cached.

export const IMMUTABLE = "public, max-age=31536000, immutable";
export const SHORT = "public, max-age=300";

const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

/** Splits a route's path segments into a `CardTarget`: `[tournament, stage?, pool?]`, with the Event first in an Event. */
export function targetOf(segments: string[], inEvent: boolean): CardTarget | null {
  const [event, ...rest] = inEvent ? segments : [undefined, ...segments];
  const [tournament, stage, pool, ...extra] = rest;
  if (!tournament || extra.length > 0 || (inEvent && !event)) return null;
  return { event, tournament, stage, pool };
}

export async function cardResponse(
  request: Request,
  segments: string[],
  inEvent: boolean,
): Promise<Response> {
  const target = targetOf(segments, inEvent);
  if (!target) return notFound();
  const db = getDb();
  const read = await readCard(db, target);
  if (!read) return notFound();

  const requested = new URL(request.url).searchParams.get("v");
  const headers = {
    "Cache-Control": requested === read.version ? IMMUTABLE : SHORT,
    "X-Content-Type-Options": "nosniff",
  };
  return renderCard(db, read.card, read.branding, headers);
}
