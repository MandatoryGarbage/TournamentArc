import { describe, expect, it } from "vitest";
import { parseTakeDownTarget } from "./take-down-target";

const ORIGIN = "https://tournamentarc.example";
const parse = (raw: string) => parseTakeDownTarget(raw, ORIGIN);

describe("parseTakeDownTarget", () => {
  it("reads a Tournament link, a page under it, and manage, with or without the site's origin", () => {
    const weekly = { type: "tournament", slug: "weekly-12", eventSlug: null };
    expect(parse("/t/weekly-12")).toEqual(weekly);
    expect(parse("/t/weekly-12/")).toEqual(weekly);
    expect(parse("/t/weekly-12/manage")).toEqual(weekly);
    expect(parse("/t/weekly-12/main/pool-a")).toEqual(weekly);
    expect(parse("https://tournamentarc.example/t/weekly-12/manage/settings")).toEqual(weekly);
    expect(parse("  https://tournamentarc.example/t/weekly-12?x=1#top  ")).toEqual(weekly);
    expect(parse("/t/weekly-12?x=1#top")).toEqual(weekly);
  });

  it("reads an Event link and its other pages, manage included, as the Event", () => {
    const monthly = { type: "event", slug: "monthly" };
    expect(parse("/e/monthly")).toEqual(monthly);
    expect(parse("https://tournamentarc.example/e/monthly")).toEqual(monthly);
    expect(parse("/e/monthly/manage")).toEqual(monthly);
    expect(parse("/e/monthly/manage/new")).toEqual(monthly);
  });

  it("reads /e/{event}/{tournament} and pages under it as that one Tournament inside the Event", () => {
    const inEvent = { type: "tournament", slug: "singles", eventSlug: "monthly" };
    expect(parse("/e/monthly/singles")).toEqual(inEvent);
    expect(parse("https://tournamentarc.example/e/monthly/singles/manage")).toEqual(inEvent);
    expect(parse("/e/monthly/singles/main/pool-a")).toEqual(inEvent);
  });

  it("rejects an invalid third segment under an Event", () => {
    expect(parse("/e/monthly/Not_A_Slug")).toBeNull();
  });

  it("reads an Image link, with or without the origin", () => {
    const image = { type: "image", imageId: "cm1abcXYZ" };
    expect(parse("/img/cm1abcXYZ/md")).toEqual(image);
    expect(parse("https://tournamentarc.example/img/cm1abcXYZ/lg?x=1")).toEqual(image);
    expect(parse("/img/cm1abcXYZ/md/")).toEqual(image);
  });

  it("reads a bare slug as a slug that could be a Tournament or an Event", () => {
    expect(parse("weekly")).toEqual({ type: "slug", slug: "weekly" });
    expect(parse("  weekly-12 ")).toEqual({ type: "slug", slug: "weekly-12" });
  });

  it.each([
    "",
    "   ",
    "Weekly 12",
    "Weekly",
    "weekly--12",
    "-weekly",
    "weekly/extra",
    "/",
    "/t",
    "/t/",
    "/e",
    "/t/Not_A_Slug",
    "/img/cm1abc",
    "/img/cm1abc/md/extra",
    "/img/bad id/md",
    "/img/cm1abc/MD",
    "/account",
    "/t//weekly",
    "//evil.example/t/weekly",
    "https://evil.example/t/weekly",
    "http://tournamentarc.example/t/weekly",
    "https://tournamentarc.example.evil.example/t/weekly",
    "https://user:pw@tournamentarc.example/t/weekly",
    "ftp://tournamentarc.example/t/weekly",
    "javascript:alert(1)",
    "https://",
  ])("rejects %j", (raw) => {
    expect(parse(raw)).toBeNull();
  });
});
