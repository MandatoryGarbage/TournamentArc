import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MatchQueueRow } from "@tournamentarc/shared";
import { LiveIndicator } from "@/components/live/live-indicator";
import { LiveTournament } from "@/components/live/live-tournament";
import { FakeSocket } from "@/lib/live/fake-socket";
import { FakeServer, makeSnapshot, queueRowsOf } from "@/lib/offline/testing";
import { renderWithTheme } from "@/test/render";
import { tapGames } from "@/test/score-input";
import { QueueWithPanel } from "@/app/t/[tournament]/manage/queue/queue-with-panel";
import { OfflineReporting } from "./offline-reporting";
import { QueueChip } from "./queue-chip";

const h = vi.hoisted(() => ({
  snapshot: vi.fn(),
  send: vi.fn(),
  loadMatch: vi.fn(),
  currentUser: vi.fn(),
  loadPanel: vi.fn(),
  push: vi.fn(),
  toast: vi.fn(),
  pathname: { current: "/t/weekly/manage/participants" },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: h.push }),
  usePathname: () => h.pathname.current,
}));
vi.mock("sonner", () => ({ toast: h.toast }));
vi.mock("@/app/t/[tournament]/manage/offline-actions", () => ({
  loadBracketSnapshotAction: h.snapshot,
  sendQueuedReportAction: h.send,
  loadMatchAction: h.loadMatch,
  currentUserAction: h.currentUser,
}));
vi.mock("@/app/t/[tournament]/manage/queue/actions", () => ({
  callMatchAction: vi.fn(),
  uncallMatchAction: vi.fn(),
  reportResultAction: vi.fn(),
}));
vi.mock("@/components/match-panel/actions", () => ({
  loadMatchPanelAction: h.loadPanel,
  callMatchPanelAction: vi.fn(),
  uncallMatchPanelAction: vi.fn(),
  reportResultPanelAction: vi.fn(),
  dqInMatchPanelAction: vi.fn(),
}));

function setup() {
  const snapshot = makeSnapshot({ seeds: 8 });
  const server = new FakeServer(snapshot);
  const socket = new FakeSocket();
  const rows: MatchQueueRow[] = queueRowsOf(snapshot);
  h.snapshot.mockImplementation(async () => ({ ok: true, value: server.fetch() }));
  h.send.mockImplementation(({ slug: _slug, ...input }) => server.send(input));
  h.loadMatch.mockImplementation(async ({ matchId }) => ({
    ok: true,
    value: await server.loadMatch(matchId),
  }));
  h.loadPanel.mockRejectedValue(new Error("offline"));
  h.currentUser.mockResolvedValue({ ok: true, value: { id: "u1", name: "Alice" } });
  const view = renderWithTheme(
    <OfflineReporting
      tournamentId="t1"
      slug="weekly"
      role="ORGANIZER"
      status="STARTED"
      owner={{ id: "u1", name: "Alice" }}
    >
      <LiveTournament
        page={{
          tournamentId: "t1",
          status: "STARTED",
          matches: rows.map(({ matchId, version }) => ({ matchId, version })),
        }}
        createSocket={() => socket}
      >
        <LiveIndicator />
        <QueueChip />
        <QueueWithPanel rows={rows} tournamentId="t1" slug="weekly" renderedAt={0} />
      </LiveTournament>
    </OfflineReporting>,
  );
  return { snapshot, server, socket, rows, ...view };
}

async function ready(socket: FakeSocket) {
  act(() => socket.connect());
  await waitFor(() => expect(h.snapshot).toHaveBeenCalled());
  await act(async () => {});
}

const names = (r: MatchQueueRow) => `${r.participantA.entryName} vs ${r.participantB.entryName}`;
type Ctx = ReturnType<typeof setup>;

async function report(user: Ctx["user"], matchNames: string, winner: string) {
  await user.click(screen.getByRole("button", { name: matchNames }));
  await tapGames(user, winner, 2);
  await user.click(screen.getByRole("button", { name: "Queue report" }));
}

/** Offline, queues Round 1 Matches 1 and 2 and the Round 2 Match they make Ready: a chain of three. */
async function queueChain(ctx: Ctx) {
  await ready(ctx.socket);
  act(() => ctx.socket.drop());
  const [first, second] = ctx.rows;
  await report(ctx.user, names(first!), first!.participantA.entryName);
  await report(ctx.user, names(second!), second!.participantA.entryName);
  const next = document.querySelector('li[data-provisional="ready"]') as HTMLElement;
  await ctx.user.click(within(next).getByRole("button", { expanded: false }));
  await tapGames(ctx.user, first!.participantA.entryName, 2);
  await ctx.user.click(screen.getByRole("button", { name: "Queue report" }));
}

