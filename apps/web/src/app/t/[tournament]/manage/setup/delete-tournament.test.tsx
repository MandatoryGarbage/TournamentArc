import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { DeleteTournament } from "./delete-tournament";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const ok = () => vi.fn(async () => ({ ok: true as const, value: undefined }));
const props = { tournamentId: "t1", name: "Weekly #12" };

describe("DeleteTournament", () => {
  it("is disabled for a Published Tournament, with a note to unpublish first", () => {
    renderWithTheme(<DeleteTournament {...props} published action={ok()} />);

    expect(screen.getByRole("button", { name: "Delete Tournament" })).toBeDisabled();
    expect(screen.getByText(/Unpublish the Tournament first/)).toBeVisible();
  });

  it("only deletes once the Tournament's name is typed, then goes to /", async () => {
    const action = ok();
    const { user } = renderWithTheme(<DeleteTournament {...props} published={false} action={action} />);

    await user.click(screen.getByRole("button", { name: "Delete Tournament" }));
    const confirm = screen.getByRole("button", { name: "Delete Tournament", hidden: false });
    expect(confirm).toBeDisabled();

    await user.type(screen.getByLabelText(/Type the Tournament/), "Weekly #1");
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText(/Type the Tournament/), "2");
    expect(confirm).toBeEnabled();

    await user.click(confirm);
    expect(action).toHaveBeenCalledWith({ tournamentId: "t1" });
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/"));
  });

  it("says why it failed, and stays put", async () => {
    const action = vi.fn(async () => ({
      ok: false as const,
      error: { kind: "RuleViolationError" as const, rule: "TOURNAMENT_PUBLISHED" as const, message: "" },
    }));
    push.mockClear();
    const { user } = renderWithTheme(<DeleteTournament {...props} published={false} action={action} />);

    await user.click(screen.getByRole("button", { name: "Delete Tournament" }));
    await user.type(screen.getByLabelText(/Type the Tournament/), "Weekly #12");
    await user.click(screen.getByRole("button", { name: "Delete Tournament", hidden: false }));

    expect(await screen.findByRole("alert")).toBeVisible();
    expect(push).not.toHaveBeenCalled();
  });
});
