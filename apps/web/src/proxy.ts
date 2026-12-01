import { NextResponse, type NextRequest } from "next/server";
import { MANAGE_PATH_HEADER } from "@/lib/manage/sections";

// Runs only on the staff area. Tells the manage layout which page is being visited, so a signed-out
// visitor goes to sign-in and comes back to that same page (ui-core spec §3). The layout does the
// real checks; this only passes the path along.

export function proxy(request: NextRequest): NextResponse {
  const url = request.nextUrl;
  const search = new URLSearchParams(url.search);
  search.delete("_rsc");
  const query = search.toString();

  const requestHeaders = new Headers(request.headers);
  // Overwrites anything the browser sent under this name.
  requestHeaders.set(MANAGE_PATH_HEADER, query ? `${url.pathname}?${query}` : url.pathname);
  return NextResponse.next({ request: { headers: requestHeaders } });
}

export const config = {
  matcher: "/t/:tournament/manage/:path*",
};
