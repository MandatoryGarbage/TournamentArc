import { describe, expect, it } from "vitest";
import { normalizeTitleName } from "@tournamentarc/shared";

describe("normalizeTitleName", () => {
  it("ignores case, accents, spacing and punctuation", () => {
    expect(normalizeTitleName("Tekken 8")).toBe("tekken8");
    expect(normalizeTitleName("  TEKKEN-8! ")).toBe("tekken8");
    expect(normalizeTitleName("Pokémon Unite")).toBe("pokemonunite");
    expect(normalizeTitleName("Guilty Gear -Strive-")).toBe("guiltygearstrive");
  });

  it("is empty when there is only punctuation or spacing", () => {
    expect(normalizeTitleName("!!! ... --")).toBe("");
  });

  it("keeps marks that change a letter outside Latin, so different names stay different", () => {
    expect(normalizeTitleName("バトル")).not.toBe(normalizeTitleName("ハトル"));
    expect(normalizeTitleName("パ")).not.toBe(normalizeTitleName("ハ"));
    expect(normalizeTitleName("हिन्दी")).not.toBe(normalizeTitleName("हनद"));
  });

  it("keeps + and #, so C++ and C# stay different from C", () => {
    const names = ["C", "C++", "C#"].map(normalizeTitleName);
    expect(new Set(names).size).toBe(3);
  });

  it("keeps letters outside ASCII", () => {
    expect(normalizeTitleName("ストリートファイター6")).toBe("ストリートファイター6");
  });
});
