import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { EventPage } from "@/server/event-page";
import { renderWithTheme } from "@/test/render";
import { DeleteEvent } from "./delete-event";
import { EventPublishControl } from "./event-publish-control";
import { EventSettingsSection } from "./settings-section";

const replace = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace }) }));

const event: EventPage = {
  eventId: "e1",
  name: "FGC Monthly",
  slug: "fgc-monthly",
  startDate: "2027-03-13",
  endDate: "2027-03-14",
  location: "Community Hall",
  description: "Bring a setup.",
  published: false,
  registrationOpen: false,
  mainColor: null,
  accentColor: null,
  status: "UPCOMING",
  viewerRole: "EVENT_ADMIN",
  tournaments: [],
  players: [],
};

describe("EventSettingsSection", () => {
  const saveOk = (slug = "fgc-monthly") => vi.fn(async () => ({ ok: true as const, value: { slug } }));

  it("starts from the saved Event and only saves once something changed", async () => {
    const { user } = renderWithTheme(<EventSettingsSection event={event} action={saveOk()} />);

    expect(screen.getByLabelText("Name")).toHaveValue("FGC Monthly");
    expect(screen.getByLabelText("Start date")).toHaveValue("2027-03-13");
    expect(screen.getByLabelText(/End date/)).toHaveValue("2027-03-14");
    expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled();

    await user.type(screen.getByLabelText("Location"), " B");
    expect(screen.getByRole("button", { name: "Save settings" })).toBeEnabled();
  });

  it("saves just the fields that changed, clearing the end date and description with null", async () => {
    const action = saveOk();
    const { user } = renderWithTheme(<EventSettingsSection event={event} action={action} />);

    await user.clear(screen.getByLabelText(/End date/));
    await user.clear(screen.getByLabelText(/Description/));
    await user.type(screen.getByLabelText("Location"), "!");
    await user.click(screen.getByRole("button", { name: "Save settings" }));

    expect(action).toHaveBeenCalledWith({
      eventId: "e1",
      currentSlug: "fgc-monthly",
      location: "Community Hall!",
      endDate: null,
      description: null,
    });
    expect(await screen.findByText("Settings saved")).toBeVisible();
  });

  it("moves to the new address when the slug changed", async () => {
    const action = saveOk("fgc-monthly-13");
    const { user } = renderWithTheme(<EventSettingsSection event={event} action={action} />);

    await user.clear(screen.getByLabelText("Slug"));
    await user.type(screen.getByLabelText("Slug"), "fgc-monthly-13");
    await user.click(screen.getByRole("button", { name: "Save settings" }));

    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/e/fgc-monthly-13/manage"));
  });

  it("locks the slug once the Event is Published", () => {
    renderWithTheme(<EventSettingsSection event={{ ...event, published: true }} action={saveOk()} />);

    expect(screen.getByLabelText("Slug")).toBeDisabled();
    expect(screen.getByText("Locked while Published, so shared links keep working.")).toBeVisible();
  });
});

describe("EventPublishControl", () => {
  it("publishes an Unpublished Event, and unpublishes a Published one", async () => {
    const action = vi.fn(async ({ published }: { published: boolean }) => ({
      ok: true as const,
      value: { published },
    }));
    const { user, rerender } = renderWithTheme(
      <EventPublishControl eventId="e1" slug="fgc-monthly" published={false} action={action} />,
    );
    expect(screen.getByText("Unpublished")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Publish" }));
    expect(action).toHaveBeenLastCalledWith({ eventId: "e1", slug: "fgc-monthly", published: true });

    rerender(<EventPublishControl eventId="e1" slug="fgc-monthly" published action={action} />);
    await user.click(screen.getByRole("button", { name: "Unpublish" }));
    expect(action).toHaveBeenLastCalledWith({ eventId: "e1", slug: "fgc-monthly", published: false });
  });

  it("says why when a Tournament is still Published", async () => {
    const message = "The Event can only be Unpublished while none of its Tournaments is Published, and 1 is";
    const action = vi.fn(async () => ({
      ok: false as const,
      error: {
        kind: "RuleViolationError" as const,
        rule: "EVENT_HAS_PUBLISHED_TOURNAMENT" as const,
        message,
      },
    }));
    const { user } = renderWithTheme(
      <EventPublishControl eventId="e1" slug="fgc-monthly" published action={action} />,
    );

    await user.click(screen.getByRole("button", { name: "Unpublish" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
  });
});

describe("DeleteEvent", () => {
  const ok = () => vi.fn(async () => ({ ok: true as const, value: undefined }));

  it("is disabled for a Published Event, with a note to unpublish first", () => {
    renderWithTheme(<DeleteEvent eventId="e1" name="FGC Monthly" published action={ok()} />);

    expect(screen.getByRole("button", { name: "Delete Event" })).toBeDisabled();
    expect(screen.getByText(/Unpublish the Event first/)).toBeVisible();
  });

  it("only deletes once the Event's name is typed, then goes to /", async () => {
    const action = ok();
    const { user } = renderWithTheme(
      <DeleteEvent eventId="e1" name="FGC Monthly" published={false} action={action} />,
    );

    await user.click(screen.getByRole("button", { name: "Delete Event" }));
    const confirm = screen.getByRole("button", { name: "Delete Event", hidden: false });
    expect(confirm).toBeDisabled();

    await user.type(screen.getByLabelText(/Type the Event/), "FGC Monthly");
    expect(confirm).toBeEnabled();
    await user.click(confirm);

    expect(action).toHaveBeenCalledWith({ eventId: "e1" });
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/"));
  });
});
