import { describe, expect, it } from "vitest";
import { manageHref, manageLanding, manageSections, sectionFromPath } from "./sections";

describe("manageSections", () => {
  it("gives an Admin Queue, Bracket, Participants and Setup, in that order", () => {
    expect(manageSections({ slug: "weekly", eventSlug: null }, "ADMIN")).toEqual([
      { section: "queue", label: "Queue", href: "/t/weekly/manage/queue" },
      { section: "bracket", label: "Bracket", href: "/t/weekly/manage/bracket" },
      { section: "participants", label: "Participants", href: "/t/weekly/manage/participants" },
      { section: "setup", label: "Setup", href: "/t/weekly/manage?setup" },
    ]);
  });

  it("leaves Setup out for an Organizer", () => {
    expect(manageSections({ slug: "weekly", eventSlug: null }, "ORGANIZER").map((s) => s.label)).toEqual([
      "Queue",
      "Bracket",
      "Participants",
    ]);
  });
});

describe("manageLanding", () => {
  it("opens on Setup in Draft and on Queue once Started, for an Admin", () => {
    expect(manageLanding("DRAFT", "ADMIN", false)).toBe("setup");
    expect(manageLanding("STARTED", "ADMIN", false)).toBe("queue");
    expect(manageLanding("COMPLETED", "ADMIN", false)).toBe("queue");
    expect(manageLanding("STARTED", "ADMIN", true)).toBe("setup");
  });

  it("always opens on Queue for an Organizer", () => {
    expect(manageLanding("DRAFT", "ORGANIZER", false)).toBe("queue");
    expect(manageLanding("STARTED", "ORGANIZER", true)).toBe("queue");
  });
});

describe("sectionFromPath", () => {
  it("finds the section a path is in", () => {
    expect(sectionFromPath("/t/weekly/manage", { slug: "weekly", eventSlug: null })).toBe("setup");
    expect(sectionFromPath("/t/weekly/manage/queue", { slug: "weekly", eventSlug: null })).toBe("queue");
    expect(sectionFromPath("/t/weekly/manage/participants/abc", { slug: "weekly", eventSlug: null })).toBe(
      "participants",
    );
  });

  it("is null outside the staff area or for an unknown section", () => {
    expect(sectionFromPath("/t/weekly", { slug: "weekly", eventSlug: null })).toBeNull();
    expect(sectionFromPath("/t/weekly/manage-it", { slug: "weekly", eventSlug: null })).toBeNull();
    expect(sectionFromPath("/t/weekly/manage/setup", { slug: "weekly", eventSlug: null })).toBeNull();
    expect(sectionFromPath("/t/other/manage/queue", { slug: "weekly", eventSlug: null })).toBeNull();
  });
});

it("manageHref", () => {
  expect(manageHref({ slug: "weekly", eventSlug: null })).toBe("/t/weekly/manage");
  expect(manageHref({ slug: "weekly", eventSlug: null }, "bracket")).toBe("/t/weekly/manage/bracket");
});
