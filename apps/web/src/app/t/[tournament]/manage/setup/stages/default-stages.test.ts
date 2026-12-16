import { describe, expect, it } from "vitest";
import type { SetupPage } from "@/server/setup-page";
import { stagesEdited } from "./default-stages";

const stage = (over: Partial<SetupPage["stages"][number]>): SetupPage["stages"][number] => ({
  stageId: "s1",
  number: 1,
  name: "Pools",
  slug: "pools",
  format: "ROUND_ROBIN",
  cut: null,
  poolCount: 1,
  defaultFirstTo: 3,
  firstToOverrides: [],
  qualifiersPerPool: null,
  tieBreakers: ["HEAD_TO_HEAD", "GAME_DIFFERENCE", "GAMES_WON"],
  ...over,
});
const setup = (preset: SetupPage["preset"], stages: SetupPage["stages"]) => ({
  preset,
  stages,
  title: { titleId: "t", name: "Tekken 8", defaultFirstTo: 3 },
});
const bracket = (over: Partial<SetupPage["stages"][number]> = {}) =>
  stage({ name: "Bracket", slug: "bracket", format: "DOUBLE_ELIMINATION", tieBreakers: [], ...over });

describe("stagesEdited", () => {
  it("is false for the Stages every Format starts with", () => {
    expect(stagesEdited(setup("ROUND_ROBIN", [stage({})]))).toBe(false);
    expect(stagesEdited(setup("DOUBLE_ELIMINATION", [bracket()]))).toBe(false);
    expect(
      stagesEdited(
        setup("ROUND_ROBIN_DOUBLE_ELIMINATION", [stage({ qualifiersPerPool: 2, cut: 2 }), bracket()]),
      ),
    ).toBe(false);
  });

  it.each([
    ["a new name", stage({ name: "Groups" })],
    ["another First To", stage({ defaultFirstTo: 2 })],
    ["reordered Tie-breakers", stage({ tieBreakers: ["GAMES_WON", "HEAD_TO_HEAD", "GAME_DIFFERENCE"] })],
    ["a removed Tie-breaker", stage({ tieBreakers: ["HEAD_TO_HEAD"] })],
  ])("is true after %s", (_, edited) => {
    expect(stagesEdited(setup("ROUND_ROBIN", [edited]))).toBe(true);
  });

  it("is true for a Bracket with several Stages, a Cut or Pools", () => {
    expect(stagesEdited(setup("DOUBLE_ELIMINATION", [bracket({ cut: 8 }), bracket()]))).toBe(true);
    expect(stagesEdited(setup("DOUBLE_ELIMINATION", [bracket({ cut: 8 })]))).toBe(true);
    expect(stagesEdited(setup("DOUBLE_ELIMINATION", [bracket({ poolCount: 2 })]))).toBe(true);
  });

  it("is always true for a custom sequence, which matches no preset", () => {
    expect(stagesEdited(setup(null, [stage({}), bracket()]))).toBe(true);
  });

  it("counts the Title's First To as the default", () => {
    expect(stagesEdited({ ...setup("DOUBLE_ELIMINATION", [bracket({ defaultFirstTo: 2 })]) })).toBe(true);
  });
});
