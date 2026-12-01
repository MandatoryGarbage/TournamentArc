import { describe, expect, it } from "vitest";
import { moveToSeed } from "./order";

describe("moveToSeed", () => {
  const ids = ["a", "b", "c", "d"];

  it("moves someone up and shifts the others down", () => {
    expect(moveToSeed(ids, "d", 2)).toEqual(["a", "d", "b", "c"]);
  });

  it("moves someone down and shifts the others up", () => {
    expect(moveToSeed(ids, "a", 3)).toEqual(["b", "c", "a", "d"]);
  });

  it("clamps to the first and last Seed", () => {
    expect(moveToSeed(ids, "c", 0)).toEqual(["c", "a", "b", "d"]);
    expect(moveToSeed(ids, "b", 99)).toEqual(["a", "c", "d", "b"]);
  });

  it("ignores an unknown Participant", () => {
    expect(moveToSeed(ids, "z", 1)).toEqual(ids);
  });
});
