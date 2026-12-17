import { createEventInput } from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";
import { joinList, submitBlocker } from "./submit-blocker";

describe("joinList", () => {
  it("joins with commas and 'and'", () => {
    expect(joinList(["a name"])).toBe("a name");
    expect(joinList(["a name", "a start date"])).toBe("a name and a start date");
    expect(joinList(["a name", "a slug", "a location"])).toBe("a name, a slug and a location");
  });
});

describe("submitBlocker", () => {
  const required = (name: boolean, start: boolean) => [
    { what: "a name", missing: name },
    { what: "a start date", missing: start },
  ];

  it("names every required field still empty", () => {
    expect(submitBlocker({ required: required(true, true) })).toBe("Add a name and a start date to continue");
    expect(submitBlocker({ required: required(false, true) })).toBe("Add a start date to continue");
  });

  it("is null when nothing is missing and there is no schema", () => {
    expect(submitBlocker({ required: required(false, false) })).toBeNull();
  });

  it("then asks the server's schema, so a form can't enable Submit for what the server refuses", () => {
    const valid = { name: "Monthly", startDate: "2027-03-13", location: "Hall" };
    expect(submitBlocker({ schema: createEventInput, input: valid })).toBeNull();
    expect(submitBlocker({ schema: createEventInput, input: { ...valid, endDate: "2027-03-01" } })).toBe(
      "The end date can't be before the start date",
    );
    expect(submitBlocker({ schema: createEventInput, input: { ...valid, startDate: "2027-02-30" } })).toBe(
      "That date doesn't exist",
    );
  });

  it("reports missing fields before the schema's problems", () => {
    expect(submitBlocker({ required: required(true, false), schema: createEventInput, input: {} })).toBe(
      "Add a name to continue",
    );
  });
});
