// @vitest-environment jsdom
import { startRealtimeServer, type RealtimeServer } from "@tournamentarc/realtime";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { io } from "socket.io-client";
import type { ReactElement } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { LiveTournament } from "@/components/live/live-tournament";
import { livePageData } from "@/lib/live/page-data";
import { TournamentView } from "@/app/t/[tournament]/tournament-view";
import { redisPublisher } from "./live-updates";
import { reportResult } from "./matches";
import { tournamentPage, type TournamentPage } from "./tournament-page";
import { publishTournament } from "./tournaments";
import { db } from "./testing/db";
import { setUpStartedStage } from "./testing/fixtures";

// A reported result reaches an open public page without a reload: the real operation publishes to
// Redis, the real realtime service emits to the room, the page's live client joins over a real
// Socket.IO connection and refetches. Only Next's `router.refresh()` is stood in for, by re-running
// the page read and re-rendering with it, which is what Next does with the Server Component.

const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";

let rerender: (ui: ReactElement) => void;
const router = {
  refresh: vi.fn(async () => {
    const next = await tournamentPage(db, null, { slug });
    act(() => rerender(tree(next)));
  }),
};
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/t/weekly" }));
// The page's entry row asks the server who's looking; nobody is signed in here.
vi.mock("@/app/registration-actions", () => ({
  myEntriesAction: vi.fn(async () => ({ ok: false, error: { kind: "SignedOutError" } })),
  enterAction: vi.fn(),
  editEntryNameAction: vi.fn(),
  dropEntryAction: vi.fn(),
  setAllEntryNamesAction: vi.fn(),
  checkInAction: vi.fn(),
}));

let slug = "";
let realtime: RealtimeServer;
const publisher = redisPublisher(redisUrl);

const tree = (page: TournamentPage) => (
  <LiveTournament
    page={livePageData(page)}
    createSocket={() => io(`http://localhost:${realtime.port}`, { transports: ["websocket"] })}
  >
    <TournamentView page={page} />
  </LiveTournament>
);

beforeAll(async () => {
  realtime = await startRealtimeServer({ port: 0, redisUrl, webOrigins: ["http://localhost:3000"] });
});
afterEach(cleanup);
afterAll(async () => {
  await publisher.close();
  await realtime?.close();
});

describe("a public Tournament page, live", () => {
  it("shows a reported result without a reload", async () => {
    const { tournament, admin, organizer, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 2,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    });
    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    slug = tournament.slug;

    const page = await tournamentPage(db, null, { slug });
    const view = render(tree(page));
    rerender = view.rerender;
    expect(screen.getByRole("heading", { name: "Placements so far" })).toBeTruthy();
    expect(screen.getByText("Nobody has been knocked out yet.")).toBeTruthy();

    // Joined the room: the indicator says Live, and the page has refetched once.
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Live"));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    router.refresh.mockClear();

    const final = await match("WINNERS", 1, 1);
    await reportResult(
      db,
      organizer.id,
      { tournamentId: tournament.id, matchId: final.id, version: final.version, scoreA: 2, scoreB: 0 },
      publisher,
    );

    // The status, the Match's winner and the Placements all update, with no reload.
    await waitFor(() => expect(screen.getByRole("heading", { name: "Placements" })).toBeTruthy(), {
      timeout: 5_000,
    });
    expect(screen.getAllByText("Completed").length).toBeGreaterThan(0);
    expect(screen.getByLabelText("1st")).toBeTruthy();
    expect(screen.getByText("winner")).toBeTruthy();
    expect(screen.queryByText("Nobody has been knocked out yet.")).toBeNull();
  }, 20_000);
});
