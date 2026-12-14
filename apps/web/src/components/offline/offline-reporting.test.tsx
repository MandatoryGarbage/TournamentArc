import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LiveIndicator } from "@/components/live/live-indicator";
import { LiveTournament } from "@/components/live/live-tournament";
import { FakeSocket } from "@/lib/live/fake-socket";
import { FakeServer, makeSnapshot, queueRowsOf, winnersAt } from "@/lib/offline/testing";
import { renderWithTheme } from "@/test/render";
import { tapGames } from "@/test/score-input";
import { QueueWithPanel } from "@/app/t/[tournament]/manage/queue/queue-with-panel";
import { bracketData } from "@/components/bracket/fixtures";
import { MatchBracket } from "@/components/staff/match-bracket";
import { seedIndex, toMatchState } from "@/lib/offline/engine-state";
import { OfflineReporting, useOfflineReporting } from "./offline-reporting";
import type { MatchQueueRow } from "@tournamentarc/shared";

const h = vi.hoisted(() => ({
  snapshot: vi.fn(),
  send: vi.fn(),
  loadMatch: vi.fn(),
  currentUser: vi.fn(),
  loadPanel: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: h.refresh }) }));
vi.mock("@/app/t/[tournament]/manage/offline-actions", () => ({
  loadBracketSnapshotAction: h.snapshot,
  sendQueuedReportAction: h.send,
  loadMatchAction: h.loadMatch,
  currentUserAction: h.currentUser,
}));
vi.mock("@/app/t/[tournament]/manage/queue/actions", () => ({
  callMatchAction: vi.fn(),
  uncallMatchAction: vi.fn(),
  reportResultAction: vi.fn(async () => {
    throw new Error("an online report was attempted");
  }),
}));
vi.mock("@/components/match-panel/actions", () => ({
  loadMatchPanelAction: h.loadPanel,
  callMatchPanelAction: vi.fn(),
  uncallMatchPanelAction: vi.fn(),
  reportResultPanelAction: vi.fn(),
  dqInMatchPanelAction: vi.fn(),
}));

/** Offline reporting around the Match queue page, the way the `manage` layout and the page nest. */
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
  // The panel's own read fails like any request with no connection.
  h.loadPanel.mockRejectedValue(new Error("offline"));
  h.currentUser.mockResolvedValue({ ok: true, value: { id: "u1", name: "Alice" } });

  const tree = (read: MatchQueueRow[]) => (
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
          matches: read.map(({ matchId, version }) => ({ matchId, version })),
        }}
        createSocket={() => socket}
      >
        <LiveIndicator />
        <QueueWithPanel rows={read} tournamentId="t1" slug="weekly" renderedAt={0} />
      </LiveTournament>
    </OfflineReporting>
  );
  const view = renderWithTheme(tree(rows));
  return { snapshot, server, socket, rows, tree, ...view };
}

/** Lets the snapshot load and the first resync settle. */
async function ready(socket: FakeSocket) {
  act(() => socket.connect());
  await waitFor(() => expect(h.snapshot).toHaveBeenCalled());
  await act(async () => {});
}

const rowFor = (names: string) => screen.getByRole("button", { name: names }).closest("li")!;

/** Reports a Match 2–0 for its Participant A through the inline Score input. */
async function report(user: ReturnType<typeof setup>["user"], names: string, winner: string) {
  await user.click(screen.getByRole("button", { name: names }));
  await tapGames(user, winner, 2);
  await user.click(screen.getByRole("button", { name: /Queue report|Submit Score/ }));
}

beforeEach(() => {
  for (const fn of Object.values(h)) fn.mockReset();
  vi.restoreAllMocks();
});

