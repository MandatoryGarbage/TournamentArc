import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TournamentPage } from "@/server/tournament-page";
import type { Card } from "@/lib/og/card";
import { buildEventMetadata } from "./event-og";
import { buildOgMetadata } from "./og";

// Link previews of an Event (events spec §2.2): the banner is the image of a large card, the logo alone
// is the image of a small one, and neither leaves the text-only tags. Its Tournaments use a generated card.

const event = {
  name: "FGC Monthly #12",
  startDate: "2027-03-13",
  endDate: null,
  location: "Community Hall",
  bannerImageId: null,
  logoImageId: null,
};
const tournament = {
  name: "Weekly #12",
  status: "STARTED",
  title: { titleId: "t", name: "Tekken 8" },
  participants: [{}],
  eventBannerImageId: null,
  eventLogoImageId: null,
} as unknown as TournamentPage;

beforeEach(() => vi.stubEnv("BETTER_AUTH_URL", "https://arc.example/"));
afterEach(() => vi.unstubAllEnvs());

describe("buildEventMetadata images", () => {
  it("uses the banner as a large card, at its Open Graph size, with an absolute URL", () => {
    const m = buildEventMetadata({ ...event, bannerImageId: "ban1", logoImageId: "logo1" });

    expect(m.openGraph?.images).toEqual([
      { url: "https://arc.example/img/ban1/lg", width: 1200, height: 630 },
    ]);
    expect(m.twitter).toMatchObject({
      card: "summary_large_image",
      images: ["https://arc.example/img/ban1/lg"],
      title: "FGC Monthly #12",
    });
  });

  it("falls back to the logo as a small card", () => {
    const m = buildEventMetadata({ ...event, logoImageId: "logo1" });

    expect(m.openGraph?.images).toEqual([
      { url: "https://arc.example/img/logo1/md", width: 384, height: 384 },
    ]);
    expect(m.twitter).toMatchObject({ card: "summary", images: ["https://arc.example/img/logo1/md"] });
  });

  it("stays text-only with neither", () => {
    const m = buildEventMetadata(event);

    expect(m.openGraph).not.toHaveProperty("images");
    expect(m.twitter).toEqual({
      card: "summary",
      title: "FGC Monthly #12",
      description: "Mar 13, 2027 · Community Hall",
    });
  });
});

describe("buildOgMetadata for a Tournament in an Event", () => {
  // The card is generated (src/lib/og/card.ts), branded with the Event, and it replaces the banner.
  const card: Card = {
    name: "Weekly #12",
    title: "Tekken 8",
    context: null,
    event: "FGC",
    body: { kind: "completed", podium: [] },
  };
  const image = { card, version: "abc123", path: "/og/e/monthly/weekly" };

  it("uses the generated card as a large image, not the Event's banner or logo", () => {
    const m = buildOgMetadata(
      { ...tournament, eventBannerImageId: "ban1", eventLogoImageId: "logo1" },
      null,
      null,
      image,
    );
    const url = "https://arc.example/og/e/monthly/weekly?v=abc123";
    expect(m.twitter).toMatchObject({
      card: "summary_large_image",
      images: [expect.objectContaining({ url })],
    });
    expect(m.openGraph?.images).toEqual([expect.objectContaining({ url, width: 1200, height: 630 })]);
    expect(JSON.stringify(m)).not.toContain("/img/");
    expect(m.title).toBe("Weekly #12");
  });

  it("stays text-only without a card", () => {
    const m = buildOgMetadata(tournament);

    expect(m.openGraph).not.toHaveProperty("images");
    expect(m.twitter).toMatchObject({ card: "summary" });
    expect(m.twitter).not.toHaveProperty("images");
  });
});
