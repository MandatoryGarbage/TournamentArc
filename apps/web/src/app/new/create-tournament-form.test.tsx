import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { CreateTournamentForm } from "./create-tournament-form";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const titles = [
  { id: "t1", name: "Street Fighter 6" },
  { id: "t2", name: "Tekken 8" },
];

const ok = () => vi.fn(async () => ({ ok: true as const, value: { slug: "weekly-12" } }));

describe("CreateTournamentForm", () => {
  it("suggests the slug from the name until the slug is edited", async () => {
    const { user } = renderWithTheme(<CreateTournamentForm titles={titles} action={ok()} />);
    const name = screen.getByLabelText("Name");
    const slug = screen.getByLabelText("Slug");

    await user.type(name, "Weekly #12");
    expect(slug).toHaveValue("weekly-12");

    await user.clear(slug);
    await user.type(slug, "my-own");
    await user.type(name, " Finals");
    expect(slug).toHaveValue("my-own");
  });

  it("hides Grand Finals Reset for Single Elimination and shows it, on, for Double Elimination", async () => {
    const { user } = renderWithTheme(<CreateTournamentForm titles={titles} action={ok()} />);
    expect(screen.queryByLabelText("Grand Finals Reset")).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Format"), "DOUBLE_ELIMINATION");
    expect(screen.getByLabelText("Grand Finals Reset")).toBeChecked();

    await user.selectOptions(screen.getByLabelText("Format"), "SINGLE_ELIMINATION");
    expect(screen.queryByLabelText("Grand Finals Reset")).not.toBeInTheDocument();
  });

  it("creates the Tournament and opens its staff area", async () => {
    const action = ok();
    const { user } = renderWithTheme(<CreateTournamentForm titles={titles} action={action} />, {
      colorScheme: "dark",
    });
    expect(screen.getByRole("button", { name: "Create Tournament" })).toBeDisabled();

    await user.type(screen.getByLabelText("Name"), "Weekly 12");
    await user.selectOptions(screen.getByLabelText("Title"), "Tekken 8");
    await user.selectOptions(screen.getByLabelText("Format"), "DOUBLE_ELIMINATION");
    await user.click(screen.getByLabelText("Grand Finals Reset"));
    await user.click(screen.getByRole("button", { name: "Create Tournament" }));

    expect(action).toHaveBeenCalledWith({
      name: "Weekly 12",
      slug: "weekly-12",
      titleId: "t2",
      format: "DOUBLE_ELIMINATION",
      grandFinalsReset: false,
    });
    expect(push).toHaveBeenCalledWith("/t/weekly-12/manage");
  });

  it("refuses a taken slug with a message, keeps the input and offers the suggestion", async () => {
    push.mockClear();
    const action = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        error: { kind: "SlugTakenError", rule: "SLUG_TAKEN", slug: "weekly", suggestion: "weekly-2" },
      })
      .mockResolvedValueOnce({ ok: true, value: { slug: "weekly-2" } });
    const { user } = renderWithTheme(<CreateTournamentForm titles={titles} action={action} />);

    await user.type(screen.getByLabelText("Name"), "Weekly");
    await user.selectOptions(screen.getByLabelText("Title"), "Tekken 8");
    await user.click(screen.getByRole("button", { name: "Create Tournament" }));

    expect(screen.getByRole("alert")).toHaveTextContent(/already uses "weekly"/);
    expect(screen.getByLabelText("Name")).toHaveValue("Weekly");
    expect(push).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: 'Use "weekly-2"' }));
    expect(screen.getByLabelText("Slug")).toHaveValue("weekly-2");
    await user.click(screen.getByRole("button", { name: "Create Tournament" }));
    expect(push).toHaveBeenCalledWith("/t/weekly-2/manage");
  });
});
