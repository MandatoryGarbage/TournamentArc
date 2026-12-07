import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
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

  it("does the same for an Event's dashboard", () => {
    expect(forwarded("http://localhost:3000/e/monthly/manage")).toBe("/e/monthly/manage");
    expect(forwarded("http://localhost:3000/e/monthly/sf6/manage/queue")).toBe("/e/monthly/sf6/manage/queue");
  });

  it("doesn't pass a manage path for other pages", () => {
    expect(forwarded("http://localhost:3000/t/weekly")).toBeNull();
    expect(forwarded("http://localhost:3000/e/monthly")).toBeNull();
  });

  it("runs on pages but not Next's static assets", () => {
    const pattern = new RegExp(`^${config.matcher}$`);
    expect(pattern.test("/")).toBe(true);
    expect(pattern.test("/t/weekly")).toBe(true);
    expect(pattern.test("/t/weekly/manage/queue")).toBe(true);
    expect(pattern.test("/_next/static/chunks/app.js")).toBe(false);
  });

  describe("X-Robots-Tag", () => {
    const robots = (url: string) => proxy(new NextRequest(url)).headers.get("x-robots-tag");

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("is sent on every page while BETA_NOINDEX is on", () => {
      vi.stubEnv("BETA_NOINDEX", "true");
      expect(robots("http://localhost:3000/")).toBe("noindex, nofollow");
      expect(robots("http://localhost:3000/t/weekly")).toBe("noindex, nofollow");
      expect(robots("http://localhost:3000/t/weekly/manage/queue")).toBe("noindex, nofollow");
    });

    it("is left off when BETA_NOINDEX is off", () => {
      vi.stubEnv("BETA_NOINDEX", "false");
      expect(robots("http://localhost:3000/")).toBeNull();
    });
  });
});