const chip = () => screen.getByRole("button", { name: /Open the list/ });
const openList = async (user: Ctx["user"]) => {
  await user.click(chip());
  return screen.findByRole("dialog", { name: "Reports not sent" });
};

beforeEach(() => {
  for (const fn of Object.values(h)) if (typeof fn === "function" && "mockReset" in fn) fn.mockReset();
  h.pathname.current = "/t/weekly/manage/participants";
  vi.restoreAllMocks();
});

describe("the counter chip", () => {
  it("is hidden while nothing is unsent", async () => {
    const { socket } = setup();
    await ready(socket);
    expect(screen.queryByRole("button", { name: /not sent/ })).not.toBeInTheDocument();
  });

  it("shows the count, announced politely, and counts every report", async () => {
    const ctx = setup();
    await ready(ctx.socket);
    act(() => ctx.socket.drop());
    await report(ctx.user, names(ctx.rows[0]!), ctx.rows[0]!.participantA.entryName);
    expect(chip()).toHaveAccessibleName("1 not sent. Open the list");
    expect(within(chip()).getByText("1 not sent")).toHaveAttribute("aria-live", "polite");
    await report(ctx.user, names(ctx.rows[1]!), ctx.rows[1]!.participantA.entryName);
    expect(within(chip()).getByText("2 not sent")).toBeInTheDocument();
    expect(chip()).toHaveAttribute("data-state", "queued");
  });

  it("shows the conflict count and a warning state when a report was rejected", async () => {
    const ctx = setup();
    await queueChain(ctx);
    ctx.server.faults.push({
      before: { kind: "RuleViolationError", rule: "INVALID_SCORE", message: "That Score isn't valid." },
    });
    act(() => ctx.socket.connect());
    await waitFor(() => expect(chip()).toHaveAttribute("data-state", "conflict"));
    expect(chip()).toHaveAccessibleName(/in conflict/);
  });

  it("says to sign in again when the session ended, and sends the queue after signing in", async () => {
    const ctx = setup();
    await ready(ctx.socket);
    act(() => ctx.socket.drop());
    await report(ctx.user, names(ctx.rows[0]!), ctx.rows[0]!.participantA.entryName);
    const open = vi.spyOn(window, "open").mockReturnValue({ closed: false } as Window);
    ctx.server.faults.push({ before: { kind: "SignedOutError" } });
    act(() => ctx.socket.connect());
    await waitFor(() => expect(chip()).toHaveAttribute("data-state", "paused"));
    expect(within(chip()).getByText("Sign in again to send 1 report")).toBeInTheDocument();

    await ctx.user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(open).toHaveBeenCalledWith(
      expect.stringContaining("/sign-in"),
      expect.any(String),
      expect.any(String),
    );
    const calls = h.send.mock.calls.length;
    await ctx.user.click(screen.getByRole("button", { name: "I've signed in" }));
    await waitFor(() => expect(h.send.mock.calls.length).toBeGreaterThan(calls));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /Open the list/ })).not.toBeInTheDocument(),
    );
  });

  describe("when someone else signs in again", () => {
    const signedInAs = (user: { id: string; name: string } | null) =>
      h.currentUser.mockResolvedValue({ ok: true, value: user });

    /** One Queued report, paused by an expired session, with the sign-in popup waiting. */
    async function pausedQueue() {
      const ctx = setup();
      await ready(ctx.socket);
      act(() => ctx.socket.drop());
      await report(ctx.user, names(ctx.rows[0]!), ctx.rows[0]!.participantA.entryName);
      vi.spyOn(window, "open").mockReturnValue({ closed: false } as Window);
      ctx.server.faults.push({ before: { kind: "SignedOutError" } });
      act(() => ctx.socket.connect());
      await waitFor(() => expect(chip()).toHaveAttribute("data-state", "paused"));
      await ctx.user.click(screen.getByRole("button", { name: "Sign in" }));
      return { ...ctx, sent: h.send.mock.calls.length };
    }

    it("resumes when the same User signs back in", async () => {
      const ctx = await pausedQueue();
      signedInAs({ id: "u1", name: "Alice" });
      await ctx.user.click(screen.getByRole("button", { name: "I've signed in" }));
      await waitFor(() => expect(h.send.mock.calls.length).toBeGreaterThan(ctx.sent));
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: /Open the list/ })).not.toBeInTheDocument(),
      );
    });

    it("stays paused, says who to sign in as and sends nothing", async () => {
      const ctx = await pausedQueue();
      signedInAs({ id: "u2", name: "Bob" });
      await ctx.user.click(screen.getByRole("button", { name: "I've signed in" }));
      await waitFor(() =>
        expect(
          within(chip()).getByText("Signed in as someone else. Sign in as Alice to send 1 report."),
        ).toBeInTheDocument(),
      );
      expect(chip()).toHaveAttribute("data-state", "paused");
      expect(h.send.mock.calls).toHaveLength(ctx.sent);
      expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    });

    it("resumes once the other User signs out and the original User signs in", async () => {
      const ctx = await pausedQueue();
      signedInAs({ id: "u2", name: "Bob" });
      await ctx.user.click(screen.getByRole("button", { name: "I've signed in" }));
      await waitFor(() => expect(within(chip()).getByText(/Signed in as someone else/)).toBeInTheDocument());

      signedInAs({ id: "u1", name: "Alice" });
      await ctx.user.click(screen.getByRole("button", { name: "Sign in" }));
      await ctx.user.click(screen.getByRole("button", { name: "I've signed in" }));
      await waitFor(() => expect(h.send.mock.calls.length).toBeGreaterThan(ctx.sent));
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: /Open the list/ })).not.toBeInTheDocument(),
      );
    });
  });

  it("toasts how many reports were sent once the queue drains", async () => {
    const ctx = setup();
    await ready(ctx.socket);
    act(() => ctx.socket.drop());
    await report(ctx.user, names(ctx.rows[0]!), ctx.rows[0]!.participantA.entryName);
    await report(ctx.user, names(ctx.rows[1]!), ctx.rows[1]!.participantA.entryName);
    act(() => ctx.socket.connect());
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith("2 reports sent"));
  });
});

