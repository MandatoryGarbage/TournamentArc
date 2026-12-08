import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { DeleteTournament } from "./delete-tournament";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const ok = () => vi.fn(async () => ({ ok: true as const, value: undefined }));
const props = { tournamentId: "t1", name: "Weekly #12" };

describe("DeleteTournament", () => {
  it("is always available, whatever the state: there's no need to Unpublish first", () => {
    for (const status of ["DRAFT", "STARTED", "COMPLETED"] as const) {
      const { unmount } = renderWithTheme(<DeleteTournament {...props} status={status} action={ok()} />);
      expect(screen.getByRole("button", { name: "Delete Tournament" })).toBeEnabled();
      unmount();
    }
  });

  it("asks only for a simple confirm for a Tournament in Draft, then goes to /", async () => {
    const action = ok();
    push.mockClear();
    const { user } = renderWithTheme(<DeleteTournament {...props} status="DRAFT" action={action} />);

    await user.click(screen.getByRole("button", { name: "Delete Tournament" }));
    expect(screen.queryByLabelText(/Type the Tournament/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete Tournament", hidden: false }));

    expect(action).toHaveBeenCalledWith({ tournamentId: "t1" });
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/"));
  });

  it.each(["STARTED", "COMPLETED"] as const)(
    "needs the name typed for a %s Tournament, and spells out what's lost",
    async (status) => {
      const action = ok();
      push.mockClear();
      const { user } = renderWithTheme(<DeleteTournament {...props} status={status} action={action} />);

      await user.click(screen.getByRole("button", { name: "Delete Tournament" }));
      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveTextContent(/Matches, results and Participants/);
      expect(dialog).toHaveTextContent(/slug stays reserved/);
      expect(dialog).toHaveTextContent(/no way to undo this from the app/);
      const confirm = screen.getByRole("button", { name: "Delete Tournament", hidden: false });
      expect(confirm).toBeDisabled();

      await user.type(screen.getByLabelText(/Type the Tournament/), "Weekly #1");
      expect(confirm).toBeDisabled();
      await user.type(screen.getByLabelText(/Type the Tournament/), "2");
      expect(confirm).toBeEnabled();

      await user.click(confirm);
      expect(action).toHaveBeenCalledWith({ tournamentId: "t1" });
      await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/"));
    },
  );

  it("says why it failed, and stays put", async () => {
    const action = vi.fn(async () => ({
      ok: false as const,
      error: { kind: "ForbiddenError" as const, required: "ADMIN" as const },
    }));
    push.mockClear();
    const { user } = renderWithTheme(<DeleteTournament {...props} status="STARTED" action={action} />);

    await user.click(screen.getByRole("button", { name: "Delete Tournament" }));
    await user.type(screen.getByLabelText(/Type the Tournament/), "Weekly #12");
    await user.click(screen.getByRole("button", { name: "Delete Tournament", hidden: false }));

    expect(await screen.findByRole("alert")).toBeVisible();
    expect(push).not.toHaveBeenCalled();
  });
});
