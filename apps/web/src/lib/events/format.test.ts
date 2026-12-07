import { describe, expect, it } from "vitest";
import { formatEventDate, formatEventDates } from "./format";

describe("formatEventDates", () => {
  it("writes a one-day Event's date", () => {
    expect(formatEventDate("2027-03-14")).toBe("Mar 14, 2027");
    expect(formatEventDates("2027-03-14", null)).toBe("Mar 14, 2027");
    expect(formatEventDates("2027-03-14", "2027-03-14")).toBe("Mar 14, 2027");
  });

  it("shortens a weekend within one month", () => {
    expect(formatEventDates("2027-03-13", "2027-03-14")).toBe("Mar 13 – 14, 2027");
  });

  it("writes both dates in full when they're in different months or years", () => {
    expect(formatEventDates("2027-03-31", "2027-04-01")).toBe("Mar 31, 2027 – Apr 1, 2027");
    expect(formatEventDates("2027-12-31", "2028-01-01")).toBe("Dec 31, 2027 – Jan 1, 2028");
  });
});
