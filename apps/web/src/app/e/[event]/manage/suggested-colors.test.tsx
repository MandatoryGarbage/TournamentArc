import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EventPage } from "@/server/event-page";
import { renderWithTheme } from "@/test/render";
import { EventBrandingSection } from "./branding-section";

// jsdom has no canvas: the loader answers with pixels made up for each image.
const pixelsByUrl = vi.hoisted(() => new Map<string, Uint8ClampedArray | Error>());
const loadImagePixels = vi.hoisted(() => vi.fn());
vi.mock("@/lib/images/load-pixels", () => ({ loadImagePixels }));

function pixels(...blocks: { color: [number, number, number, number?]; count: number }[]) {
  const data = blocks.flatMap(({ color, count }) =>
    Array.from({ length: count }, () => [color[0], color[1], color[2], color[3] ?? 255]).flat(),
  );
  return new Uint8ClampedArray(data);
}

const COLORFUL = pixels(
  { color: [29, 78, 216], count: 600 },
  { color: [245, 158, 11], count: 300 },
  { color: [22, 163, 74], count: 200 },
);
const GREY = pixels({ color: [0, 0, 0], count: 500 }, { color: [255, 255, 255], count: 500 });
const CLEAR = pixels({ color: [200, 30, 30, 0], count: 500 });

const event: EventPage = {
  eventId: "e1",
  name: "FGC Monthly",
  slug: "fgc-monthly",
  startDate: "2027-03-13",
  endDate: null,
  location: "Community Hall",
  timeZone: "America/New_York",
  description: null,
  descriptionImages: {},
  published: false,
  registrationOpen: false,
  checkInEnabledDefault: false,
  maxTournamentsPerPlayer: null,
  mainColor: null,
  accentColor: null,
  bannerImageId: null,
  logoImageId: null,
  status: "UPCOMING",
  viewerRole: "EVENT_ADMIN",
  tournaments: [],
  unpublishedTournamentCount: 0,
  players: [],
};

const saveOk = () => vi.fn(async () => ({ ok: true as const, value: { slug: "fgc-monthly" } }));
const noUpload = vi.fn();

function show(overrides: Partial<EventPage>, action = saveOk()) {
  return {
    action,
    ...renderWithTheme(
      <EventBrandingSection event={{ ...event, ...overrides }} action={action} upload={noUpload} />,
    ),
  };
}

beforeEach(() => {
  pixelsByUrl.clear();
  loadImagePixels.mockReset();
  loadImagePixels.mockImplementation(async (url: string) => {
    const found = pixelsByUrl.get(url);
    if (found instanceof Error) throw found;
    if (!found) throw new Error(`No pixels for ${url}`);
    return found;
  });
});

