import { NextResponse, type NextRequest } from "next/server";
import { betaNoindex } from "@/lib/beta";
import { MANAGE_PATH_HEADER } from "@/lib/manage/sections";

// Runs on every page, not Next's own assets. Two jobs:
// - On the staff area, tells the manage layout which page is being visited, so a signed-out visitor
//   goes to sign-in and comes back to that same page (ui-core spec §3). The layout does the real
//   checks; this only passes the path along.
// - During the closed beta (BETA_NOINDEX, ADR-0004), sends X-Robots-Tag: noindex. It's a header, read
//   per request, so pages stay static and the setting changes without a rebuild.

// `/t/{tournament}/manage`, `/e/{event}/manage` and `/e/{event}/{tournament}/manage`.
const MANAGE_PATH = /^\/(?:t\/[^/]+|e\/[^/]+(?:\/[^/]+)?)\/manage(\/|$)/;

export function proxy(request: NextRequest): NextResponse {
  const url = request.nextUrl;

  let response: NextResponse;
  if (MANAGE_PATH.test(url.pathname)) {
    const search = new URLSearchParams(url.search);
    search.delete("_rsc");
    const query = search.toString();

    const requestHeaders = new Headers(request.headers);
    // Overwrites anything the browser sent under this name.
    requestHeaders.set(MANAGE_PATH_HEADER, query ? `${url.pathname}?${query}` : url.pathname);
    response = NextResponse.next({ request: { headers: requestHeaders } });
  } else {
    response = NextResponse.next();
  }

  if (betaNoindex()) response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
}

export const config = {
  matcher: "/((?!_next/static|_next/image|favicon.ico).*)",
};
