import { isTimeZone, zonedTimeToInstant } from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";

describe("isTimeZone", () => {
  it("takes both the old and the new spelling of a zone", () => {
    for (const zone of [
      "UTC",
      "Asia/Kolkata",
      "Asia/Calcutta",
      "Europe/Kyiv",
      "America/Argentina/Buenos_Aires",
    ])
      expect(isTimeZone(zone), zone).toBe(true);
  });

  it("refuses made-up names, offsets and abbreviations", () => {
    for (const zone of ["", "Mars/Olympus", "+05:00", "EST"]) expect(isTimeZone(zone), zone).toBe(false);
  });
});

describe("zonedTimeToInstant", () => {
  const at = (local: string, zone: string) => zonedTimeToInstant(local, zone).toISOString();

  it("reads a time that happens twice as the first, east and west of UTC", () => {
    expect(at("2027-10-31T02:00", "Europe/Paris")).toBe("2027-10-31T00:00:00.000Z");
    expect(at("2027-11-07T01:30", "America/New_York")).toBe("2027-11-07T05:30:00.000Z");
  });

  it("reads a time the clocks skip as if they had already moved", () => {
    expect(at("2027-03-28T02:30", "Europe/Paris")).toBe("2027-03-28T01:30:00.000Z");
    expect(at("2027-03-14T02:30", "America/New_York")).toBe("2027-03-14T07:30:00.000Z");
  });
});
