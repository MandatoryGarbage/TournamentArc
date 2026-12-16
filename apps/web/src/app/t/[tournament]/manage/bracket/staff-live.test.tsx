import { legacyPage, type LegacyStage } from "@/test/legacy-page";
import { act, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bracketData, layoutFor, W } from "@/components/bracket/fixtures";
import { LiveTournament } from "@/components/live/live-tournament";
import { FakeSocket } from "@/lib/live/fake-socket";
import { livePageData } from "@/lib/live/page-data";
import type { PageMatch, PageStage, TournamentPage } from "@/server/tournament-page";
import { LiveReads, matchUpdatedEvent } from "@/test/live-reads";
import { renderWithTheme } from "@/test/render";
import { StaffBracket } from "./staff-bracket";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/components/staff/actions", () => ({ staffRoleAction: vi.fn() }));
vi.mock("./actions", () => ({ startStageAction: vi.fn() }));
vi.mock("@/components/match-panel", () => ({
  MatchPanel: ({
    matchId,
    onParticipantSelect,
  }: {
    matchId: string | null;
    onParticipantSelect?: (id: string) => void;
  }) =>
    matchId ? (
      <div role="dialog" aria-label="Match panel">
        <button onClick={() => onParticipantSelect?.("p-alice")}>Open Alice</button>
      </div>
    ) : null,
}));
vi.mock("@/components/participant-panel", () => ({
  ParticipantPanel: ({ participantId }: { participantId: string | null }) =>
    participantId ? (
      <div role="dialog" aria-label="Participant panel">
        {participantId}
      </div>
    ) : null,
}));

const stage = (number: number, name: string, status: PageStage["status"]): LegacyStage => ({
  stageId: `stage-${number}`,
  name,
  slug: name.toLowerCase(),
  number,
  status,
  cut: null,
  pools: [
    {
      poolId: `pool-${number}`,
      number: 1,
      label: null,
      complete: status === "COMPLETED",
      qualifierCount: null,
      qualifiers: [],
      section: { kind: "pool", stage: number, pool: 1 },
    },
  ],
});

function page(stages: LegacyStage[], version = 1): TournamentPage {
  const layout = layoutFor("singleElimination", 8, [
    { cut: 4, pools: 1, firstTo: 2 },
    { cut: null, pools: 1, firstTo: 3 },
  ]);
  return legacyPage({
    tournamentId: "t1",
    name: "Friday Weekly",
    slug: "friday-weekly",
    description: null,
    descriptionImages: {},
    eventSlug: null,
    eventName: null,
    eventLogoImageId: null,
    eventBannerImageId: null,
    eventTournaments: [],
    schedule: null,
    title: { titleId: "title-1", name: "SF6" },
    format: "SINGLE_ELIMINATION",
    formatChain: ["SINGLE_ELIMINATION"],
    status: "STARTED",
    published: true,
    registrationOpen: false,
    grandFinalsReset: true,
    nameRoundsFrom: "TOP_8",
    viewerRole: null,
    stages,
    participants: [],
    matches: [
      {
        matchId: "m1",
        version,
        stageId: "stage-1",
        poolId: "pool-1",
        position: W(1, 1),
        status: "READY",
      } as unknown as PageMatch,
    ],
    placements: [],
    bracket: bracketData(layout, { stageNames: ["Pools", "Top 4"] }),
    projected: false,
    blocked: [],
  });
}

function setup(reads: TournamentPage[], role: "ADMIN" | "ORGANIZER" = "ADMIN") {
  const socket = new FakeSocket();
  const view = renderWithTheme(
    <LiveReads reads={[reads[0]!, ...reads]} router={router}>
      {(read) => (
        <LiveTournament page={livePageData(read)} createSocket={() => socket}>
          <StaffBracket page={read} role={role} />
        </LiveTournament>
      )}
    </LiveReads>,
  );
  act(() => socket.connect());
  return { socket, ...view };
}

const indicator = () => screen.getAllByRole("status").find((el) => el.hasAttribute("data-state"))!;

const running = () => page([stage(1, "Pools", "STARTED"), stage(2, "Top 4", "DRAFT")]);
const done = () => page([stage(1, "Pools", "COMPLETED"), stage(2, "Top 4", "DRAFT")], 2);

beforeEach(() => router.refresh.mockReset());

describe("the staff Bracket view on a live page", () => {
  it("shows the Live indicator", () => {
    setup([running()]);
    expect(indicator()).toHaveTextContent("Live");
  });

  it("shows Stage 2's Start button to an Admin as soon as Stage 1 completes", () => {
    const { socket } = setup([running(), done()]);
    expect(screen.queryByRole("button", { name: "Start Top 4" })).not.toBeInTheDocument();

    act(() => socket.receive("match.updated", matchUpdatedEvent("m1", 2)));

    expect(screen.getByRole("button", { name: "Start Top 4" })).toBeInTheDocument();
  });

  it("never shows Start to an Organizer, even once Stage 1 completes", () => {
    const { socket } = setup([running(), done()], "ORGANIZER");
    act(() => socket.receive("match.updated", matchUpdatedEvent("m1", 2)));
    expect(screen.queryByRole("button", { name: /^Start/ })).not.toBeInTheDocument();
    expect(screen.getAllByText("Completed").length).toBeGreaterThan(0);
  });

  it("opens the Participant panel from a name in the Match panel", async () => {
    const { user } = setup([running()]);
    await user.click(screen.getAllByRole("button", { name: /Round 1 Match 1:/ })[0]!);
    await user.click(screen.getByRole("button", { name: "Open Alice" }));
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: "Participant panel" })).toHaveTextContent("p-alice"),
    );
    expect(screen.queryByRole("dialog", { name: "Match panel" })).not.toBeInTheDocument();
  });
});
