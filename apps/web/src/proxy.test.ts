import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { MANAGE_PATH_HEADER } from "@/lib/manage/sections";
import { config, proxy } from "./proxy";

// NextResponse.next({ request: { headers } }) passes the new request headers on as
// `x-middleware-request-<name>` response headers, which Next applies to the request.
function forwarded(url: string, init?: ConstructorParameters<typeof NextRequest>[1]) {
  return proxy(new NextRequest(url, init)).headers.get(`x-middleware-request-${MANAGE_PATH_HEADER}`);
}

describe("proxy", () => {
  it("tells the manage layout which page is being visited, with its query", () => {
    expect(forwarded("http://localhost:3000/t/weekly/manage/queue")).toBe("/t/weekly/manage/queue");
    expect(forwarded("http://localhost:3000/t/weekly/manage?setup=")).toBe("/t/weekly/manage?setup=");
  });

  it("leaves out Next's internal _rsc parameter and replaces a header the browser sent", () => {
    expect(
      forwarded("http://localhost:3000/t/weekly/manage/bracket?_rsc=abc", {
        headers: { [MANAGE_PATH_HEADER]: "https://evil.example" },
      }),
    ).toBe("/t/weekly/manage/bracket");
  });

  it("runs only on the staff area", () => {
    expect(config.matcher).toBe("/t/:tournament/manage/:path*");
  });
});
