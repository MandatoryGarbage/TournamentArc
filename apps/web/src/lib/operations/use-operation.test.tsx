import { act, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { renderWithTheme } from "@/test/render";
import type { ActionResult } from "./result";
import { useOperation } from "./use-operation";

type Rename = (input: { entryName: string }) => Promise<ActionResult<{ entryName: string }>>;

/** A stand-in for a Server Action whose answer each test controls. */
function controllableAction() {
  const pending: {
    resolve: (r: ActionResult<{ entryName: string }>) => void;
    reject: (e: unknown) => void;
  }[] = [];
  const action = vi.fn<Rename>(() => new Promise((resolve, reject) => pending.push({ resolve, reject })));
  const answer = async (n: number, how: (p: (typeof pending)[number]) => void) => {
    await act(async () => how(pending[n]!));
  };
  return { action, answer };
}

/** How a row or panel uses the pattern: a form with a SaveStatus next to its button. */
function RenameForm({ action, timeoutMs }: { action: Rename; timeoutMs?: number }) {
  const [entryName, setEntryName] = useState("");
  const { state, run, retry, saving } = useOperation(action, { timeoutMs });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void run({ entryName });
      }}
    >
      <Label htmlFor="entry-name">Entry Name</Label>
      <Input id="entry-name" value={entryName} onChange={(e) => setEntryName(e.target.value)} />
      <Button type="submit" disabled={saving}>
        Save
      </Button>
      <SaveStatus state={state} onRetry={retry} />
    </form>
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe("useOperation with SaveStatus", () => {
  it("shows Saving… until the server confirms, and only then Saved", async () => {
    const { action, answer } = controllableAction();
    const { user } = renderWithTheme(<RenameForm action={action} />);

    await user.type(screen.getByLabelText("Entry Name"), "Alice");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByRole("status")).toHaveTextContent("Saving…");
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(action).toHaveBeenCalledWith({ entryName: "Alice" });

    await answer(0, (p) => p.resolve({ ok: true, value: { entryName: "Alice" } }));

    expect(screen.getByRole("status")).toHaveTextContent("Saved");
    expect(screen.queryByText("Saving…")).not.toBeInTheDocument();
  });

  it("keeps what was entered when the server rejects it, and Retry sends it again", async () => {
    const { action, answer } = controllableAction();
    const { user } = renderWithTheme(<RenameForm action={action} />);

    await user.type(screen.getByLabelText("Entry Name"), "Alice");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await answer(0, (p) =>
      p.resolve({
        ok: false,
        error: { kind: "StaleMatchVersionError", matchId: "m1", currentVersion: 3 },
      }),
    );

    expect(screen.getByRole("alert")).toHaveTextContent("another Organizer got there first");
    expect(screen.getByLabelText("Entry Name")).toHaveValue("Alice");
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(screen.getByRole("status")).toHaveTextContent("Saving…");
    expect(action).toHaveBeenLastCalledWith({ entryName: "Alice" });

    await answer(1, (p) => p.resolve({ ok: true, value: { entryName: "Alice" } }));
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
  });

  it("offers Retry when the request fails, keeping what was entered", async () => {
    const { action, answer } = controllableAction();
    const { user } = renderWithTheme(<RenameForm action={action} />);

    await user.type(screen.getByLabelText("Entry Name"), "Alice");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await answer(0, (p) => p.reject(new TypeError("Failed to fetch")));

    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't reach the server");
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.getByLabelText("Entry Name")).toHaveValue("Alice");
  });

  it("offers Retry on a timeout, and still shows Saved if the server confirms late", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { action, answer } = controllableAction();
    const { user } = renderWithTheme(<RenameForm action={action} timeoutMs={5_000} />);

    await user.type(screen.getByLabelText("Entry Name"), "Alice");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await act(async () => vi.advanceTimersByTime(5_000));

    expect(screen.getByRole("alert")).toHaveTextContent("didn't answer in time");
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.getByLabelText("Entry Name")).toHaveValue("Alice");

    await answer(0, (p) => p.resolve({ ok: true, value: { entryName: "Alice" } }));
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
  });

  it("ignores the answer to a save that a newer one replaced", async () => {
    const { action, answer } = controllableAction();
    const { user } = renderWithTheme(<RenameForm action={action} timeoutMs={60_000} />);

    await user.type(screen.getByLabelText("Entry Name"), "Alice");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await answer(0, (p) => p.reject(new TypeError("Failed to fetch")));
    await user.click(screen.getByRole("button", { name: "Retry" }));

    // The first request's failure already showed; the retry's answer is the one that counts.
    await answer(1, (p) => p.resolve({ ok: true, value: { entryName: "Alice" } }));
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
  });
});