describe("offline reporting on the Match queue", () => {
  it("queues a report while Reconnecting…, shows the row as Provisional and makes the next Round's Match reportable", async () => {
    const { rows, snapshot, socket, user } = setup();
    await ready(socket);
    act(() => socket.drop());

    const [first, second] = rows;
    const names = (r: MatchQueueRow) => `${r.participantA.entryName} vs ${r.participantB.entryName}`;
    await user.click(screen.getByRole("button", { name: names(first!) }));
    expect(screen.getByRole("button", { name: "Queue report" })).toBeInTheDocument();
    await tapGames(user, first!.participantA.entryName, 2);
    await user.click(screen.getByRole("button", { name: "Queue report" }));

    const li = rowFor(names(first!));
    expect(li).toHaveAttribute("data-provisional", "reported");
    expect(li).toHaveAttribute("data-queue-status", "queued");
    expect(screen.getByRole("button", { name: names(first!) })).toHaveAttribute("aria-expanded", "false");
    // Nothing went to the server, and nothing says it was confirmed.
    expect(h.send).not.toHaveBeenCalled();
    expect(screen.queryByText("Reported")).not.toBeInTheDocument();
    expect(screen.queryByText("Saving…")).not.toBeInTheDocument();
    expect(within(li).getByText("Not sent")).toBeInTheDocument();
    // The row shows what was queued, and calling a reported Match makes no sense.
    expect(
      within(li).getByText(`${first!.participantA.entryName} 2–0 ${first!.participantB.entryName}`),
    ).toBeInTheDocument();
    expect(within(li).queryByRole("button", { name: "Call" })).not.toBeInTheDocument();
    expect(within(rowFor(names(second!))).getByRole("button", { name: "Call" })).toBeInTheDocument();

    // The other Round 1 Match that feeds the same Round 2 Match: with its winner, that Match is Ready.
    await report(user, names(second!), second!.participantA.entryName);
    const next = document.querySelector('li[data-provisional="ready"]');
    expect(next).not.toBeNull();
    expect(within(next as HTMLElement).getByText(snapshot.roundNames["WINNERS:2"]!)).toBeInTheDocument();
    expect(within(next as HTMLElement).queryByRole("button", { name: "Call" })).not.toBeInTheDocument();
    await user.click(within(next as HTMLElement).getByRole("button", { expanded: false }));
    expect(screen.getByRole("button", { name: "Queue report" })).toBeInTheDocument();
  });

  it("sends the queue on reconnect, in order, and the rows go back to the server's", async () => {
    const { rows, socket, server, user } = setup();
    await ready(socket);
    act(() => socket.drop());
    const first = rows[0]!;
    await report(
      user,
      `${first.participantA.entryName} vs ${first.participantB.entryName}`,
      first.participantA.entryName,
    );
    expect(h.send).not.toHaveBeenCalled();

    act(() => socket.connect());
    await waitFor(() => expect(h.send).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(server.at(winnersAt(1, first.position)).status).toBe("COMPLETED");
    expect(document.querySelector("li[data-provisional]")).toBeNull();
  });

  it("keeps Provisional state when the page re-renders around it (a refresh)", async () => {
    const { rows, socket, tree, rerender, user } = setup();
    await ready(socket);
    act(() => socket.drop());
    const first = rows[0]!;
    const names = `${first.participantA.entryName} vs ${first.participantB.entryName}`;
    await report(user, names, first.participantA.entryName);
    expect(rowFor(names)).toHaveAttribute("data-provisional", "reported");

    // A refresh gives the page new rows from the server, which know nothing of the queue.
    rerender(tree(rows.map((r) => ({ ...r }))));
    expect(rowFor(names)).toHaveAttribute("data-provisional", "reported");
    rerender(tree(rows.map((r) => ({ ...r }))));
    expect(rowFor(names)).toHaveAttribute("data-queue-status", "queued");
  });

  it("is the server's page, unchanged, while nothing is queued", async () => {
    const { rows, socket } = setup();
    await ready(socket);
    expect(document.querySelector("li[data-provisional]")).toBeNull();
    expect(document.querySelectorAll("li")).toHaveLength(rows.length);
    expect(screen.queryByRole("button", { name: "Queue report" })).not.toBeInTheDocument();
  });
});

describe("the Match panel offline", () => {
  it("opens from the snapshot when it can't load, and shows a queued result as Not sent", async () => {
    const { rows, socket, user } = setup();
    await ready(socket);
    act(() => socket.drop());
    const first = rows[0]!;
    const second = rows[1]!;
    const names = (r: MatchQueueRow) => `${r.participantA.entryName} vs ${r.participantB.entryName}`;

    // A Match nothing is queued on: the panel builds from the snapshot.
    await user.click(screen.getByRole("button", { name: `Open Match panel for ${names(second)}` }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Ready")).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: `Open ${second.participantA.entryName}` }),
    ).toBeVisible();
    await user.keyboard("{Escape}");

    await report(user, names(first), first.participantA.entryName);
    await user.click(screen.getByRole("button", { name: `Open Match panel for ${names(first)}` }));
    expect(await screen.findByText(/Not sent\./)).toBeInTheDocument();
    expect(
      document.querySelector('[data-provisional="reported"][data-queue-status="queued"]'),
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: /Correct result/ })).not.toBeInTheDocument();
  });
});

