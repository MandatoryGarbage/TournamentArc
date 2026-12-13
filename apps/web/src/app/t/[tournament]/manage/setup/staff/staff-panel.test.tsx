import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SetupPage } from "@/server/setup-page";
import { renderWithTheme } from "@/test/render";
import { StaffPanel, type StaffActions } from "./staff-panel";

// The actions file is "use server" and reaches for the database; the tests pass their own.
vi.mock("../staff-actions", () => ({
  changeStaffRoleAction: vi.fn(),
  removeStaffAction: vi.fn(),
  createInviteAction: vi.fn(),
  revokeInviteAction: vi.fn(),
}));

function makeSetup(
  staff: SetupPage["staff"],
  event: Pick<NonNullable<SetupPage["event"]>, "name" | "slug" | "published"> | null = null,
  eventStaff: SetupPage["eventStaff"] = [],
): SetupPage {
  return {
    tournamentId: "t1",
    slug: "weekly",
    staff,
    event,
    eventStaff,
  } as SetupPage;
}

function fakeActions(overrides: Partial<StaffActions> = {}): StaffActions {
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

const staff: SetupPage["staff"] = [
  { userId: "u1", name: "Ann", role: "ADMIN" },
  { userId: "u2", name: "Bo", role: "ORGANIZER" },
];

describe("StaffPanel", () => {
  it("lists each User with their role", () => {
    renderWithTheme(
      <StaffPanel setup={makeSetup(staff)} currentUserId="u1" invites={[]} actions={fakeActions()} />,
    );
    const ann = screen.getByRole("listitem", { name: "Ann (you)" });
    expect(within(ann).getByText("Admin")).toBeVisible();
    expect(within(screen.getByRole("listitem", { name: "Bo" })).getByText("Organizer")).toBeVisible();
  });

  it("offers no change or removal for the last Admin", () => {
    renderWithTheme(
      <StaffPanel setup={makeSetup(staff)} currentUserId="u1" invites={[]} actions={fakeActions()} />,
    );
    const ann = screen.getByRole("listitem", { name: "Ann (you)" });
    expect(within(ann).queryByRole("button")).toBeNull();
    expect(within(ann).getByText(/only Admin/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Remove Bo" })).toBeVisible();
  });

  it("offers the change and removal for an Admin once there are two", () => {
    const two = [...staff, { userId: "u3", name: "Cy", role: "ADMIN" as const }];
    renderWithTheme(
      <StaffPanel setup={makeSetup(two)} currentUserId="u1" invites={[]} actions={fakeActions()} />,
    );
    expect(screen.getByRole("button", { name: "Make Ann Organizer" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Remove Cy" })).toBeVisible();
  });

  it("shows both levels for someone with an Event role, and lists Event staff who have no role here", () => {
    const setup = makeSetup(staff, { name: "FGC Monthly", slug: "fgc-monthly", published: true }, [
      { userId: "u2", name: "Bo", role: "EVENT_ORGANIZER" },
      { userId: "u9", name: "Eve", role: "EVENT_ADMIN" },
    ]);
    renderWithTheme(<StaffPanel setup={setup} currentUserId="u1" invites={[]} actions={fakeActions()} />);

    expect(
      within(screen.getByRole("listitem", { name: "Bo" })).getByText("Event Organizer · Organizer here"),
    ).toBeVisible();
    const eventStaff = screen.getByRole("list", { name: "Event staff" });
    expect(within(eventStaff).getByText("Eve")).toBeVisible();
    expect(within(eventStaff).getByText("Event Admin")).toBeVisible();
    expect(within(eventStaff).queryByText("Bo")).toBeNull();
    expect(screen.getByRole("link", { name: "Event dashboard" })).toHaveAttribute(
      "href",
      "/e/fgc-monthly/manage",
    );
  });

  it("lets the only Admin of a Tournament in an Event change or leave, since Event Admins cover it", () => {
    const setup = makeSetup(staff, { name: "FGC Monthly", slug: "fgc-monthly", published: true });
    renderWithTheme(<StaffPanel setup={setup} currentUserId="u1" invites={[]} actions={fakeActions()} />);

    const ann = screen.getByRole("listitem", { name: "Ann (you)" });
    expect(within(ann).getByRole("button", { name: "Remove Ann" })).toBeVisible();
    expect(within(ann).queryByText(/only Admin/)).toBeNull();
  });

  it("changes a role", async () => {
    const actions = fakeActions();
    const { user } = renderWithTheme(
      <StaffPanel setup={makeSetup(staff)} currentUserId="u1" invites={[]} actions={actions} />,
    );
    await user.click(screen.getByRole("button", { name: "Make Bo Admin" }));
    expect(actions.changeRole).toHaveBeenCalledWith({
      slug: "weekly",
      tournamentId: "t1",
      userId: "u2",
      role: "ADMIN",
    });
    expect(await screen.findByText("Role changed")).toBeVisible();
  });

  it("removes someone only after confirming", async () => {
    const actions = fakeActions();
    const { user } = renderWithTheme(
      <StaffPanel setup={makeSetup(staff)} currentUserId="u1" invites={[]} actions={actions} />,
    );
    await user.click(screen.getByRole("button", { name: "Remove Bo" }));
    expect(actions.remove).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Confirm remove" }));
    expect(actions.remove).toHaveBeenCalledWith({ slug: "weekly", tournamentId: "t1", userId: "u2" });
  });

  it("shows why a change was refused", async () => {
    const actions = fakeActions({
      changeRole: vi.fn(async () => ({
        ok: false as const,
        error: {
          kind: "RuleViolationError" as const,
          rule: "LAST_ADMIN" as const,
          message: "A Tournament always needs at least one Admin",
        },
      })),
    });
    const { user } = renderWithTheme(
      <StaffPanel setup={makeSetup(staff)} currentUserId="u1" invites={[]} actions={actions} />,
    );
    await user.click(screen.getByRole("button", { name: "Make Bo Admin" }));
    expect(await screen.findByRole("alert")).toBeVisible();
  });

  it("creates an invite and shows its link to copy", async () => {
    const actions = fakeActions();
    const { user } = renderWithTheme(
      <StaffPanel
        setup={makeSetup(staff)}
        currentUserId="u1"
        invites={[]}
        actions={actions}
        origin="https://arc.example"
      />,
    );
    await user.click(screen.getByRole("button", { name: "Create invite" }));
    expect(actions.createInvite).toHaveBeenCalledWith({
      slug: "weekly",
      tournamentId: "t1",
      role: "ORGANIZER",
    });
    expect(await screen.findByLabelText("Invite link")).toHaveValue("https://arc.example/invite/tok123");

    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await user.click(screen.getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith("https://arc.example/invite/tok123");
    expect(await screen.findByRole("button", { name: "Copied" })).toBeVisible();
  });

  it("can invite an Admin", async () => {
    const actions = fakeActions();
    const { user } = renderWithTheme(
      <StaffPanel
        setup={makeSetup(staff)}
        currentUserId="u1"
        invites={[]}
        actions={actions}
        origin="https://x"
      />,
    );
    await user.selectOptions(screen.getByLabelText("Invite role"), "ADMIN");
    await user.click(screen.getByRole("button", { name: "Create invite" }));
    expect(actions.createInvite).toHaveBeenCalledWith({ slug: "weekly", tournamentId: "t1", role: "ADMIN" });
  });

  it("lists pending invites with their expiry and revokes one", async () => {
    const actions = fakeActions();
    const { user } = renderWithTheme(
      <StaffPanel
        setup={makeSetup(staff)}
        currentUserId="u1"
        invites={[
          { id: "i1", role: "ORGANIZER", expiresAt: "2026-12-08T10:00:00.000Z", createdByName: "Ann" },
        ]}
        actions={actions}
      />,
    );
    const row = screen.getByRole("listitem", { name: "Organizer invite" });
    expect(within(row).getByText(/Expires/)).toBeVisible();
    await user.click(within(row).getByRole("button", { name: /Revoke/ }));
    expect(actions.revokeInvite).toHaveBeenCalledWith({ slug: "weekly", tournamentId: "t1", inviteId: "i1" });
  });

  it("says when nothing is pending", () => {
    renderWithTheme(
      <StaffPanel setup={makeSetup(staff)} currentUserId="u1" invites={[]} actions={fakeActions()} />,
    );
    expect(screen.getByText("No pending invites.")).toBeVisible();
  });
});
