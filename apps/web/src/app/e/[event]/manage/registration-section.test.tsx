import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { EventRegistrationSection } from "./registration-section";

const action = vi.fn(async ({ open }: { open: boolean }) => ({
  ok: true as const,
  value: { registrationOpen: open },
}));

describe("EventRegistrationSection", () => {
  it("opens and closes registration for the whole Event", async () => {
    const { user, rerender } = renderWithTheme(
      <EventRegistrationSection eventId="e1" slug="fgc-monthly" open={false} published action={action} />,
    );
    expect(screen.getByText("Registration closed")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Open registration" }));
    expect(action).toHaveBeenLastCalledWith({ eventId: "e1", slug: "fgc-monthly", open: true });

    rerender(<EventRegistrationSection eventId="e1" slug="fgc-monthly" open published action={action} />);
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
        action={action}
      />,
    );

    expect(screen.queryByRole("button", { name: "Open registration" })).not.toBeInTheDocument();
    expect(screen.getByText("Publish the Event to open it.")).toBeVisible();
  });
});