describe("the Match panel of a Provisional Ready Match", () => {
  it("says it is Ready once the unsent reports are sent, and offers no Call", async () => {
    const { rows, socket, user } = setup();
    await ready(socket);
    act(() => socket.drop());
    const [first, second] = rows;
    const names = (r: MatchQueueRow) => `${r.participantA.entryName} vs ${r.participantB.entryName}`;
    await report(user, names(first!), first!.participantA.entryName);
    await report(user, names(second!), second!.participantA.entryName);
    const next = document.querySelector('li[data-provisional="ready"]') as HTMLElement;
    await user.click(within(next).getByRole("button", { name: /^Open Match panel for / }));
    const dialog = await screen.findByRole("dialog");
    const status = await within(dialog).findByText("Ready once the unsent reports are sent");
    expect(status).toHaveAttribute("data-provisional", "ready");
    expect(within(dialog).queryByText("Ready")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Call" })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Uncall" })).not.toBeInTheDocument();
    // It can still be reported.
    expect(within(dialog).getByRole("button", { name: "Queue report" })).toBeInTheDocument();
  });

  it("is unchanged for a confirmed Ready Match: Ready, with Call", async () => {
    const { rows, socket, user } = setup();
    await ready(socket);
    act(() => socket.drop());
    const second = rows[1]!;
    await user.click(
      screen.getByRole("button", {
        name: `Open Match panel for ${second.participantA.entryName} vs ${second.participantB.entryName}`,
      }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Ready")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Call" })).toBeInTheDocument();
  });
});

describe("leaving the page", () => {
  it("warns only while reports are waiting", async () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const { rows, socket, user } = setup();
    const registered = () => add.mock.calls.filter(([type]) => type === "beforeunload").length;
    const removed = () => remove.mock.calls.filter(([type]) => type === "beforeunload").length;

    await ready(socket);
    expect(registered()).toBe(0);

    act(() => socket.drop());
    const first = rows[0]!;
    await report(
      user,
      `${first.participantA.entryName} vs ${first.participantB.entryName}`,
      first.participantA.entryName,
    );
    expect(registered()).toBe(1);
    expect(removed()).toBe(0);

    act(() => socket.connect());
    await waitFor(() => expect(h.send).toHaveBeenCalled());
    await waitFor(() => expect(removed()).toBe(1));
  });
});

describe("offline reporting on the Bracket", () => {
  it("draws a queued result as Provisional and opens its Match panel from the snapshot", async () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    const server = new FakeServer(snapshot);
    const socket = new FakeSocket();
    h.snapshot.mockImplementation(async () => ({ ok: true, value: server.fetch() }));
    h.loadPanel.mockRejectedValue(new Error("offline"));
    const index = seedIndex(snapshot.seeds);
    const states = snapshot.matches.map((m) => toMatchState(m, index));
    const data = bracketData(snapshot.running!.layout, { matches: states });
    const stored = snapshot.matches.map((m, i) => ({
      matchId: m.id,
      version: m.version,
      position: states[i]!.position,
    }));
    const { user } = renderWithTheme(
      <OfflineReporting
        tournamentId="t1"
        slug="weekly"
        role="ORGANIZER"
        status="STARTED"
        owner={{ id: "u1", name: "Alice" }}
      >
        <LiveTournament
          page={{ tournamentId: "t1", status: "STARTED", matches: stored }}
          createSocket={() => socket}
        >
          <MatchBracket
            {...data}
            staff
            tournamentId="t1"
            slug="weekly"
            pageMatches={stored}
            label="Bracket"
          />
          <QueueActions snapshot={snapshot} />
        </LiveTournament>
      </OfflineReporting>,
    );
    await ready(socket);
    act(() => socket.drop());
    await user.click(screen.getByRole("button", { name: "Queue 1v8" }));

    // The Bracket draws every Match box once per view it has mounted; each agrees.
    const boxes = await screen.findAllByRole("button", { name: /Round 1 Match 1: Alder/ });
    for (const box of boxes) expect(box).toHaveAttribute("data-provisional", "true");
    for (const other of screen.getAllByRole("button", { name: /Round 1 Match 2: / })) {
      expect(other).not.toHaveAttribute("data-provisional");
    }
    const box = boxes[0]!;
    expect(within(box).getByText("not sent")).toBeInTheDocument();

    await user.click(box);
    expect(await screen.findByText(/Not sent\./)).toBeInTheDocument();
  });
});

