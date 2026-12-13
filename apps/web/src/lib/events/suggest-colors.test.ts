import { describe, expect, it } from "vitest";
import { colorDistance, MAX_PAIRS, suggestColorPairs } from "./suggest-colors";

type Block = { color: [number, number, number, number?]; pixels: number };

/** RGBA pixels made of runs of one color each. */
function image(...blocks: Block[]): Uint8ClampedArray {
  const total = blocks.reduce((sum, block) => sum + block.pixels, 0);
  const data = new Uint8ClampedArray(total * 4);
  let at = 0;
  for (const { color, pixels } of blocks) {
    for (let i = 0; i < pixels; i++) {
      data.set([color[0], color[1], color[2], color[3] ?? 255], at);
      at += 4;
    }
  }
  return data;
}

const BLUE: Block["color"] = [29, 78, 216];
const AMBER: Block["color"] = [245, 158, 11];
const GREEN: Block["color"] = [22, 163, 74];

describe("suggestColorPairs", () => {
  it("pairs the prominent colors, the one with more of the image as the main color", () => {
    const pairs = suggestColorPairs(image({ color: BLUE, pixels: 600 }, { color: AMBER, pixels: 300 }));

    expect(pairs).toEqual([{ main: "#1d4ed8", accent: "#f59e0b" }]);
  });

  it("offers several distinct pairs from a colorful image, in lowercase #rrggbb, at most MAX_PAIRS", () => {
    const pairs = suggestColorPairs(
      image(
        { color: BLUE, pixels: 500 },
        { color: AMBER, pixels: 300 },
        { color: GREEN, pixels: 200 },
        { color: [190, 24, 93], pixels: 150 },
        { color: [124, 58, 237], pixels: 100 },
      ),
    );

    expect(pairs.length).toBeGreaterThan(1);
    expect(pairs.length).toBeLessThanOrEqual(MAX_PAIRS);
    expect(pairs[0]).toEqual({ main: "#1d4ed8", accent: "#f59e0b" });
    for (const pair of pairs) {
      expect(pair.main).toMatch(/^#[0-9a-f]{6}$/);
      expect(pair.accent).toMatch(/^#[0-9a-f]{6}$/);
      expect(pair.main).not.toBe(pair.accent);
    }
    const keys = pairs.map((pair) => `${pair.main}/${pair.accent}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("skips white, black and greys", () => {
    const pairs = suggestColorPairs(
      image(
        { color: [255, 255, 255], pixels: 4000 },
        { color: [8, 8, 8], pixels: 2000 },
        { color: [128, 128, 128], pixels: 1000 },
        { color: [235, 235, 238], pixels: 1000 },
        { color: BLUE, pixels: 300 },
        { color: AMBER, pixels: 200 },
      ),
    );

    expect(pairs).toEqual([{ main: "#1d4ed8", accent: "#f59e0b" }]);
  });

  it("offers nothing for a black and white or greyscale image", () => {
    const grey = image(
      { color: [0, 0, 0], pixels: 500 },
      { color: [255, 255, 255], pixels: 500 },
      { color: [100, 100, 100], pixels: 300 },
      { color: [180, 180, 180], pixels: 300 },
    );

    expect(suggestColorPairs(grey)).toEqual([]);
  });

  it("offers nothing for a fully transparent or an empty image", () => {
    expect(suggestColorPairs(image({ color: [200, 30, 30, 0], pixels: 1000 }))).toEqual([]);
    expect(suggestColorPairs(new Uint8ClampedArray(0))).toEqual([]);
  });

  it("ignores transparent pixels, whatever color they hold", () => {
    const pairs = suggestColorPairs(
      image(
        { color: GREEN, pixels: 3000 },
        { color: [220, 20, 60, 0], pixels: 5000 },
        { color: [220, 20, 60, 40], pixels: 5000 },
        { color: AMBER, pixels: 1000 },
      ),
    );

    expect(pairs).toEqual([{ main: "#16a34a", accent: "#f59e0b" }]);
  });

  it("offers nothing when the colors are almost the same", () => {
    const pairs = suggestColorPairs(
      image(
        { color: [29, 78, 216], pixels: 500 },
        { color: [31, 80, 218], pixels: 400 },
        { color: [34, 84, 214], pixels: 300 },
      ),
    );

    expect(pairs).toEqual([]);
  });

  it("never pairs a color with a near twin of itself", () => {
    const pairs = suggestColorPairs(
      image(
        { color: BLUE, pixels: 600 },
        { color: [40, 90, 222], pixels: 500 },
        { color: AMBER, pixels: 300 },
      ),
    );

    expect(pairs).toEqual([{ main: expect.stringMatching(/^#/), accent: "#f59e0b" }]);
    for (const pair of pairs) expect(colorDistance(hex(pair.main), hex(pair.accent))).toBeGreaterThan(30);
  });

  it("ignores a few stray pixels", () => {
    const pairs = suggestColorPairs(image({ color: BLUE, pixels: 5000 }, { color: AMBER, pixels: 20 }));

    expect(pairs).toEqual([]);
  });
});

function hex(value: string) {
  return {
    r: parseInt(value.slice(1, 3), 16),
    g: parseInt(value.slice(3, 5), 16),
    b: parseInt(value.slice(5, 7), 16),
  };
}
