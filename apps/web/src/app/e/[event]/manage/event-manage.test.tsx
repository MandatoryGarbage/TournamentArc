import { screen, within } from "@testing-library/react";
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
  timeZone: "America/New_York",
  description: "Bring a setup.",
  descriptionImages: {},
  published: false,
  registrationOpen: false,
  checkInEnabledDefault: false,
  mainColor: null,
  accentColor: null,
  bannerImageId: null,
  logoImageId: null,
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
  const props = { eventId: "e1", slug: "fgc-monthly", tournamentCount: 3, inProgressCount: 0 };
  const okAction = () =>
    vi.fn(async ({ published }: { published: boolean }) => ({
      ok: true as const,
      value: { published },
    }));

  it("says Publishing publishes its Tournaments too, and only publishes once confirmed", async () => {
    const action = okAction();
    const { user } = renderWithTheme(<EventPublishControl {...props} published={false} action={action} />);
    expect(screen.getByText("Unpublished")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Publish" }));
    const dialog = await screen.findByRole("dialog", { name: "Publish this Event?" });
    expect(dialog).toHaveTextContent("Its 3 Tournaments will be Published too");
    expect(action).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Publish Event" }));
    expect(action).toHaveBeenLastCalledWith({ eventId: "e1", slug: "fgc-monthly", published: true });
  });

  it("says how many Tournaments are in progress in one combined Unpublish confirm", async () => {
    const action = okAction();
    const { user } = renderWithTheme(
      <EventPublishControl {...props} inProgressCount={2} published action={action} />,
    );

    await user.click(screen.getByRole("button", { name: "Unpublish" }));
    const dialog = await screen.findByRole("dialog", { name: "Unpublish this Event?" });
    expect(dialog).toHaveTextContent("Its 3 Tournaments are Unpublished too");
    expect(dialog).toHaveTextContent("2 Tournaments are in progress");
    expect(dialog).toHaveTextContent(/results are\s+paused until you Publish the Event again/);
    expect(action).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Unpublish Event" }));
    expect(action).toHaveBeenLastCalledWith({ eventId: "e1", slug: "fgc-monthly", published: false });
  });

  it("doesn't mention in-progress Tournaments when there are none, and can be cancelled", async () => {
    const action = okAction();
    const { user } = renderWithTheme(<EventPublishControl {...props} published action={action} />);

    await user.click(screen.getByRole("button", { name: "Unpublish" }));
    const dialog = await screen.findByRole("dialog", { name: "Unpublish this Event?" });
    expect(dialog).not.toHaveTextContent(/in progress/);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(action).not.toHaveBeenCalled();
  });
});

describe("DeleteEvent", () => {
  const ok = () => vi.fn(async () => ({ ok: true as const, value: undefined }));
  const props = { eventId: "e1", name: "FGC Monthly" };

  it("is available for a Published Event with Tournaments: there's no need to Unpublish or empty it first", () => {
    renderWithTheme(
      <DeleteEvent {...props} tournamentCount={4} inProgressCount={1} completedCount={1} action={ok()} />,
    );

    expect(screen.getByRole("button", { name: "Delete Event" })).toBeEnabled();
  });

  it("asks only for a simple confirm when none of its Tournaments has started, then goes to /", async () => {
    const action = ok();
    push.mockClear();
    const { user } = renderWithTheme(
      <DeleteEvent {...props} tournamentCount={2} inProgressCount={0} completedCount={0} action={action} />,
    );

    await user.click(screen.getByRole("button", { name: "Delete Event" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Its 2 Tournaments will be deleted with it");
    expect(screen.queryByLabelText(/Type the Event/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete Event", hidden: false }));

    expect(action).toHaveBeenCalledWith({ eventId: "e1" });
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/"));
  });

  it("needs the Event's name typed once a Tournament is in progress or Completed, and says how many are", async () => {
    const action = ok();
    push.mockClear();
    const { user } = renderWithTheme(
      <DeleteEvent {...props} tournamentCount={4} inProgressCount={2} completedCount={1} action={action} />,
    );

    await user.click(screen.getByRole("button", { name: "Delete Event" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("2 in progress and 1 Completed");
    expect(dialog).toHaveTextContent(/Matches, results and Participants/);
    expect(dialog).toHaveTextContent(/no way to undo\s+this from the app/);
    const confirm = screen.getByRole("button", { name: "Delete Event", hidden: false });
    expect(confirm).toBeDisabled();

    await user.type(screen.getByLabelText(/Type the Event/), "FGC Monthly");
    expect(confirm).toBeEnabled();
    await user.click(confirm);

    expect(action).toHaveBeenCalledWith({ eventId: "e1" });
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/"));
  });
});
