import { startRealtimeServer } from "@tournamentarc/realtime";
import { describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/health/route";

const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";

describe("GET /api/health", () => {
  it("is 200 while Postgres answers", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("is 503 when Postgres is down", async () => {
    const global = globalThis as { tournamentArcDb?: unknown };
    const real = global.tournamentArcDb;
    global.tournamentArcDb = { $queryRaw: () => Promise.reject(new Error("down")) };
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await GET();
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ ok: false });
    } finally {
      logged.mockRestore();
      global.tournamentArcDb = real;
    }
  });
});

describe("realtime GET /health", () => {
  it("is 200 while Redis answers", async () => {
    const server = await startRealtimeServer({ port: 0, redisUrl, webOrigins: [] });
    try {
      // The health client connects just after the server starts listening.
      await vi.waitFor(async () => {
        const response = await fetch(`http://localhost:${server.port}/health`);
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true });
      });
    } finally {
      await server.close();
    }
  });
});
