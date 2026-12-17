import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { TakeDown } from "./take-down";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const ok = () => vi.fn(async () => ({ ok: true as const, value: undefined }));

describe("TakeDown", () => {
  it("only takes the Tournament down once its name is typed, then goes to /", async () => {
    const action = ok();
    const { user } = renderWithTheme(
      <TakeDown kind="Tournament" name="Weekly #12" input={{ tournamentId: "t1" }} action={action} />,
    );

    await user.click(screen.getByRole("button", { name: "Take down Tournament" }));
    const confirm = screen.getByRole("button", { name: "Take down Tournament", hidden: false });
    expect(confirm).toBeDisabled();

    await user.type(screen.getByLabelText(/Type the Tournament/), "Weekly #1");
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText(/Type the Tournament/), "2");
    expect(confirm).toBeEnabled();

    await user.click(confirm);
    expect(action).toHaveBeenCalledWith({ tournamentId: "t1" });
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/"));
  });

  it("says its Tournaments go too when it's an Event", async () => {
    const { user } = renderWithTheme(
      <TakeDown kind="Event" name="Monthly" input={{ eventId: "e1" }} action={ok()} />,
    );

    await user.click(screen.getByRole("button", { name: "Take down Event" }));

    expect(screen.getByText(/all its Tournaments disappear/)).toBeVisible();
  });
});

describe("TakeDown required name", () => {
  it("marks the confirmation field and says why the button is disabled", async () => {
    const { user } = renderWithTheme(
      <TakeDown kind="Event" name="Monthly" input={{ eventId: "e1" }} action={ok()} />,
    );

    await user.click(screen.getByRole("button", { name: "Take down Event" }));

    expect(screen.getByLabelText(/Type the Event/)).toBeRequired();
    expect(screen.getByText("Type the name exactly to continue")).toBeVisible();
    await user.type(screen.getByLabelText(/Type the Event/), "Monthly");
    expect(screen.queryByText("Type the name exactly to continue")).toBeNull();
  });
});
