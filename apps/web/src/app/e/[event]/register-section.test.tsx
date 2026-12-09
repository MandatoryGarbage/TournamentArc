import type { MyEventRegistration } from "@tournamentarc/shared";
import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OperationFailure } from "@/lib/operations/result";
import { renderWithTheme } from "@/test/render";
import { EventRegisterSection, type EventRegisterActions } from "./register-section";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/e/fgc-12",
}));
vi.mock("../../registration-actions", () => ({
  myEventRegistrationAction: vi.fn(),
  registerForEventAction: vi.fn(),
}));

beforeEach(() => router.refresh.mockReset());

function actions(viewer: MyEventRegistration | OperationFailure) {
  const load = vi.fn(async () =>
    "kind" in viewer ? { ok: false as const, error: viewer } : { ok: true as const, value: viewer },
  );
  const register = vi.fn(async (input: Parameters<EventRegisterActions["register"]>[0]) => ({
    ok: true as const,
    value: {
      entries: input.entries.map((e, i) => ({
        tournamentId: e.tournamentId,
        participantId: `p${i}`,
        entryName: e.entryName ?? "?",
      })),
    },
  }));
  return { load, register } satisfies EventRegisterActions;
}

const tournaments = [
  { tournamentId: "t1", name: "SF6" },
  { tournamentId: "t2", name: "Tekken 8" },
  { tournamentId: "t3", name: "Guilty Gear" },
];
const newcomer: MyEventRegistration = { playerName: "Alex Kim", entries: [] };

describe("EventRegisterSection", () => {
  it("sends a signed-out visitor through sign-in and back to this page", async () => {
    renderWithTheme(
      <EventRegisterSection
        eventId="e1"
        tournaments={tournaments}
        actions={actions({ kind: "SignedOutError" })}
      />,
    );

    const link = await screen.findByRole("link", { name: "Sign in to register" });
    expect(link).toHaveAttribute("href", "/sign-in?returnTo=%2Fe%2Ffgc-12");
    expect(screen.getByRole("link", { name: "Terms" })).toHaveAttribute("href", "/terms");
    expect(screen.getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", "/privacy");
  });

  it("registers for the ticked Tournaments, each with its own Entry Name defaulting to the Player's name", async () => {
    const a = actions(newcomer);
    const { user } = renderWithTheme(
      <EventRegisterSection eventId="e1" tournaments={tournaments} actions={a} />,
    );

    await user.click(await screen.findByRole("checkbox", { name: "SF6" }));
    await user.click(screen.getByRole("checkbox", { name: "Guilty Gear" }));
    expect(screen.getByLabelText("Entry Name for SF6")).toHaveValue("Alex Kim");
    expect(screen.queryByLabelText("Entry Name for Tekken 8")).not.toBeInTheDocument();
    const field = screen.getByLabelText("Entry Name for Guilty Gear");
    await user.clear(field);
    await user.type(field, "AK");
    await user.click(screen.getByRole("button", { name: "Register for 2 Tournaments" }));

    expect(a.register).toHaveBeenCalledWith({
      eventId: "e1",
      entries: [
        { tournamentId: "t1", entryName: "Alex Kim" },
        { tournamentId: "t3", entryName: "AK" },
      ],
    });
    expect(router.refresh).toHaveBeenCalled();
    expect(await screen.findAllByText("Entered")).toHaveLength(2);
  });

  it("can't register until something is ticked", async () => {
    renderWithTheme(
      <EventRegisterSection eventId="e1" tournaments={tournaments} actions={actions(newcomer)} />,
    );

    expect(await screen.findByRole("button", { name: "Register" })).toBeDisabled();
  });

  it("shows what's entered and lets the Player add the rest", async () => {
    const a = actions({
      playerName: "Alex Kim",
      entries: [{ tournamentId: "t1", participantId: "p1", entryName: "AK | Marth" }],
    });
    const { user } = renderWithTheme(
      <EventRegisterSection eventId="e1" tournaments={tournaments} actions={a} />,
    );

    expect(await screen.findByText("AK | Marth")).toBeVisible();
    expect(screen.queryByRole("checkbox", { name: "SF6" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Manage your entries" })).toHaveAttribute("href", "/#entered");

    await user.click(screen.getByRole("checkbox", { name: "Tekken 8" }));
    await user.click(screen.getByRole("button", { name: "Register" }));
    expect(a.register).toHaveBeenCalledWith({
      eventId: "e1",
      entries: [{ tournamentId: "t2", entryName: "Alex Kim" }],
    });
  });

  it("says so when no Tournament is open for registration", async () => {
    renderWithTheme(<EventRegisterSection eventId="e1" tournaments={[]} actions={actions(newcomer)} />);

    expect(await screen.findByText("No Tournaments are open for registration.")).toBeVisible();
  });
});