/** Stands in for the report flow: queues Match 1 of Round 1 through the provider, as the panel and rows do. */
function QueueActions({ snapshot }: { snapshot: ReturnType<typeof makeSnapshot> }) {
  const offline = useOfflineReporting();
  const first = snapshot.matches.find((m) => m.round === 1 && m.position === 1)!;
  return (
    <button
      type="button"
      onClick={() =>
        void offline?.submitReport({
          matchId: first.id,
          version: 1,
          result: { outcome: "PLAYED", scoreA: 2, scoreB: 0 },
        })
      }
    >
      Queue 1v8
    </button>
  );
}

// A failed RSC fetch makes Next hard-navigate (the browser's error page), which would lose the queue,
// so inside `manage` no `router.refresh()` starts unless the device is online and Live.
describe("refreshing around a lost connection", () => {
  /** A live event for a Match, one version newer than the page has it. */
  const newer = (row: MatchQueueRow, snapshot: ReturnType<typeof setup>["snapshot"]) => {
    const match = snapshot.matches.find((m) => m.id === row.matchId)!;
    return {
      type: "match.updated",
      tournamentId: "t1",
      removed: false,
      match: { ...match, version: match.version + 1 },
    };
  };

  it("runs no refresh while Reconnecting…, then exactly one when it's back, however many events came", async () => {
    const { rows, snapshot, socket } = setup();
    await ready(socket);
    h.refresh.mockClear();

    act(() => socket.drop());
    act(() => {
      socket.receive("match.updated", newer(rows[0]!, snapshot));
      socket.receive("match.updated", newer(rows[1]!, snapshot));
      socket.receive("match.updated", newer(rows[2]!, snapshot));
    });
    expect(h.refresh).not.toHaveBeenCalled();

    act(() => socket.connect());
    await act(async () => {});
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it("runs no refresh while the device is offline, even with the socket still up, and one when it's back", async () => {
    const { rows, snapshot, socket } = setup();
    await ready(socket);
    h.refresh.mockClear();

    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    act(() => window.dispatchEvent(new Event("offline")));
    act(() => socket.receive("match.updated", newer(rows[0]!, snapshot)));
    expect(h.refresh).not.toHaveBeenCalled();

    onLine.mockReturnValue(true);
    act(() => window.dispatchEvent(new Event("online")));
    await act(async () => {});
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it("holds the refresh while the queue is being sent, and runs it once the replay is done", async () => {
    const { rows, snapshot, socket, user } = setup();
    await ready(socket);
    act(() => socket.drop());
    const first = rows[0]!;
    await report(
      user,
      `${first.participantA.entryName} vs ${first.participantB.entryName}`,
      first.participantA.entryName,
    );
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const send = h.send.getMockImplementation()!;
    h.send.mockImplementation(async (input) => {
      await held;
      return send(input);
    });
    h.refresh.mockClear();

    act(() => socket.connect());
    await waitFor(() => expect(h.send).toHaveBeenCalledTimes(1));
    // Mid-replay: Live again, but the sent report's event must not start a refresh yet.
    act(() => socket.receive("match.updated", newer(first, snapshot)));
    expect(h.refresh).not.toHaveBeenCalled();

    release();
    await waitFor(() => expect(h.refresh).toHaveBeenCalledTimes(1));
  });

  it("keeps the page when a link is clicked offline, with a notice, and lets it through online", async () => {
    const { socket, user } = setup();
    await ready(socket);
    const link = document.body.appendChild(document.createElement("a"));
    link.href = "/t/weekly/manage/bracket";
    link.textContent = "Bracket";
    const reached = vi.fn((event: Event) => event.preventDefault());
    document.addEventListener("click", reached);

    await user.click(link);
    expect(reached).toHaveBeenCalledTimes(1);

    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    act(() => window.dispatchEvent(new Event("offline")));
    reached.mockClear();
    await user.click(link);
    expect(reached).not.toHaveBeenCalled();

    onLine.mockReturnValue(true);
    act(() => window.dispatchEvent(new Event("online")));
    await act(async () => {});
    await user.click(link);
    expect(reached).toHaveBeenCalledTimes(1);

    document.removeEventListener("click", reached);
    link.remove();
  });
});
