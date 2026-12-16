import {
  FORMAT_NAMES,
  formatChainName,
  formatChainOf,
  PRESET_CHAINS,
  presetOfChain,
} from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";

// The Format chain (docs/specs/stage-sequences.md §2.1) and the five presets it contains.

const stages = (...formats: ("ROUND_ROBIN" | "SINGLE_ELIMINATION" | "DOUBLE_ELIMINATION")[]) =>
  formats.map((format) => ({ format }));

describe("formatChainOf", () => {
  it("counts a run of elimination Stages with the same Format once: they are one Bracket", () => {
    expect(formatChainOf(stages("SINGLE_ELIMINATION", "SINGLE_ELIMINATION", "SINGLE_ELIMINATION"))).toEqual([
      "SINGLE_ELIMINATION",
    ]);
  });

  it("counts every round robin Stage, and a Bracket on each side of a Format change", () => {
    expect(
      formatChainOf(stages("ROUND_ROBIN", "ROUND_ROBIN", "SINGLE_ELIMINATION", "DOUBLE_ELIMINATION")),
    ).toEqual(["ROUND_ROBIN", "ROUND_ROBIN", "SINGLE_ELIMINATION", "DOUBLE_ELIMINATION"]);
  });

  it("starts a new Bracket after a round robin Stage even in the same Format", () => {
    expect(formatChainOf(stages("DOUBLE_ELIMINATION", "ROUND_ROBIN", "DOUBLE_ELIMINATION"))).toEqual([
      "DOUBLE_ELIMINATION",
      "ROUND_ROBIN",
      "DOUBLE_ELIMINATION",
    ]);
  });
});

describe("formatChainName", () => {
  it("joins the Formats with an arrow", () => {
    expect(formatChainName(["ROUND_ROBIN", "ROUND_ROBIN", "DOUBLE_ELIMINATION"])).toBe(
      "Round robin → Round robin → Double Elimination",
    );
  });

  it("gives each of the five presets the name it has always had", () => {
    for (const [preset, chain] of Object.entries(PRESET_CHAINS)) {
      expect(formatChainName(chain)).toBe(FORMAT_NAMES[preset as keyof typeof FORMAT_NAMES]);
    }
  });
});

describe("presetOfChain", () => {
  it("finds the preset a chain is, and nothing for a custom one", () => {
    expect(presetOfChain(["ROUND_ROBIN", "DOUBLE_ELIMINATION"])).toBe("ROUND_ROBIN_DOUBLE_ELIMINATION");
    expect(presetOfChain(["ROUND_ROBIN"])).toBe("ROUND_ROBIN");
    expect(presetOfChain(["ROUND_ROBIN", "ROUND_ROBIN"])).toBeNull();
    expect(presetOfChain(["SINGLE_ELIMINATION", "ROUND_ROBIN"])).toBeNull();
    expect(presetOfChain(["SINGLE_ELIMINATION", "DOUBLE_ELIMINATION"])).toBeNull();
  });
});
