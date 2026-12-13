import { avatarSrc } from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";

describe("avatarSrc", () => {
  it("prefers the custom avatar, then the Discord one, then nothing", () => {
    expect(avatarSrc({ avatarImageId: "abc", image: "https://cdn.discordapp.com/a.png" }, "sm")).toBe(
      "/img/abc/sm",
    );
    expect(avatarSrc({ avatarImageId: null, image: "https://cdn.discordapp.com/a.png" }, "md")).toBe(
      "https://cdn.discordapp.com/a.png",
    );
    expect(avatarSrc({ avatarImageId: null, image: null }, "sm")).toBeNull();
    expect(avatarSrc({}, "sm")).toBeNull();
  });
});
