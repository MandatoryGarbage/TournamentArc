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

describe("EventBrandingSection", () => {
  it("starts from the saved colors, and saves only what changed", async () => {
    const action = saveOk();
    const { user } = renderWithTheme(
      <EventBrandingSection event={{ ...event, mainColor: "#6d28d9" }} action={action} upload={noUpload} />,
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
      <EventBrandingSection event={{ ...event, mainColor: "#6d28d9" }} action={action} upload={noUpload} />,
    );

    await user.click(screen.getByRole("button", { name: "Clear" }));
    await user.click(screen.getByRole("button", { name: "Save branding" }));

    expect(action).toHaveBeenCalledWith({ eventId: "e1", currentSlug: "fgc-monthly", mainColor: null });
  });

  it("refuses a malformed color before saving", async () => {
    const action = saveOk();
    const { user } = renderWithTheme(
      <EventBrandingSection event={event} action={action} upload={noUpload} />,
    );

    await user.type(screen.getByLabelText("Main color"), "purple");

    expect(screen.getByText(/Use a color like #1d4ed8/)).toBeVisible();
    expect(screen.getByText("Fix the colors above to continue")).toBeVisible();
    expect(screen.getByRole("button", { name: "Save branding" })).toBeDisabled();
  });

  it("previews the colors as they're typed, apart from a branded page", async () => {
    const { user, container } = renderWithTheme(
      <EventBrandingSection event={event} action={saveOk()} upload={noUpload} />,
    );
    expect(container.querySelector("[data-event-branding-preview]")).toBeNull();

    await user.type(screen.getByLabelText("Main color"), "#6d28d9");

    const preview = container.querySelector<HTMLElement>("[data-event-branding-preview]")!;
    expect(preview.style.getPropertyValue("--event-main")).toBe("#6d28d9");
    expect(container.querySelector("[data-event-branding]")).toBeNull();
  });
});

// The crop dialog needs a canvas and a real image, which jsdom has neither of: stand in for it with a
// button that "crops" at once. Its own behavior is for the browser check.
// How many extra bytes the fake crop produces, to make an oversized picture.
const crop = vi.hoisted(() => ({ extraBytes: 0 }));

vi.mock("@/components/images/image-crop-dialog", () => ({
  ImageCropDialog: ({
    open,
    aspect,
    onCropped,
  }: {
    open: boolean;
    aspect: number;
    onCropped: (blob: Blob) => void;
  }) =>
    open ? (
      <button
        type="button"
        onClick={() => onCropped(new Blob(["x", new Uint8Array(crop.extraBytes)], { type: "image/jpeg" }))}
      >
        Crop at {aspect.toFixed(2)}
      </button>
    ) : null,
}));

describe("EventBrandingSection: banner and logo", () => {
  const picture = new File(["x"], "picture.png", { type: "image/png" });
  const uploaded = (id: string) =>
    vi.fn(async (_form: FormData) => ({
      ok: true as const,
      value: { id, kind: "EVENT_BANNER" as const, urls: {} },
    }));

  it("offers Upload when there are none, and Replace and Remove, with a preview, when there are", () => {
    const { rerender } = renderWithTheme(
      <EventBrandingSection event={event} action={saveOk()} upload={noUpload} />,
    );
    expect(screen.getByRole("button", { name: "Upload banner" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Upload logo" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();

    rerender(
      <EventBrandingSection
        event={{ ...event, bannerImageId: "img-b", logoImageId: "img-l" }}
        action={saveOk()}
        upload={noUpload}
      />,
    );
    expect(screen.getByRole("img", { name: "Current banner" })).toHaveAttribute("src", "/img/img-b/sm");
    expect(screen.getByRole("img", { name: "Current logo" })).toHaveAttribute("src", "/img/img-l/sm");
    expect(screen.getByRole("button", { name: "Replace banner" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Remove logo" })).toBeVisible();
  });

  it("crops a banner to the 1200x630 shape, uploads it as an EVENT_BANNER, then saves its id", async () => {
    const action = saveOk();
    const upload = uploaded("img-new");
    const { user } = renderWithTheme(<EventBrandingSection event={event} action={action} upload={upload} />);

    await user.upload(screen.getByLabelText("Banner file"), picture);
    await user.click(await screen.findByRole("button", { name: "Crop at 1.90" }));

    expect(await screen.findByText("Banner saved")).toBeVisible();
    const form = upload.mock.calls[0]![0];
    expect(form.get("kind")).toBe("EVENT_BANNER");
    expect(form.get("file")).toBeInstanceOf(Blob);
    expect(action).toHaveBeenCalledWith({
      eventId: "e1",
      currentSlug: "fgc-monthly",
      bannerImageId: "img-new",
    });
  });

  it("crops a logo square", async () => {
    const action = saveOk();
    const upload = uploaded("img-logo");
    const { user } = renderWithTheme(<EventBrandingSection event={event} action={action} upload={upload} />);

    await user.upload(screen.getByLabelText("Logo file"), picture);
    await user.click(await screen.findByRole("button", { name: "Crop at 1.00" }));

    expect(await screen.findByText("Logo saved")).toBeVisible();
    expect(upload.mock.calls[0]![0].get("kind")).toBe("EVENT_LOGO");
    expect(action).toHaveBeenCalledWith({
      eventId: "e1",
      currentSlug: "fgc-monthly",
      logoImageId: "img-logo",
    });
  });

  it("removes with null", async () => {
    const action = saveOk();
    const { user } = renderWithTheme(
      <EventBrandingSection event={{ ...event, bannerImageId: "img-b" }} action={action} upload={noUpload} />,
    );

    await user.click(screen.getByRole("button", { name: "Remove banner" }));

    expect(action).toHaveBeenCalledWith({ eventId: "e1", currentSlug: "fgc-monthly", bannerImageId: null });
    expect(noUpload).not.toHaveBeenCalled();
  });

  it("shows why an upload was refused, and saves nothing", async () => {
    const action = saveOk();
    const upload = vi.fn(async () => ({
      ok: false as const,
      error: {
        kind: "RuleViolationError" as const,
        rule: "IMAGE_LIMIT_REACHED" as const,
        message: "You've uploaded 50 images in the last 24 hours. Try again after 14:30.",
      },
    }));
    const { user } = renderWithTheme(<EventBrandingSection event={event} action={action} upload={upload} />);

    await user.upload(screen.getByLabelText("Banner file"), picture);
    await user.click(await screen.findByRole("button", { name: "Crop at 1.90" }));

    expect(await screen.findByText(/uploaded 50 images in the last 24 hours/)).toBeVisible();
    expect(action).not.toHaveBeenCalled();
  });

  it("says a cropped banner over 5 MB is too large, without uploading it or offering Retry", async () => {
    crop.extraBytes = 7.5 * 1024 * 1024;
    try {
      const action = saveOk();
      const upload = uploaded("img-new");
      const { user } = renderWithTheme(
        <EventBrandingSection event={event} action={action} upload={upload} />,
      );

      await user.upload(screen.getByLabelText("Banner file"), picture);
      await user.click(await screen.findByRole("button", { name: "Crop at 1.90" }));

      expect(await screen.findByText("That image is 7.5 MB. The limit is 5 MB.")).toBeVisible();
      expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
      expect(upload).not.toHaveBeenCalled();
      expect(action).not.toHaveBeenCalled();
    } finally {
      crop.extraBytes = 0;
    }
  });

  it("retries a failed save without uploading the picture again", async () => {
    const action = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: { kind: "NetworkError" } })
      .mockResolvedValue({ ok: true, value: { slug: "fgc-monthly" } });
    const upload = uploaded("img-new");
    const { user } = renderWithTheme(<EventBrandingSection event={event} action={action} upload={upload} />);

    await user.upload(screen.getByLabelText("Banner file"), picture);
    await user.click(await screen.findByRole("button", { name: "Crop at 1.90" }));
    await user.click(await screen.findByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Banner saved")).toBeVisible();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(action).toHaveBeenCalledTimes(2);
  });
});
