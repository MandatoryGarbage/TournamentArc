import { describe, expect, it } from "vitest";
import { BACKOFF_MAX_MS, retryDelay } from "./backoff";

describe("retryDelay", () => {
  it("doubles from 2s and is capped at 60s", () => {
    const full = () => 1;
    expect([0, 1, 2, 3, 4, 5].map((n) => retryDelay(n, full))).toEqual([
      2000, 4000, 8000, 16000, 32000, 60000,
    ]);
    expect(retryDelay(6, full)).toBe(BACKOFF_MAX_MS);
    expect(retryDelay(1000, full)).toBe(BACKOFF_MAX_MS);
  });

  it("spreads each delay over its upper half with the jitter", () => {
    expect(retryDelay(2, () => 0)).toBe(4000);
    expect(retryDelay(2, () => 0.5)).toBe(6000);
    expect(retryDelay(10, () => 0)).toBe(30000);
  });

  it("treats a negative or fractional attempt as the first or the one below", () => {
    expect(retryDelay(-3, () => 1)).toBe(2000);
    expect(retryDelay(1.9, () => 1)).toBe(4000);
  });
});
