import { describe, expect, it } from "vitest";
import { manageHref, manageSections, sectionFromPath } from "./manage/sections";
import { poolHref, stageHref, tournamentHref, tournamentManageHref } from "./tournament-paths";

const standalone = { slug: "weekly", eventSlug: null };
const inEvent = { slug: "sf6", eventSlug: "fgc-monthly" };

describe("a Tournament's URLs", () => {
  it("are /t/{tournament} when standalone, and /e/{event}/{tournament} in an Event", () => {
    expect(tournamentHref(standalone)).toBe("/t/weekly");
    expect(tournamentHref(inEvent)).toBe("/e/fgc-monthly/sf6");
    expect(tournamentManageHref(standalone)).toBe("/t/weekly/manage");
    expect(tournamentManageHref(inEvent)).toBe("/e/fgc-monthly/sf6/manage");
  });

  it("carry through to its Stages, Pools and staff sections", () => {
    expect(stageHref(inEvent, "top-8")).toBe("/e/fgc-monthly/sf6/top-8");
    expect(poolHref(inEvent, "pools", { label: "A B", number: 1 })).toBe("/e/fgc-monthly/sf6/pools/A%20B");
    expect(poolHref(standalone, "pools", { label: null, number: 2 })).toBe("/t/weekly/pools/2");
    expect(manageHref(inEvent, "queue")).toBe("/e/fgc-monthly/sf6/manage/queue");
    expect(manageHref(inEvent, "setup")).toBe("/e/fgc-monthly/sf6/manage?setup");
    expect(manageSections(inEvent, "ORGANIZER").map((s) => s.href)).toEqual([
      "/e/fgc-monthly/sf6/manage/queue",
      "/e/fgc-monthly/sf6/manage/bracket",
      "/e/fgc-monthly/sf6/manage/participants",
    ]);
  });

  it("tell which staff section a path is in", () => {
    expect(sectionFromPath("/e/fgc-monthly/sf6/manage", inEvent)).toBe("setup");
    expect(sectionFromPath("/e/fgc-monthly/sf6/manage/bracket", inEvent)).toBe("bracket");
    expect(sectionFromPath("/t/sf6/manage/bracket", inEvent)).toBeNull();
  });
});
