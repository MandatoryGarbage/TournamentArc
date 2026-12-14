import { afterEach, describe, expect, it, vi } from "vitest";
import { fitText } from "@/lib/og/font-coverage";
import type { Db } from "../operation";
import { renderCard } from "./render";

afterEach(() => vi.unstubAllGlobals());

describe("renderCard", () => {
  it("draws names with symbols that double as emoji without fetching anything", async () => {
    // The renderer reads its own wasm from a data: URL. Only a request over the network counts.
    const realFetch = globalThis.fetch;
    const requested: string[] = [];
    vi.stubGlobal("fetch", (url: unknown, init?: RequestInit) => {
      if (String(url).startsWith("data:")) return realFetch(url as string, init);
      requested.push(String(url));
      return Promise.reject(new Error("no network"));
    });
    const name = fitText("Cup \u203c \u2049 \u00a9 \u00ae \u2122 \u{1F525} #1", 80);
    const card = {
      name,
      title: "Tekken 8",
      context: null,
      body: { kind: "upcoming", start: null, participants: 2 },
    };

    const response = await renderCard({} as Db, card as Parameters<typeof renderCard>[1], null, {});

    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0);
    expect(requested).toEqual([]);
  });
});
