import { describe, expect, it } from "vitest";
import { safeReturnPath, signInHref } from "./return-path";

describe("safeReturnPath", () => {
  it.each([
    "/",
    "/t/weekly",
    "/t/weekly/manage/queue?pool=2",
    "/t/weekly/top-8#grand-finals",
    "/t/caf%C3%A9",
    "/invite/abc123",
  ])("keeps %s, a path on this site", (path) => {
    expect(safeReturnPath(path)).toBe(path);
  });

  it.each([
    ["an absolute URL", "https://evil.example/t/weekly"],
    ["another scheme", "javascript:alert(1)"],
    ["a protocol-relative URL", "//evil.example"],
    ["a backslash browsers read as a slash", "/\\evil.example"],
    ["a backslash later on", "/t/\\evil"],
    ["a tab browsers strip", "/\t/evil.example"],
    ["a newline browsers strip", "/\n/evil.example"],
    ["a leading space", " /t/weekly"],
    ["a relative path", "t/weekly"],
    ["a path that normalizes to //host", "/.//evil.example"],
    ["a path that climbs to //host", "/a/..//evil.example"],
    ["the sign-in route, which would loop", "/sign-in?returnTo=/x"],
    ["the sign-out route", "/sign-out"],
    ["Better Auth's API", "/api/auth/callback/discord"],
    ["an empty string", ""],
    ["something far too long", `/${"a".repeat(3000)}`],
  ])("refuses %s", (_, value) => {
    expect(safeReturnPath(value)).toBe("/");
  });

  it.each([null, undefined, 42, ["/t/weekly"], { path: "/t/weekly" }])(
    "refuses %j, not a string",
    (value) => {
      expect(safeReturnPath(value)).toBe("/");
    },
  );

  it("normalizes dot segments", () => {
    expect(safeReturnPath("/t/weekly/../other")).toBe("/t/other");
  });

  it("falls back to the given path", () => {
    expect(safeReturnPath("https://evil.example", "/t/weekly")).toBe("/t/weekly");
  });

  it("keeps paths that only start like a blocked one", () => {
    expect(safeReturnPath("/sign-in-help")).toBe("/sign-in-help");
    expect(safeReturnPath("/api/authors")).toBe("/api/authors");
  });
});

describe("signInHref", () => {
  it("carries the return path", () => {
    expect(signInHref("/t/weekly/manage?tab=seeds")).toBe(
      "/sign-in?returnTo=%2Ft%2Fweekly%2Fmanage%3Ftab%3Dseeds",
    );
  });

  it("leaves it out for the home page or a path off this site", () => {
    expect(signInHref()).toBe("/sign-in");
    expect(signInHref("/")).toBe("/sign-in");
    expect(signInHref("https://evil.example")).toBe("/sign-in");
  });
});
