import { instantToZonedTime, zonedTimeToInstant } from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";
import { draftOf, NO_SCHEDULE, scheduleChange, scheduleToCreate } from "./draft";

describe("zonedTimeToInstant", () => {
  it("reads a wall-clock time in the zone, with daylight saving", () => {
    expect(zonedTimeToInstant("2027-03-13T19:00", "America/New_York").toISOString()).toBe(
      "2027-03-14T00:00:00.000Z",
    );
    expect(zonedTimeToInstant("2027-03-14T19:00", "America/New_York").toISOString()).toBe(
      "2027-03-14T23:00:00.000Z",
    );
    expect(zonedTimeToInstant("2027-03-14T19:00", "Asia/Kolkata").toISOString()).toBe(
      "2027-03-14T13:30:00.000Z",
    );
    expect(zonedTimeToInstant("2027-03-14T19:00", "UTC").toISOString()).toBe("2027-03-14T19:00:00.000Z");
  });

  it("reads the first of a time that happens twice, and moves on a time that doesn't exist", () => {
    // Clocks go back at 2 AM on Nov 7 2027 (EDT to EST): 1:30 AM happens twice.
    expect(zonedTimeToInstant("2027-11-07T01:30", "America/New_York").toISOString()).toBe(
      "2027-11-07T05:30:00.000Z",
    );
    // Clocks go forward at 2 AM on Mar 14 2027: 2:30 AM doesn't exist, and reads as 3:30 AM EDT.
    expect(zonedTimeToInstant("2027-03-14T02:30", "America/New_York").toISOString()).toBe(
      "2027-03-14T07:30:00.000Z",
    );
  });

  it("round-trips through instantToZonedTime", () => {
    const instant = zonedTimeToInstant("2027-06-01T08:15", "Australia/Sydney");
    expect(instantToZonedTime(instant, "Australia/Sydney")).toBe("2027-06-01T08:15");
  });
});

const saved = draftOf({ startsAt: "2027-03-14T23:00:00.000Z", timeZone: "America/New_York" }, false);

describe("draftOf", () => {
  it("is the venue's wall-clock time and its zone", () => {
    expect(saved).toEqual({ startsAt: "2027-03-14T19:00", timeZone: "America/New_York" });
  });

  it("holds no zone for a Tournament in an Event", () => {
    expect(
      draftOf({ startsAt: "2027-03-14T23:00:00.000Z", timeZone: "America/New_York" }, true).timeZone,
    ).toBe("");
    expect(draftOf(null, false)).toEqual(NO_SCHEDULE);
  });
});

describe("scheduleToCreate", () => {
  it("sends the zone in use for a standalone Tournament, and none in an Event", () => {
    expect(scheduleToCreate({ startsAt: "2027-03-14T19:00", timeZone: "" }, "Europe/Paris", false)).toEqual({
      startsAt: "2027-03-14T19:00",
      timeZone: "Europe/Paris",
    });
    expect(scheduleToCreate({ startsAt: "2027-03-14T19:00", timeZone: "" }, "Europe/Paris", true)).toEqual({
      startsAt: "2027-03-14T19:00",
    });
    expect(scheduleToCreate(NO_SCHEDULE, "Europe/Paris", false)).toBeUndefined();
  });
});

describe("scheduleChange", () => {
  it("is undefined when nothing changed", () => {
    expect(scheduleChange(saved, { ...saved }, "America/New_York", false)).toBeUndefined();
    expect(scheduleChange(NO_SCHEDULE, NO_SCHEDULE, "Europe/Paris", false)).toBeUndefined();
  });

  it("is null once cleared", () => {
    expect(scheduleChange(saved, { ...saved, startsAt: "" }, "America/New_York", false)).toBeNull();
  });

  it("sends the new time, or the new zone alone", () => {
    expect(
      scheduleChange(saved, { ...saved, startsAt: "2027-03-14T20:00" }, "America/New_York", false),
    ).toEqual({
      startsAt: "2027-03-14T20:00",
      timeZone: "America/New_York",
    });
    expect(scheduleChange(saved, { ...saved, timeZone: "Europe/Paris" }, "Europe/Paris", false)).toEqual({
      startsAt: "2027-03-14T19:00",
      timeZone: "Europe/Paris",
    });
  });
});
