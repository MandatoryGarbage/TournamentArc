import { describe, expect, it } from "vitest";
import type { PagePool, PageStage, TournamentPage } from "@/server/tournament-page";
import { buildOgMetadata } from "./og";

const pool = { poolId: "p1", number: 2, label: null } as unknown as PagePool;
const labelled = { poolId: "p2", number: 1, label: "Pool A" } as unknown as PagePool;
const stage = { name: "Top 8", status: "STARTED", slug: "top-8", pools: [pool] } as unknown as PageStage;
const page = {
  name: "Weekly #12",
  status: "STARTED",
  title: { titleId: "t", name: "Tekken 8" },
  participants: [{}, {}, {}],
} as unknown as TournamentPage;

describe("buildOgMetadata", () => {
  it("describes a Tournament with Title, status and Participants", () => {
    const m = buildOgMetadata(page);
    expect(m.title).toBe("Weekly #12");
    expect(m.description).toBe("Tekken 8 · Started · 3 Participants");
    expect(m.openGraph).toMatchObject({ title: "Weekly #12", description: m.description, type: "website" });
  });

  it("names the Stage and its status on a Stage page", () => {
    const m = buildOgMetadata({ ...page, status: "STARTED" }, { ...stage, status: "COMPLETED" } as PageStage);
    expect(m.title).toBe("Top 8 · Weekly #12");
    expect(m.description).toBe("Tekken 8 · Completed · 3 Participants");
  });

  it("names the Pool by label, or else by number", () => {
    expect(buildOgMetadata(page, stage, pool).title).toBe("Top 8, Pool 2 · Weekly #12");
    expect(buildOgMetadata(page, stage, labelled).title).toBe("Top 8, Pool A · Weekly #12");
  });

  it("uses the singular for one Participant", () => {
    const one = { ...page, participants: [{}] } as unknown as TournamentPage;
    expect(buildOgMetadata(one).description).toContain("1 Participant");
    expect(buildOgMetadata(one).description).not.toContain("Participants");
  });
});
