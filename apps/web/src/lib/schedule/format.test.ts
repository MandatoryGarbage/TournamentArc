import { describe, expect, it } from "vitest";
import { formatLocalTime, formatVenueTime } from "./format";

// 7 PM on Sat Mar 13 2027 in New York (EST, UTC-5): midnight UTC on the 14th.
const startsAt = "2027-03-14T00:00:00.000Z";

describe("formatVenueTime", () => {
  it("shows the day, the time and the zone, in the venue's zone", () => {
    expect(formatVenueTime(startsAt, "America/New_York")).toBe("Sat, Mar 13 · 7:00 PM EST");
  });

  it("follows daylight saving", () => {
    expect(formatVenueTime("2027-07-10T23:00:00.000Z", "America/New_York")).toBe("Sat, Jul 10 · 7:00 PM EDT");
  });

  it("puts the day where the venue is, not where the server is", () => {
    expect(formatVenueTime(startsAt, "Asia/Tokyo")).toMatch(/^Sun, Mar 14 · 9:00 AM /);
  });
});

describe("formatLocalTime", () => {
  it("gives the viewer's time when their zone differs", () => {
    expect(formatLocalTime(startsAt, "America/New_York", "America/Los_Angeles")).toBe("4:00 PM your time");
  });

  it("adds the day when it's a different day for the viewer", () => {
    expect(formatLocalTime(startsAt, "America/New_York", "Europe/London")).toBe(
      "Sun, Mar 14 · 12:00 AM your time",
    );
  });

  it("is null in the venue's own zone", () => {
    expect(formatLocalTime(startsAt, "America/New_York", "America/New_York")).toBeNull();
  });

  it("is null for another zone that reads the same, such as Toronto and New York", () => {
    expect(formatLocalTime(startsAt, "America/New_York", "America/Toronto")).toBeNull();
  });
});
