import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { EventPage } from "@/server/event-page";
import { renderWithTheme } from "@/test/render";
import { EventBrandingSection } from "./branding-section";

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
  mainColor: null,
  accentColor: null,
  status: "UPCOMING",
  viewerRole: "EVENT_ADMIN",
  tournaments: [],
  players: [],
};

const saveOk = () => vi.fn(async () => ({ ok: true as const, value: { slug: "fgc-monthly" } }));

describe("EventBrandingSection", () => {
  it("starts from the saved colors, and saves only what changed", async () => {
    const action = saveOk();
    const { user } = renderWithTheme(
      <EventBrandingSection event={{ ...event, mainColor: "#6d28d9" }} action={action} />,
    );

    expect(screen.getByLabelText("Main color")).toHaveValue("#6d28d9");
    expect(screen.getByLabelText("Accent color")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Save branding" })).toBeDisabled();

    await user.type(screen.getByLabelText("Accent color"), "#F59E0B");
    await user.click(screen.getByRole("button", { name: "Save branding" }));

    expect(action).toHaveBeenCalledWith({
      eventId: "e1",
      currentSlug: "fgc-monthly",
      accentColor: "#F59E0B",
    });
    expect(await screen.findByText("Branding saved")).toBeVisible();
  });

  it("clears a color with null", async () => {
    const action = saveOk();
    const { user } = renderWithTheme(
      <EventBrandingSection event={{ ...event, mainColor: "#6d28d9" }} action={action} />,
    );

    await user.click(screen.getByRole("button", { name: "Clear" }));
    await user.click(screen.getByRole("button", { name: "Save branding" }));

    expect(action).toHaveBeenCalledWith({ eventId: "e1", currentSlug: "fgc-monthly", mainColor: null });
  });

  it("refuses a malformed color before saving", async () => {
    const action = saveOk();
    const { user } = renderWithTheme(<EventBrandingSection event={event} action={action} />);

    await user.type(screen.getByLabelText("Main color"), "purple");

    expect(screen.getByText(/Use a color like #1d4ed8/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Save branding" })).toBeDisabled();
  });

  it("previews the colors as they're typed, apart from a branded page", async () => {
    const { user, container } = renderWithTheme(<EventBrandingSection event={event} action={saveOk()} />);
    expect(container.querySelector("[data-event-branding-preview]")).toBeNull();

    await user.type(screen.getByLabelText("Main color"), "#6d28d9");

    const preview = container.querySelector<HTMLElement>("[data-event-branding-preview]")!;
    expect(preview.style.getPropertyValue("--event-main")).toBe("#6d28d9");
    expect(container.querySelector("[data-event-branding]")).toBeNull();
  });
});
