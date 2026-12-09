import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { EventStaffMember } from "@/server/event-staff";
import { renderWithTheme } from "@/test/render";
import { EventStaffPanel, type EventStaffActions } from "./event-staff-panel";

// The actions file is "use server" and reaches for the database; the tests pass their own.
vi.mock("../event-staff-actions", () => ({
  changeEventStaffRoleAction: vi.fn(),
  removeEventStaffAction: vi.fn(),
  createEventInviteAction: vi.fn(),
  revokeEventInviteAction: vi.fn(),
}));

function fakeActions(overrides: Partial<EventStaffActions> = {}): EventStaffActions {
  return {
    changeRole: vi.fn(async (i) => ({ ok: true as const, value: { role: i.role } })),
    remove: vi.fn(async () => ({ ok: true as const, value: { removed: true as const } })),
    createInvite: vi.fn(async (i) => ({
      ok: true as const,
      value: { token: "tok123", role: i.role, expiresAt: "2026-12-08T10:00:00.000Z" },
    })),
    revokeInvite: vi.fn(async () => ({ ok: true as const, value: { revoked: true as const } })),
    ...overrides,
  };
}

const members: EventStaffMember[] = [
  { userId: "u1", name: "Ann", eventRole: "EVENT_ADMIN", tournamentRoles: [] },
  {
    userId: "u2",
    name: "Bo",
    eventRole: "EVENT_ORGANIZER",
    tournamentRoles: [{ tournamentId: "t1", name: "Singles", slug: "singles", role: "ADMIN" }],
  },
  {
    userId: "u3",
    name: "Cy",
    eventRole: null,
    tournamentRoles: [{ tournamentId: "t2", name: "Doubles", slug: "doubles", role: "ORGANIZER" }],
  },
];

function renderPanel(props: Partial<Parameters<typeof EventStaffPanel>[0]> = {}) {
  return renderWithTheme(
    <EventStaffPanel
      eventId="e1"
      slug="fgc-monthly"
      readOnly={false}
      currentUserId="u1"
      members={members}
      invites={[]}
      actions={fakeActions()}
      {...props}
    />,
  );
}

describe("EventStaffPanel", () => {
  it("shows both levels: the Event role and the Tournament roles", () => {
    renderPanel();

    const bo = screen.getByRole("listitem", { name: "Bo" });
    expect(within(bo).getByText("Event Organizer")).toBeVisible();
    expect(within(bo).getByText("Admin in Singles")).toBeVisible();
    const cy = screen.getByRole("listitem", { name: "Cy" });
    expect(within(cy).getByText("Organizer in Doubles")).toBeVisible();
    expect(within(cy).queryByRole("button")).toBeNull();
  });

  it("offers no change or removal for the only Event Admin", () => {
    renderPanel();

    const ann = screen.getByRole("listitem", { name: "Ann (you)" });
    expect(within(ann).queryByRole("button")).toBeNull();
    expect(within(ann).getByText(/only Event Admin/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Remove Bo" })).toBeVisible();
  });

  it("changes a role and removes someone after confirming", async () => {
    const actions = fakeActions();
    const { user } = renderPanel({ actions });

    await user.click(screen.getByRole("button", { name: "Make Bo Event Admin" }));
    expect(actions.changeRole).toHaveBeenCalledWith({
      slug: "fgc-monthly",
      eventId: "e1",
      userId: "u2",
      role: "EVENT_ADMIN",
    });

    await user.click(screen.getByRole("button", { name: "Remove Bo" }));
    expect(actions.remove).not.toHaveBeenCalled();
    expect(screen.getByText(/except where they hold a Tournament role/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Confirm remove" }));
    expect(actions.remove).toHaveBeenCalledWith({ slug: "fgc-monthly", eventId: "e1", userId: "u2" });
  });

  it("creates an invite and shows its link to copy", async () => {
    const actions = fakeActions();
    const { user } = renderPanel({ actions, origin: "https://tournamentarc.test" });

    await user.selectOptions(screen.getByLabelText("Invite role"), "EVENT_ADMIN");
    await user.click(screen.getByRole("button", { name: "Create invite" }));

    expect(actions.createInvite).toHaveBeenCalledWith({
      slug: "fgc-monthly",
      eventId: "e1",
      role: "EVENT_ADMIN",
    });
    expect(await screen.findByLabelText("Invite link")).toHaveValue(
      "https://tournamentarc.test/invite/tok123",
    );
  });

  it("lists pending invites and revokes one", async () => {
    const actions = fakeActions();
    const { user } = renderPanel({
      actions,
      invites: [
        { id: "i1", role: "EVENT_ORGANIZER", expiresAt: "2026-12-14T10:00:00.000Z", createdByName: "Ann" },
      ],
    });

    const row = screen.getByRole("listitem", { name: "Event Organizer invite" });
    expect(within(row).getByText(/from Ann/)).toBeVisible();
    await user.click(within(row).getByRole("button", { name: /Revoke Event Organizer invite/ }));
    expect(actions.revokeInvite).toHaveBeenCalledWith({ slug: "fgc-monthly", eventId: "e1", inviteId: "i1" });
  });

  it("is read-only for an Event Organizer: the list, no controls, no invites", () => {
    renderPanel({ readOnly: true, currentUserId: "u2" });

    expect(screen.getByRole("listitem", { name: "Bo (you)" })).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByLabelText("Invite role")).toBeNull();
    expect(screen.queryByText(/only Event Admin/)).toBeNull();
  });
});
