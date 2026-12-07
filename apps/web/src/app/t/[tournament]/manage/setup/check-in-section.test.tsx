import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import type { SetupPage } from "@/server/setup-page";
import { CheckInSection } from "./check-in-section";

const ok = async () => ({ ok: true as const, value: undefined });
const actions = () => ({ setEnabled: vi.fn(ok), open: vi.fn(ok), close: vi.fn(ok) });

const setupWith = (checkIn: SetupPage["checkIn"], status: SetupPage["status"] = "DRAFT") =>
  ({ tournamentId: "t1", slug: "weekly", eventSlug: null, status, checkIn }) as SetupPage;

const off = { enabled: false, open: false, checkedInCount: 0, notCheckedInCount: 0 };
const on = { enabled: true, open: false, checkedInCount: 2, notCheckedInCount: 1 };

describe("the Check-in section of the setup dashboard", () => {
  it("is off by default, and turning it on asks the server", async () => {
    const a = actions();
    const { user } = renderWithTheme(<CheckInSection setup={setupWith(off)} actions={a} />);
    expect(screen.getByLabelText("Use check-in for this Tournament")).not.toBeChecked();
    expect(screen.queryByRole("button", { name: /check-in$/ })).toBeNull();
    await user.click(screen.getByLabelText("Use check-in for this Tournament"));
    expect(a.setEnabled).toHaveBeenCalledWith({ tournamentId: "t1", enabled: true });
  });

  it("opens and closes check-in, and shows the count", async () => {
    const a = actions();
    const { user, rerender } = renderWithTheme(<CheckInSection setup={setupWith(on)} actions={a} />);
    expect(screen.getByText("2 of 3 checked in")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open check-in" }));
    expect(a.open).toHaveBeenCalledWith({ tournamentId: "t1" });
    rerender(<CheckInSection setup={setupWith({ ...on, open: true })} actions={a} />);
    await user.click(screen.getByRole("button", { name: "Close check-in" }));
    expect(a.close).toHaveBeenCalledWith({ tournamentId: "t1" });
  });

  it("is locked once the Tournament has started", () => {
    renderWithTheme(<CheckInSection setup={setupWith(on, "STARTED")} actions={actions()} />);
    expect(screen.getByLabelText("Use check-in for this Tournament")).toBeDisabled();
    expect(screen.queryByRole("button", { name: /check-in$/ })).toBeNull();
  });
});
