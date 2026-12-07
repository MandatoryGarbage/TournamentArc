import type { MyRegistration } from "@tournamentarc/shared";
import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OperationFailure } from "@/lib/operations/result";
import { renderWithTheme } from "@/test/render";
import { RegisterPanel, type RegisterActions } from "./register-panel";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/t/weekly-12",
}));
vi.mock("../../registration-actions", () => ({ myRegistrationAction: vi.fn(), registerAction: vi.fn() }));

beforeEach(() => router.refresh.mockReset());

function actions(viewer: MyRegistration | OperationFailure) {
  const load = vi.fn(async () =>
    "kind" in viewer ? { ok: false as const, error: viewer } : { ok: true as const, value: viewer },
  );
  const register = vi.fn(async (input: { tournamentId: string; entryName?: string }) => ({
    ok: true as const,
    value: { participantId: "p1", entryName: input.entryName ?? "?" },
  }));
  return { load, register } satisfies RegisterActions;
}

const signedOut: OperationFailure = { kind: "SignedOutError" };
const newcomer: MyRegistration = { playerName: "Alex Kim", entry: null };

describe("RegisterPanel", () => {
  it("sends a signed-out visitor through sign-in and back to this page", async () => {
    renderWithTheme(<RegisterPanel tournamentId="t1" registrationOpen actions={actions(signedOut)} />);

    const link = await screen.findByRole("link", { name: "Register" });
    expect(link).toHaveAttribute("href", "/sign-in?returnTo=%2Ft%2Fweekly-12");
  });

  it("asks a signed-in User for an Entry Name that defaults to their Player's name, then registers", async () => {
    const a = actions(newcomer);
    const { user } = renderWithTheme(<RegisterPanel tournamentId="t1" registrationOpen actions={a} />);

    await user.click(await screen.findByRole("button", { name: "Register" }));
    const field = screen.getByLabelText("Entry Name");
    expect(field).toHaveValue("Alex Kim");

    await user.clear(field);
    await user.type(field, "AK | Marth");
    await user.click(screen.getByRole("button", { name: "Register" }));

    expect(a.register).toHaveBeenCalledWith({ tournamentId: "t1", entryName: "AK | Marth" });
    expect(await screen.findByText("Entered")).toBeVisible();
    expect(screen.getByText("AK | Marth")).toBeVisible();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("shows Entered with a link to manage the entry, even once registration has closed", async () => {
    const entered: MyRegistration = {
      playerName: "Alex Kim",
      entry: { participantId: "p1", entryName: "AK" },
    };
    renderWithTheme(<RegisterPanel tournamentId="t1" registrationOpen={false} actions={actions(entered)} />);

    expect(await screen.findByText("Entered")).toBeVisible();
    expect(screen.getByRole("link", { name: "Manage your entry" })).toHaveAttribute("href", "/#entered");
    expect(screen.queryByRole("button", { name: "Register" })).toBeNull();
  });

  it("says registration is closed, with no Register button, while it's closed", async () => {
    const a = actions(newcomer);
    renderWithTheme(<RegisterPanel tournamentId="t1" registrationOpen={false} actions={a} />);

    expect(screen.getByText("Registration closed")).toBeVisible();
    await waitFor(() => expect(a.load).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Register" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Register" })).toBeNull();
  });

  it("keeps what was typed and says why when registering is refused", async () => {
    const a = actions(newcomer);
    a.register.mockResolvedValueOnce({
      ok: false,
      error: {
        kind: "RuleViolationError",
        rule: "REGISTRATION_CLOSED",
        message: "Registration for this Tournament is closed",
      },
    } as never);
    const { user } = renderWithTheme(<RegisterPanel tournamentId="t1" registrationOpen actions={a} />);

    await user.click(await screen.findByRole("button", { name: "Register" }));
    await user.click(screen.getByRole("button", { name: "Register" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Registration for this Tournament is closed");
    expect(screen.getByLabelText("Entry Name")).toHaveValue("Alex Kim");
  });
});