describe("the queue list", () => {
  it("lists each report in entry order with its result, status and actions", async () => {
    const ctx = setup();
    await queueChain(ctx);
    const dialog = await openList(ctx.user);
    expect(chip()).toHaveAttribute("aria-haspopup", "dialog");
    const items = within(within(dialog).getByRole("list", { name: "Queued reports" })).getAllByRole(
      "listitem",
    );
    expect(items).toHaveLength(3);
    const first = ctx.rows[0]!;
    expect(items[0]).toHaveTextContent(names(first));
    expect(items[0]).toHaveTextContent(`${first.participantA.entryName} 2–0`);
    for (const item of items) {
      expect(within(item).getByText("Queued")).toBeInTheDocument();
      expect(within(item).getByRole("button", { name: /^Edit / })).toBeInTheDocument();
      expect(within(item).getByRole("button", { name: /^Discard / })).toBeInTheDocument();
    }
    expect(within(dialog).getByRole("button", { name: "Send now" })).toBeInTheDocument();
  });

  it("Send now sends without waiting", async () => {
    const ctx = setup();
    await queueChain(ctx);
    const dialog = await openList(ctx.user);
    expect(h.send).not.toHaveBeenCalled();
    await ctx.user.click(within(dialog).getByRole("button", { name: "Send now" }));
    await waitFor(() => expect(h.send).toHaveBeenCalledTimes(3));
  });

  it("editing a winner previews the dependent reports and clears them on confirm", async () => {
    const ctx = setup();
    await queueChain(ctx);
    const first = ctx.rows[0]!;
    const dialog = await openList(ctx.user);
    await ctx.user.click(within(dialog).getAllByRole("button", { name: /^Edit / })[0]!);
    await tapGames(ctx.user, first.participantA.entryName, 0);
    await tapGames(ctx.user, first.participantB.entryName, 2);
    await ctx.user.click(within(dialog).getByRole("button", { name: "Save" }));

    const confirm = within(dialog).getByRole("alertdialog", { name: "Confirm edit" });
    expect(within(confirm).getAllByRole("listitem")).toHaveLength(1);
    expect(h.send).not.toHaveBeenCalled();
    // Nothing has changed yet.
    expect(within(dialog).getAllByText("Queued")).toHaveLength(3);

    await ctx.user.click(within(confirm).getByRole("button", { name: "Clear them and save" }));
    const items = within(within(dialog).getByRole("list", { name: "Queued reports" })).getAllByRole(
      "listitem",
    );
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("0–2");
    expect(chip()).toHaveAccessibleName(/^2 not sent/);
  });

  it("a score-only edit needs no confirmation", async () => {
    const ctx = setup();
    await queueChain(ctx);
    const first = ctx.rows[0]!;
    const dialog = await openList(ctx.user);
    await ctx.user.click(within(dialog).getAllByRole("button", { name: /^Edit / })[0]!);
    await tapGames(ctx.user, first.participantB.entryName, 1);
    await ctx.user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(within(dialog).getAllByRole("listitem").length).toBeGreaterThanOrEqual(3);
    expect(dialog).toHaveTextContent("2–1");
  });

  it("discarding confirms first and lists the reports that go with it", async () => {
    const ctx = setup();
    await queueChain(ctx);
    const dialog = await openList(ctx.user);
    await ctx.user.click(within(dialog).getAllByRole("button", { name: /^Discard / })[0]!);
    const confirm = within(dialog).getByRole("alertdialog", { name: "Confirm discard" });
    expect(within(confirm).getAllByRole("listitem")).toHaveLength(1);
    await ctx.user.click(within(confirm).getByRole("button", { name: "Keep" }));
    expect(within(dialog).getAllByText("Queued")).toHaveLength(3);

    await ctx.user.click(within(dialog).getAllByRole("button", { name: /^Discard / })[0]!);
    await ctx.user.click(
      within(within(dialog).getByRole("alertdialog")).getByRole("button", { name: "Discard" }),
    );
    expect(within(dialog).getAllByText("Queued")).toHaveLength(1);
    expect(chip()).toHaveAccessibleName(/^1 not sent/);
  });

  it("says why when a discard is refused because the report is being sent, instead of closing silently", async () => {
    const ctx = setup();
    await queueChain(ctx);
    const dialog = await openList(ctx.user);
    // Confirm on the last report, then let a run start that holds every send open.
    const discards = within(dialog).getAllByRole("button", { name: /^Discard / });
    await ctx.user.click(discards[discards.length - 1]!);
    const confirm = within(dialog).getByRole("alertdialog", { name: "Confirm discard" });
    h.send.mockImplementation(() => new Promise(() => {}));
    act(() => ctx.socket.connect());
    await waitFor(() => expect(within(dialog).getByText("Sending")).toBeInTheDocument());

    await ctx.user.click(within(confirm).getByRole("button", { name: "Discard" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Reports are being sent. Try again in a moment.",
    );
    expect(within(dialog).queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(3);
  });

  it("a Conflict shows its reason, holds its dependents and offers Correct instead", async () => {
    const ctx = setup();
    await queueChain(ctx);
    ctx.server.faults.push({
      before: { kind: "RuleViolationError", rule: "INVALID_SCORE", message: "That Score isn't valid." },
    });
    act(() => ctx.socket.connect());
    await waitFor(() => expect(chip()).toHaveAttribute("data-state", "conflict"));
    const dialog = await openList(ctx.user);
    const conflict = within(dialog).getByText("Conflict").closest("li")!;
    expect(conflict).toHaveTextContent("That Score isn't valid.");
    expect(within(conflict).queryByRole("button", { name: /^Edit / })).not.toBeInTheDocument();
    const blocked = within(dialog).getByText("Blocked by a conflict").closest("li")!;
    expect(blocked).toBeInTheDocument();

    await ctx.user.click(within(conflict).getByRole("button", { name: "Correct instead?" }));
    expect(h.push).toHaveBeenCalledWith("/t/weekly/manage/queue");
    expect(screen.queryByRole("dialog", { name: "Reports not sent" })).not.toBeInTheDocument();
  });

  it("does not navigate for Correct instead? on a page that handles it", async () => {
    h.pathname.current = "/t/weekly/manage/queue";
    const ctx = setup();
    await queueChain(ctx);
    ctx.server.faults.push({
      before: { kind: "RuleViolationError", rule: "INVALID_SCORE", message: "That Score isn't valid." },
    });
    act(() => ctx.socket.connect());
    await waitFor(() => expect(chip()).toHaveAttribute("data-state", "conflict"));
    const dialog = await openList(ctx.user);
    await ctx.user.click(within(dialog).getByRole("button", { name: "Correct instead?" }));
    expect(h.push).not.toHaveBeenCalled();
  });

  it("a Not allowed report offers only Discard", async () => {
    const ctx = setup();
    await ready(ctx.socket);
    act(() => ctx.socket.drop());
    await report(ctx.user, names(ctx.rows[0]!), ctx.rows[0]!.participantA.entryName);
    ctx.server.faults.push({ before: { kind: "ForbiddenError", required: "ORGANIZER" } });
    act(() => ctx.socket.connect());
    await waitFor(() => expect(chip()).toHaveAccessibleName(/^1 not sent/));
    const dialog = await openList(ctx.user);
    const item = within(dialog).getByText("Not allowed").closest("li")!;
    expect(
      within(item)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Discard"]);
  });
});
