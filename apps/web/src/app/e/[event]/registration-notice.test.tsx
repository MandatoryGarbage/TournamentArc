import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderWithTheme } from "@/test/render";
import { RegistrationNotice, type RegistrationNoticeInput } from "./registration-notice";

const takes = { status: "DRAFT", takesRegistrations: true } as const;
const base: RegistrationNoticeInput = {
  slug: "fgc",
  published: true,
  registrationOpen: false,
  tournaments: [takes],
  unpublishedCount: 0,
  viewerRole: "EVENT_ADMIN",
};

function renderNotice(over: Partial<RegistrationNoticeInput>) {
  return renderWithTheme(<RegistrationNotice {...base} {...over} />);
}

describe("RegistrationNotice", () => {
  it("tells an Event Admin registration is closed, with a link to the control", () => {
    renderNotice({});

    expect(screen.getByText("Registration is closed. Players can't register yet.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Open registration in Event management" })).toHaveAttribute(
      "href",
      "/e/fgc/manage#registration",
    );
  });

  it("tells an Event Organizer an Event Admin can open it, with no link", () => {
    renderNotice({ viewerRole: "EVENT_ORGANIZER" });

    expect(screen.getByText("Registration is closed. Players can't register yet.")).toBeVisible();
    expect(screen.getByText("An Event Admin can open it.")).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("says to Publish first on an Unpublished Event, linking an Event Admin to Publish", () => {
    renderNotice({ published: false });

    expect(screen.getByText(/has to be Published before registration can be opened/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Publish the Event" })).toHaveAttribute(
      "href",
      "/e/fgc/manage#publishing",
    );
  });

  it("says to Publish first to an Organizer too, without a link", () => {
    renderNotice({ published: false, viewerRole: "EVENT_ORGANIZER" });

    expect(screen.getByText(/has to be Published before registration can be opened/)).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("says nothing once registration is open and a Tournament takes registrations", () => {
    const { container } = renderNotice({ registrationOpen: true });

    expect(container).toBeEmptyDOMElement();
  });

  it("tells staff why when registration is open but no Tournament is taking registrations", () => {
    renderNotice({
      registrationOpen: true,
      tournaments: [
        { status: "STARTED", takesRegistrations: false },
        { status: "DRAFT", takesRegistrations: false },
      ],
      viewerRole: "EVENT_ORGANIZER",
    });

    expect(
      screen.getByText("Registration is open, but no Tournament is taking registrations."),
    ).toBeVisible();
    expect(screen.getByText("1 has started; 1 has check-in open.")).toBeVisible();
  });

  it("accounts for Unpublished Tournaments, which never take registrations", () => {
    renderNotice({
      registrationOpen: true,
      tournaments: [{ status: "STARTED", takesRegistrations: false }],
      unpublishedCount: 1,
    });

    expect(screen.getByText("1 has started; 1 isn't Published yet.")).toBeVisible();
  });

  it("says so when every Tournament has started, or there are none", () => {
    const started = renderNotice({
      registrationOpen: true,
      tournaments: [{ status: "STARTED", takesRegistrations: false }],
    });
    expect(screen.getByText("1 has started.")).toBeVisible();
    started.unmount();

    renderNotice({ registrationOpen: true, tournaments: [] });
    expect(screen.getByText("The Event has no Tournaments yet.")).toBeVisible();
  });

  it("shows Players and signed-out visitors nothing, in any state", () => {
    for (const state of [
      { published: false },
      { registrationOpen: false },
      { registrationOpen: true, tournaments: [] },
    ]) {
      const { container, unmount } = renderNotice({ ...state, viewerRole: null });
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });
});
