import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import type { TakeDownLookup } from "@/server/take-down-lookup";
import { TakeDownPage, type TakeDownPageActions } from "./take-down-page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const ok = <T,>(value: T) => ({ ok: true as const, value });
const tournament = (id: string, name: string) =>
  ({
    type: "tournament",
    id,
    name,
    title: "Tekken 8",
    published: false,
    status: "DRAFT",
    event: null,
    admins: [{ id: "u1", name: "Ada" }],
    path: "/t/weekly",
  }) as const;

function setUp(lookup: TakeDownLookup) {
  const actions: TakeDownPageActions = {
    lookUp: vi.fn(async () => ok(lookup)),
    tournament: vi.fn(async () => ok(undefined)),
    event: vi.fn(async () => ok(undefined)),
    image: vi.fn(async () => ok(undefined)),
  };
  return { actions, ...renderWithTheme(<TakeDownPage actions={actions} origin="https://site.test" />) };
}

describe("TakeDownPage", () => {
  it("says what it accepts for pasted text it can't read, without asking the server", async () => {
    const { user, actions } = setUp({ matches: [], gone: false });
    await user.type(screen.getByLabelText("Link or slug"), "https://evil.test/t/weekly");
    await user.click(screen.getByRole("button", { name: "Look up" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Paste a Tournament link");
    expect(actions.lookUp).not.toHaveBeenCalled();
  });

  it("sends the parsed target, shows the Tournament, and clears the field once it's taken down", async () => {
    const { user, actions } = setUp({ matches: [tournament("t1", "Weekly")], gone: false });
    const field = screen.getByLabelText("Link or slug");
    await user.type(field, "https://site.test/t/weekly/manage");
    await user.click(screen.getByRole("button", { name: "Look up" }));
    expect(actions.lookUp).toHaveBeenCalledWith({ type: "tournament", slug: "weekly", eventSlug: null });
    expect(await screen.findByText("Unpublished")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Take down Tournament" }));
    await user.type(screen.getByLabelText(/Type the Tournament/), "Weekly");
    await user.click(screen.getByRole("button", { name: "Take down Tournament", hidden: false }));

    expect(actions.tournament).toHaveBeenCalledWith({ tournamentId: "t1" });
    expect(await screen.findByText(/Taken down: Weekly/)).toBeVisible();
    expect(field).toHaveValue("");
  });

  it("shows both a Tournament and an Event for a shared slug, each with its own Take down", async () => {
    const { user } = setUp({
      matches: [
        tournament("t1", "Weekly"),
        {
          type: "event",
          id: "e1",
          name: "Weekly Fest",
          published: true,
          tournamentCount: 3,
          admins: [],
          path: "/e/weekly",
        },
      ],
      gone: false,
    });
    await user.type(screen.getByLabelText("Link or slug"), "weekly");
    await user.click(screen.getByRole("button", { name: "Look up" }));
    expect(await screen.findByRole("region", { name: "Tournament Weekly" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Event Weekly Fest" })).toBeVisible();
    expect(screen.getAllByRole("button", { name: /^Take down (Tournament|Event)$/ })).toHaveLength(2);
  });

  it("says it's already gone and offers nothing to take down", async () => {
    const { user } = setUp({ matches: [], gone: true });
    await user.type(screen.getByLabelText("Link or slug"), "/e/old");
    await user.click(screen.getByRole("button", { name: "Look up" }));
    expect(await screen.findByText(/already gone/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Take down/ })).toBeNull();
  });

  it("confirms an Image in a dialog that says the link stops working", async () => {
    const { user, actions } = setUp({
      matches: [
        {
          type: "image",
          id: "i1",
          kind: "DESCRIPTION",
          src: "/img/i1/md",
          uploadedBy: "Ada",
          uploadedAt: "2026-12-01T00:00:00.000Z",
          usedBy: [],
        },
      ],
      gone: false,
    });
    await user.type(screen.getByLabelText("Link or slug"), "/img/i1/md");
    await user.click(screen.getByRole("button", { name: "Look up" }));
    await user.click(await screen.findByRole("button", { name: "Take down image" }));
    expect(screen.getByText(/link stops working at once/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Take down this image" }));
    expect(actions.image).toHaveBeenCalledWith({ imageId: "i1" });
    expect(await screen.findByText(/Taken down/)).toBeVisible();
  });
});
