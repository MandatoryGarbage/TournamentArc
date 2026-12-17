import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { EventRegistrationSection, savedLimitMessage } from "./registration-section";

const action = vi.fn(async ({ open }: { open: boolean }) => ({
  ok: true as const,
  value: { registrationOpen: open },
}));

const setMax = vi.fn(async ({ max }: { max: number | null }) => ({
  ok: true as const,
  value: { maxTournamentsPerPlayer: max, playersOverLimit: 0 },
}));

describe("EventRegistrationSection", () => {
  it("opens and closes registration for the whole Event", async () => {
    const { user, rerender } = renderWithTheme(
      <EventRegistrationSection
        eventId="e1"
        slug="fgc-monthly"
        open={false}
        published
        maxTournamentsPerPlayer={null}
        action={action}
        setMax={setMax}
      />,
    );
    expect(screen.getByText("Registration closed")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Open registration" }));
    expect(action).toHaveBeenLastCalledWith({ eventId: "e1", slug: "fgc-monthly", open: true });

    rerender(
      <EventRegistrationSection
        eventId="e1"
        slug="fgc-monthly"
        open
        published
        maxTournamentsPerPlayer={null}
        action={action}
        setMax={setMax}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Close registration" }));
    expect(action).toHaveBeenLastCalledWith({ eventId: "e1", slug: "fgc-monthly", open: false });
  });

  it("can't be opened while the Event is Unpublished, and says why", () => {
    renderWithTheme(
      <EventRegistrationSection
        eventId="e1"
        slug="fgc-monthly"
        open={false}
        published={false}
        maxTournamentsPerPlayer={null}
        action={action}
        setMax={setMax}
      />,
    );

    expect(screen.queryByRole("button", { name: "Open registration" })).not.toBeInTheDocument();
    expect(screen.getByText("Publish the Event to open it.")).toBeVisible();
  });

  it("sets the maximum Tournaments per Player, and clears it again", async () => {
    const section = (max: number | null) => (
      <EventRegistrationSection
        eventId="e1"
        slug="fgc-monthly"
        open
        published
        maxTournamentsPerPlayer={max}
        action={action}
        setMax={setMax}
      />
    );
    const { user, rerender } = renderWithTheme(section(null));
    const field = screen.getByLabelText("Maximum Tournaments per Player");
    const save = screen.getByRole("button", { name: "Save limit" });
    expect(field).toHaveValue("");
    expect(save).toBeDisabled();

    await user.type(field, "3x");
    expect(field).toHaveValue("3");
    await user.click(save);
    expect(setMax).toHaveBeenLastCalledWith({ eventId: "e1", slug: "fgc-monthly", max: 3 });
    expect(await screen.findByText("Limit saved: 3 Tournaments per Player.")).toBeVisible();

    // The page re-renders with what the server saved.
    rerender(section(3));
    await user.clear(screen.getByLabelText("Maximum Tournaments per Player"));
    await user.click(screen.getByRole("button", { name: "Save limit" }));
    expect(setMax).toHaveBeenLastCalledWith({ eventId: "e1", slug: "fgc-monthly", max: null });
    expect(await screen.findByText("No limit on Tournaments per Player")).toBeVisible();
  });

  it("shows the saved limit, and a typed 0 is dropped (empty is the only way to no limit)", async () => {
    const { user } = renderWithTheme(
      <EventRegistrationSection
        eventId="e1"
        slug="fgc-monthly"
        open
        published
        maxTournamentsPerPlayer={4}
        action={action}
        setMax={setMax}
      />,
    );
    const field = screen.getByLabelText("Maximum Tournaments per Player");
    expect(field).toHaveValue("4");

    await user.clear(field);
    await user.type(field, "0");
    expect(field).toHaveValue("");
    expect(screen.getByRole("button", { name: "Save limit" })).toBeEnabled();
  });

  it("tells the Admin how many Players are over a lowered limit", async () => {
    const lowered = vi.fn(async () => ({
      ok: true as const,
      value: { maxTournamentsPerPlayer: 2, playersOverLimit: 3 },
    }));
    const { user } = renderWithTheme(
      <EventRegistrationSection
        eventId="e1"
        slug="fgc-monthly"
        open
        published
        maxTournamentsPerPlayer={5}
        action={action}
        setMax={lowered}
      />,
    );
    const field = screen.getByLabelText("Maximum Tournaments per Player");
    await user.clear(field);
    await user.type(field, "2");
    await user.click(screen.getByRole("button", { name: "Save limit" }));

    expect(
      await screen.findByText(
        "Limit saved: 2 Tournaments per Player. 3 Players are over it. They keep their entries and can't enter more until they drop below 2.",
      ),
    ).toBeVisible();
  });

  it("words the over-limit message for one Player and for none", () => {
    expect(savedLimitMessage({ maxTournamentsPerPlayer: 1, playersOverLimit: 1 })).toBe(
      "Limit saved: 1 Tournament per Player. 1 Player is over it. They keep their entries and can't enter more until they drop below 1.",
    );
    expect(savedLimitMessage({ maxTournamentsPerPlayer: 1, playersOverLimit: 0 })).toBe(
      "Limit saved: 1 Tournament per Player.",
    );
  });
});