describe("Suggested colors", () => {
  it("offers pairs from the logo, as buttons named by their hex values", async () => {
    pixelsByUrl.set("/img/img-l/md", COLORFUL);
    show({ logoImageId: "img-l" });

    const group = await screen.findByRole("list", { name: "Suggested from your logo" });
    const buttons = within(group).getAllByRole("button");
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons[0]).toHaveAccessibleName("Use main #1d4ed8 and accent #f59e0b");
  });

  it("picking one fills both fields and the preview, and saves nothing", async () => {
    pixelsByUrl.set("/img/img-l/md", COLORFUL);
    const { user, action, container } = show({ logoImageId: "img-l" });

    await user.click(await screen.findByRole("button", { name: "Use main #1d4ed8 and accent #f59e0b" }));

    expect(screen.getByLabelText("Main color")).toHaveValue("#1d4ed8");
    expect(screen.getByLabelText("Accent color")).toHaveValue("#f59e0b");
    const preview = container.querySelector<HTMLElement>("[data-event-branding-preview]")!;
    expect(preview.style.getPropertyValue("--event-main")).toBe("#1d4ed8");
    expect(preview.style.getPropertyValue("--event-accent")).toBe("#f59e0b");
    expect(action).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Use main #1d4ed8 and accent #f59e0b" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Saving is the usual button.
    await user.click(screen.getByRole("button", { name: "Save branding" }));
    expect(action).toHaveBeenCalledWith({
      eventId: "e1",
      currentSlug: "fgc-monthly",
      mainColor: "#1d4ed8",
      accentColor: "#f59e0b",
    });
  });

  it("can be picked with the keyboard", async () => {
    pixelsByUrl.set("/img/img-l/md", COLORFUL);
    const { user } = show({ logoImageId: "img-l" });

    const first = await screen.findByRole("button", { name: "Use main #1d4ed8 and accent #f59e0b" });
    first.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByLabelText("Main color")).toHaveValue("#1d4ed8");

    await user.keyboard("{Tab}");
    expect(document.activeElement).toBe(screen.getAllByRole("button", { name: /^Use main/ })[1]);
    await user.keyboard(" ");
    expect(screen.getByLabelText("Accent color")).not.toHaveValue("#f59e0b");
  });

  it("never touches the saved colors by itself", async () => {
    pixelsByUrl.set("/img/img-l/md", COLORFUL);
    const { action } = show({ logoImageId: "img-l", mainColor: "#6d28d9", accentColor: "#facc15" });

    await screen.findByRole("list", { name: "Suggested from your logo" });

    expect(screen.getByLabelText("Main color")).toHaveValue("#6d28d9");
    expect(screen.getByLabelText("Accent color")).toHaveValue("#facc15");
    expect(screen.getByRole("button", { name: "Save branding" })).toBeDisabled();
    expect(action).not.toHaveBeenCalled();
  });

  it("uses the banner when there's no logo, and the logo when there are both", async () => {
    pixelsByUrl.set(
      "/img/img-b/sm",
      pixels({ color: [190, 24, 93], count: 700 }, { color: [8, 145, 178], count: 300 }),
    );
    pixelsByUrl.set("/img/img-l/md", COLORFUL);

    const banner = show({ bannerImageId: "img-b" });
    expect(await screen.findByRole("list", { name: "Suggested from your banner" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Use main #be185d and accent #0891b2" })).toBeVisible();
    banner.unmount();
    loadImagePixels.mockClear();

    show({ bannerImageId: "img-b", logoImageId: "img-l" });
    expect(await screen.findByRole("list", { name: "Suggested from your logo" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /#be185d/ })).toBeNull();
    expect(loadImagePixels).not.toHaveBeenCalledWith("/img/img-b/sm");
  });

  it.each([
    ["a greyscale image", GREY],
    ["a fully transparent image", CLEAR],
  ])("shows a note and no swatches for %s", async (_name, data) => {
    pixelsByUrl.set("/img/img-l/md", data);
    show({ logoImageId: "img-l" });

    expect(await screen.findByTestId("suggested-colors-note")).toHaveTextContent(/No suggested colors/);
    expect(screen.queryByRole("button", { name: /^Use main/ })).toBeNull();
    // Picking by hand still works.
    expect(screen.getByLabelText("Main color")).toBeEnabled();
  });

  it("shows the note, without an error, when the image can't be read", async () => {
    pixelsByUrl.set("/img/img-l/md", new Error("decode failed"));
    show({ logoImageId: "img-l" });

    expect(await screen.findByTestId("suggested-colors-note")).toBeVisible();
  });

  it("shows nothing without a logo or a banner", () => {
    show({});

    expect(screen.queryByTestId("suggested-colors")).toBeNull();
    expect(screen.queryByTestId("suggested-colors-note")).toBeNull();
    expect(loadImagePixels).not.toHaveBeenCalled();
  });

  it("follows the image: new suggestions when it's replaced, gone when both are removed", async () => {
    pixelsByUrl.set("/img/img-l/md", COLORFUL);
    pixelsByUrl.set(
      "/img/img-l2/md",
      pixels({ color: [190, 24, 93], count: 700 }, { color: [8, 145, 178], count: 300 }),
    );
    const action = saveOk();
    const view = renderWithTheme(
      <EventBrandingSection event={{ ...event, logoImageId: "img-l" }} action={action} upload={noUpload} />,
    );
    await screen.findByRole("button", { name: "Use main #1d4ed8 and accent #f59e0b" });

    view.rerender(
      <EventBrandingSection event={{ ...event, logoImageId: "img-l2" }} action={action} upload={noUpload} />,
    );
    expect(await screen.findByRole("button", { name: "Use main #be185d and accent #0891b2" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /#1d4ed8/ })).toBeNull();
    expect(action).not.toHaveBeenCalled();

    view.rerender(<EventBrandingSection event={event} action={action} upload={noUpload} />);
    expect(screen.queryByTestId("suggested-colors")).toBeNull();
    expect(screen.queryByTestId("suggested-colors-note")).toBeNull();
  });
});
