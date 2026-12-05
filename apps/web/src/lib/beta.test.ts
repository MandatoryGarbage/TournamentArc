import { describe, expect, it } from "vitest";
import { betaNoindex } from "./beta";

describe("betaNoindex", () => {
  const env = (vars: Record<string, string>) => vars as unknown as NodeJS.ProcessEnv;

  it("is on by default in production and off elsewhere", () => {
    expect(betaNoindex(env({ NODE_ENV: "production" }))).toBe(true);
    expect(betaNoindex(env({ NODE_ENV: "development" }))).toBe(false);
    expect(betaNoindex(env({}))).toBe(false);
  });

  it("follows BETA_NOINDEX when it's set", () => {
    expect(betaNoindex(env({ NODE_ENV: "development", BETA_NOINDEX: "true" }))).toBe(true);
    expect(betaNoindex(env({ NODE_ENV: "production", BETA_NOINDEX: "false" }))).toBe(false);
    expect(betaNoindex(env({ NODE_ENV: "production", BETA_NOINDEX: "0" }))).toBe(false);
  });
});
