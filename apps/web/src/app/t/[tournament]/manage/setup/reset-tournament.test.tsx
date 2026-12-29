import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { ResetTournament } from "./reset-tournament";

const ok = () => vi.fn(async () => ({ ok: true as const, value: undefined }));
const props = { tournamentId: "t1", name: "Weekly #12", resultCount: 3, eventRegistrationOpen: false };

describe("ResetTournament", () => {
  it("says how many results go, and does nothing until the name is typed exactly", async () => {
    const action = ok();
    const { user } = renderWithTheme(<ResetTournament {...props} action={action} />);

    await user.click(screen.getByRole("button", { name: "Reset Tournament" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("3 Matches have results.");
    expect(dialog).toHaveTextContent(/can’t be undone/);
    expect(dialog).toHaveTextContent(/Registration stays closed/);
    const confirm = screen.getByRole("button", { name: "Reset Tournament" });
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText(/Type the Tournament/), "Weekly #1{Enter}");
    expect(action).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/Type the Tournament/), "2");
    await user.click(confirm);
    expect(action).toHaveBeenCalledWith({ tournamentId: "t1" });
  });

  it("warns that Players can register again when the Event's registration is open", async () => {
    const { user } = renderWithTheme(
      <ResetTournament {...props} resultCount={1} eventRegistrationOpen action={ok()} />,
    );

    await user.click(screen.getByRole("button", { name: "Reset Tournament" }));

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("1 Match has a result.");
    expect(dialog).toHaveTextContent(/Players can register for it again right away/);
  });
});
