import { legacyPage, type LegacyStage } from "@/test/legacy-page";
import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { bracketData, layoutFor, oneStage, Played, W } from "@/components/bracket/fixtures";
import type { BracketData } from "@/components/bracket/types";
import type { RoundRobinData } from "@/components/round-robin/model";
import type {
  PagePlacement,
  PagePool,
  PageQualifier,
  PageStage,
  TournamentPage,
} from "@/server/tournament-page";
import { renderWithTheme } from "@/test/render";
import { ordinal, TournamentView } from "./tournament-view";

const push = vi.hoisted(() => vi.fn());
// The Register control (register-panel.test.tsx) asks the server who's looking; the switcher navigates.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push }),
  usePathname: () => "/t/weekly",
}));
vi.mock("../../registration-actions", () => ({
  myEntriesAction: vi.fn(() => new Promise(() => undefined)),
  enterAction: vi.fn(),
  editEntryNameAction: vi.fn(),
  dropEntryAction: vi.fn(),
  setAllEntryNamesAction: vi.fn(),
  checkInAction: vi.fn(),
}));

// Tournament pages as the read hands them over, with real engine layouts underneath.

const names = ["Alder", "Birch", "Cedar", "Dogwood", "Elm", "Fir", "Ginkgo", "Hazel"];

function pool(stage: number, number: number, extra: Partial<PagePool> = {}): PagePool {
  return {
    poolId: `pool-${stage}-${number}`,
    number,
    label: null,
    complete: false,
    qualifierCount: null,
    qualifiers: [],
    section: { kind: "pool", stage, pool: number },
    ...extra,
  };
}

function stage(number: number, name: string, pools: PagePool[], extra: Partial<PageStage> = {}): LegacyStage {
  return {
    stageId: `stage-${number}`,
    name,
    slug: name.toLowerCase().replace(/\s+/g, "-"),
    number,
    status: "STARTED",
    cut: null,
    pools,
    ...extra,
  };
}

type Legacy = {
  bracket?: BracketData | null;
  roundRobin?: RoundRobinData | null;
  bracketProjected?: boolean;
};

function page(
  extra: Omit<Partial<TournamentPage>, "stages"> & Legacy & { stages?: LegacyStage[] },
): TournamentPage {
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
    title: { titleId: "title-1", name: "Street Fighter 6" },
    format: "DOUBLE_ELIMINATION",
    formatChain: ["DOUBLE_ELIMINATION"],
    status: "STARTED",
    published: true,
    registrationOpen: false,
    grandFinalsReset: true,
    nameRoundsFrom: "TOP_8",
    viewerRole: null,
    stages: [],
    participants: names.map((entryName, i) => ({
      participantId: `p${i + 1}`,
      playerId: `player${i + 1}`,
      entryName,
      seed: i + 1,
      dqFromTournament: false,
    })),
    matches: [],
    placements: [],
    projected: false,
    blocked: [],
    ...extra,
  });
}

const qualifier = (seed: number, side: "winners" | "losers"): PageQualifier => ({
  participantId: `p${seed}`,
  entryName: names[seed - 1]!,
  seed,
  side,
  nextStage: 2,
});

const placement = (seed: number, number: number): PagePlacement => ({
  participantId: `p${seed}`,
  entryName: names[seed - 1]!,
  seed,
  number,
  byDq: false,
});

/** Pools of 4, then a Top 4 with one Pool. */
function poolsThenTop4(): TournamentPage {
  const layout = layoutFor("doubleElimination", 8, [
    { cut: 4, pools: 2, firstTo: 2 },
    { cut: null, pools: 1, firstTo: 3 },
  ]);
  return page({
    bracket: bracketData(layout, { stageNames: ["Pools", "Top 4"] }),
    stages: [
      stage(1, "Pools", [
        pool(1, 1, {
          label: "A",
          qualifierCount: { winners: 1, losers: 1 },
          qualifiers: [qualifier(1, "winners")],
        }),
        pool(1, 2, { qualifierCount: { winners: 1, losers: 1 } }),
      ]),
      stage(2, "Top 4", [pool(2, 1)], { status: "DRAFT" }),
    ],
  });
}

describe("TournamentView", () => {
  it("shows the Format chain in the header", () => {
    renderWithTheme(
      <TournamentView page={{ ...poolsThenTop4(), formatChain: ["ROUND_ROBIN", "DOUBLE_ELIMINATION"] }} />,
    );
    expect(screen.getByText("Round robin → Double Elimination")).toBeInTheDocument();
  });

  it("shows the name, Title, Format and status in the header", () => {
    renderWithTheme(<TournamentView page={poolsThenTop4()} />);
    expect(screen.getByRole("heading", { level: 1, name: "Friday Weekly" })).toBeInTheDocument();
    expect(screen.getByText("Street Fighter 6")).toBeInTheDocument();
    expect(screen.getByText("Double Elimination")).toBeInTheDocument();
    expect(screen.getByText("Status:").parentElement).toHaveTextContent("Started");
    expect(screen.queryByText("Unpublished")).not.toBeInTheDocument();
  });

  it("shows a Draft Tournament's start in the venue's time zone, and not once it has started", () => {
    const schedule = { startsAt: "2027-03-14T00:00:00.000Z", timeZone: "America/New_York" };
    const { unmount } = renderWithTheme(<TournamentView page={page({ status: "DRAFT", schedule })} />);
    expect(screen.getByTestId("tournament-start")).toHaveTextContent("Sat, Mar 13 · 7:00 PM EST");
    unmount();

    renderWithTheme(<TournamentView page={page({ status: "STARTED", schedule })} />);
    expect(screen.queryByTestId("tournament-start")).not.toBeInTheDocument();
  });

  it("shows the description as formatted Markdown, never as HTML", () => {
    renderWithTheme(
      <TournamentView
        page={{ ...poolsThenTop4(), description: "**Bring** a setup.\n\n<script>alert(1)</script>" }}
      />,
    );
    expect(screen.getByText("Bring").tagName).toBe("STRONG");
    expect(document.querySelector("script")).toBeNull();
  });

  it("has no description section when there is none", () => {
    const header = (description: string | null) => {
      const { container, unmount } = renderWithTheme(
        <TournamentView page={{ ...poolsThenTop4(), description }} />,
      );
      const count = container.querySelector("header")!.children.length;
      unmount();
      return count;
    };
    // The description is one more block in the header, and only when there is one.
    expect(header("Rules")).toBe(header(null) + 1);
    expect(header("")).toBe(header(null));
  });

  it("marks an Unpublished Tournament (only its staff see it)", () => {
    renderWithTheme(<TournamentView page={{ ...poolsThenTop4(), published: false }} />);
    expect(screen.getByText("Unpublished")).toBeInTheDocument();
  });

  describe("inside an Event", () => {
    const inEvent = (): TournamentPage => ({
      ...poolsThenTop4(),
      slug: "friday-weekly",
      eventSlug: "fgc-monthly",
      eventName: "FGC Monthly",
      eventTournaments: [
        { slug: "friday-weekly", name: "Friday Weekly", status: "STARTED" },
        { slug: "tekken", name: "Tekken", status: "DRAFT" },
      ],
    });

    it("links back to the Event in the header, and switches to the Event's other Tournaments", async () => {
      const { user } = renderWithTheme(<TournamentView page={inEvent()} />);

      const breadcrumb = within(screen.getByRole("navigation", { name: "Breadcrumb" }));
      expect(breadcrumb.getByRole("link", { name: "FGC Monthly" })).toHaveAttribute("href", "/e/fgc-monthly");
      expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent(
        "FGC Monthly›Friday Weekly",
      );
      // The shared dropdown switcher, not a scrolling strip of links.
      const trigger = screen.getByRole("button", { name: /^Switch Tournament, current:\s*Friday Weekly/ });
      await user.click(trigger);
      const options = screen.getAllByRole("option");
      expect(options.map((o) => o.textContent)).toEqual([
        "Friday WeeklyStatus: In Progress",
        "TekkenStatus: Draft",
      ]);
      expect(options[0]).toHaveAttribute("aria-selected", "true");
      await user.click(screen.getByRole("option", { name: /Tekken/ }));
      expect(push).toHaveBeenCalledWith("/e/fgc-monthly/tekken");
    });

    it("shows the Event's logo next to its name in the breadcrumb, when it has one", () => {
      const { container, rerender } = renderWithTheme(<TournamentView page={inEvent()} />);
      expect(container.querySelector("img")).toBeNull();

      rerender(<TournamentView page={{ ...inEvent(), eventLogoImageId: "logo1" }} />);

      expect(container.querySelector("nav[aria-label=Breadcrumb] img[data-event-logo]")).toHaveAttribute(
        "src",
        "/img/logo1/sm",
      );
    });

    it("has no breadcrumb or switcher for a standalone Tournament", () => {
      renderWithTheme(<TournamentView page={poolsThenTop4()} />);

      expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).toBeNull();
      expect(screen.queryByRole("button", { name: /Switch Tournament/ })).toBeNull();
    });

    it("has no switcher when the Event has no other Published Tournament", () => {
      renderWithTheme(
        <TournamentView page={{ ...inEvent(), eventTournaments: [inEvent().eventTournaments[0]!] }} />,
      );

      expect(screen.queryByRole("button", { name: /Switch Tournament/ })).toBeNull();
    });
  });

  describe("Stage tabs", () => {
    it("shows a multi-Pool Stage as a grid of Pools with progress and Qualifiers so far, linking to each Pool page", () => {
      renderWithTheme(<TournamentView page={poolsThenTop4()} />);

      expect(screen.getByRole("tab", { name: "Pools", selected: true })).toBeInTheDocument();
      const grid = screen.getByRole("list", { name: "Pools Pools" });
      const cards = within(grid).getAllByRole("article");
      expect(cards.map((c) => c.getAttribute("aria-label"))).toEqual(["A", "Pool 2"]);
      // No Bracket is drawn for a multi-Pool Stage: the Pool page draws it.
      expect(screen.queryByRole("region", { name: "Pools" })).not.toBeInTheDocument();
      expect(screen.queryByRole("group", { name: /Round 1 Match 1:/ })).not.toBeInTheDocument();

      const a = within(grid).getByRole("article", { name: "A" });
      expect(within(a).getByRole("link", { name: "A" })).toHaveAttribute("href", "/t/friday-weekly/pools/A");
      expect(within(a).getByText("0 of 0 Matches done")).toBeInTheDocument();
      expect(within(a).getByText("Qualifiers so far (1 of 2)")).toBeInTheDocument();
      expect(within(a).getByText("Alder")).toBeInTheDocument();
      expect(within(a).getByText("Winners Bracket")).toBeInTheDocument();

      const two = within(grid).getByRole("article", { name: "Pool 2" });
      expect(within(two).getByRole("link", { name: "Pool 2" })).toHaveAttribute(
        "href",
        "/t/friday-weekly/pools/2",
      );
      expect(within(two).getByText("None yet")).toBeInTheDocument();
    });

    it("counts a Pool's Completed Matches and says when it's complete", () => {
      const p = poolsThenTop4();
      const match = (id: string, poolId: string, status: "COMPLETED" | "READY") =>
        ({ matchId: id, poolId, status }) as TournamentPage["matches"][number];
      p.matches = [
        match("m1", "pool-1-1", "COMPLETED"),
        match("m2", "pool-1-1", "READY"),
        match("m3", "pool-1-1", "READY"),
      ];
      p.stages[0]!.pools[1]!.complete = true;
      renderWithTheme(<TournamentView page={p} />);
      expect(screen.getByText("1 of 3 Matches done")).toBeInTheDocument();
      const two = screen.getByRole("article", { name: "Pool 2" });
      expect(within(two).getByText("Complete")).toBeInTheDocument();
      expect(within(two).getByText("Qualifiers (0 of 2)")).toBeInTheDocument();
    });

    it("shows a single-Pool Stage's Bracket directly", async () => {
      const { user } = renderWithTheme(<TournamentView page={poolsThenTop4()} />);
      await user.click(screen.getByRole("tab", { name: "Top 4" }));

      expect(screen.queryByRole("list", { name: "Top 4 Pools" })).not.toBeInTheDocument();
      // The Bracket wrapper, with the Bracket / Round by Round toggle, drawing the Top 4 section.
      expect(screen.getByRole("group", { name: "Bracket view" })).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Losers Bracket" })).toBeInTheDocument();
      expect(screen.getAllByRole("group", { name: /^Grand Finals/ }).length).toBeGreaterThan(0);
    });

    it("draws the Bracket without tabs when there's only one Stage", () => {
      const layout = layoutFor("singleElimination", 4, oneStage());
      const played = new Played(layout).start().win(W(1, 1), "A");
      renderWithTheme(
        <TournamentView
          page={page({
            format: "SINGLE_ELIMINATION",
            formatChain: ["SINGLE_ELIMINATION"],
            bracket: played.data(["Bracket"]),
            stages: [stage(1, "Main", [pool(1, 1)])],
          })}
        />,
      );
      expect(screen.queryByRole("tab")).not.toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 2, name: "Main" })).toBeInTheDocument();
      expect(screen.getByRole("group", { name: /^Winners Bracket Round 1 Match 1:/ })).toBeInTheDocument();
    });

    it("opens on the latest Stage that has started", () => {
      const p = poolsThenTop4();
      p.stages[0]!.status = "COMPLETED";
      p.stages[1]!.status = "STARTED";
      renderWithTheme(<TournamentView page={p} />);
      expect(screen.getByRole("tab", { name: "Top 4", selected: true })).toBeInTheDocument();
    });
  });

  describe("Placements", () => {
    const placements = [placement(1, 1), placement(2, 2), placement(3, 3), placement(5, 5), placement(6, 5)];

    it('says "so far" until the Tournament is Completed', () => {
      renderWithTheme(<TournamentView page={{ ...poolsThenTop4(), placements }} />);
      expect(screen.getByRole("heading", { name: "Placements so far" })).toBeInTheDocument();
    });

    it('drops "so far" once the Tournament is Completed', () => {
      renderWithTheme(<TournamentView page={{ ...poolsThenTop4(), status: "COMPLETED", placements }} />);
      expect(screen.getByRole("heading", { name: "Placements" })).toBeInTheDocument();
      expect(screen.queryByText(/so far/i, { selector: "h2" })).not.toBeInTheDocument();
    });

    it("shows shared Placements as shared", () => {
      renderWithTheme(<TournamentView page={{ ...poolsThenTop4(), placements }} />);
      const list = screen.getByRole("heading", { name: "Placements so far" })
        .nextElementSibling as HTMLElement;
      const rows = within(list).getAllByRole("listitem", { name: /^\d/ });
      expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual(["1st", "2nd", "3rd", "5th (shared)"]);
      const fifth = rows[3]!;
      expect(within(fifth).getByText("shared")).toBeInTheDocument();
      expect(within(fifth).getByText("Elm")).toBeInTheDocument();
      expect(within(fifth).getByText("Fir")).toBeInTheDocument();
    });

    it("says so when nobody has been knocked out yet", () => {
      renderWithTheme(<TournamentView page={poolsThenTop4()} />);
      expect(screen.getByText("Nobody has been knocked out yet.")).toBeInTheDocument();
    });
  });

  describe("a Published Tournament in Draft", () => {
    function draft(): TournamentPage {
      const layout = layoutFor("doubleElimination", 8, oneStage());
      const p = page({
        status: "DRAFT",
        projected: true,
        bracket: bracketData(layout),
        stages: [stage(1, "Main", [pool(1, 1)], { status: "DRAFT" })],
      });
      // An unseeded Participant comes last.
      p.participants[7] = { ...p.participants[7]!, seed: null };
      return p;
    }

    it("shows the Register control while registration is open, and says it's closed otherwise", () => {
      const { unmount } = renderWithTheme(<TournamentView page={{ ...draft(), registrationOpen: true }} />);
      expect(screen.getByRole("button", { name: "Register" })).toBeDisabled();
      unmount();

      renderWithTheme(<TournamentView page={draft()} />);
      expect(screen.getByText("Registration closed")).toBeInTheDocument();
    });

    it("has no Register control once the Tournament has started, and shows the same control inside an Event", () => {
      const { unmount } = renderWithTheme(
        <TournamentView
          page={{ ...draft(), status: "STARTED", projected: false, registrationOpen: false }}
        />,
      );
      expect(screen.queryByText("Registration closed")).not.toBeInTheDocument();
      unmount();

      // A Tournament in an Event has its entry row on its page too, with the Event's registration deciding.
      renderWithTheme(
        <TournamentView
          page={{ ...draft(), eventSlug: "fgc-monthly", eventName: "FGC Monthly", registrationOpen: false }}
        />,
      );
      expect(screen.getByText("Registration closed")).toBeInTheDocument();
    });

    it("lists the Participants in Seed order", () => {
      renderWithTheme(<TournamentView page={draft()} />);
      const list = screen.getByRole("heading", { name: "Participants" }).nextElementSibling as HTMLElement;
      const rows = within(list).getAllByRole("listitem");
      expect(rows.map((r) => r.textContent)).toEqual([
        "1 SeedAlder",
        "2 SeedBirch",
        "3 SeedCedar",
        "4 SeedDogwood",
        "5 SeedElm",
        "6 SeedFir",
        "7 SeedGinkgo",
        "– not seededHazel",
      ]);
    });

    it('shows the Projected Bracket, marked "Projected, may change", and no Stage tabs or Placements', () => {
      renderWithTheme(<TournamentView page={draft()} />);
      expect(screen.getByRole("heading", { name: "Projected Bracket" })).toBeInTheDocument();
      expect(screen.getByText("Projected, may change")).toBeInTheDocument();
      const projected = screen.getByRole("region", { name: "Projected Bracket" });
      expect(within(projected).getByRole("region", { name: "Bracket" })).toBeInTheDocument();
      expect(screen.queryByRole("tab")).not.toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: /Placements/ })).not.toBeInTheDocument();
    });

    it("says why when the Bracket can't be laid out", () => {
      renderWithTheme(
        <TournamentView
          page={{
            ...draft(),
            segments: [
              {
                kind: "bracket",
                bracketId: "stage-1",
                stageIds: ["stage-1"],
                bracket: null,
                projected: false,
              },
            ],
            blocked: [{ code: "tooFewParticipants", message: "Add at least 2 Participants." }] as never,
          }}
        />,
      );
      expect(screen.getByText("The Bracket can't be laid out yet.")).toBeInTheDocument();
      expect(screen.getByText("Add at least 2 Participants.")).toBeInTheDocument();
    });
  });

  it("renders in dark mode too", async () => {
    renderWithTheme(<TournamentView page={poolsThenTop4()} />, { colorScheme: "dark" });
    expect(window.matchMedia("(prefers-color-scheme: dark)").matches).toBe(true);
    expect(screen.getByRole("heading", { level: 1, name: "Friday Weekly" })).toBeInTheDocument();
  });
});

describe("ordinal", () => {
  describe("staff bar", () => {
    const links = () =>
      within(screen.getByRole("navigation", { name: "Staff" }))
        .getAllByRole("link")
        .map((a) => [a.textContent, a.getAttribute("href")]);

    it("gives an Admin every section of the staff area", () => {
      renderWithTheme(<TournamentView page={{ ...poolsThenTop4(), viewerRole: "ADMIN" }} />);
      expect(links()).toEqual([
        ["Queue", "/t/friday-weekly/manage/queue"],
        ["Bracket", "/t/friday-weekly/manage/bracket"],
        ["Participants", "/t/friday-weekly/manage/participants"],
        ["Setup", "/t/friday-weekly/manage?setup"],
      ]);
    });

    it("leaves the Admin-only Setup out for an Organizer", () => {
      renderWithTheme(<TournamentView page={{ ...poolsThenTop4(), viewerRole: "ORGANIZER" }} />);
      expect(links().map(([label]) => label)).toEqual(["Queue", "Bracket", "Participants"]);
    });

    it("links a Tournament in an Event to its /e/ staff area", () => {
      renderWithTheme(
        <TournamentView
          page={{
            ...poolsThenTop4(),
            eventSlug: "fgc-monthly",
            eventName: "FGC Monthly",
            viewerRole: "ORGANIZER",
          }}
        />,
      );
      expect(links()[0]).toEqual(["Queue", "/e/fgc-monthly/friday-weekly/manage/queue"]);
    });

    it("shows nothing, and no hint of the staff area, to everyone else", () => {
      const { container } = renderWithTheme(<TournamentView page={poolsThenTop4()} />);
      expect(screen.queryByRole("navigation", { name: "Staff" })).not.toBeInTheDocument();
      expect(container.innerHTML).not.toContain("/manage");
    });
  });

  it.each([
    [1, "1st"],
    [2, "2nd"],
    [3, "3rd"],
    [4, "4th"],
    [5, "5th"],
    [11, "11th"],
    [12, "12th"],
    [13, "13th"],
    [21, "21st"],
    [33, "33rd"],
    [49, "49th"],
    [113, "113th"],
  ])("%i → %s", (n, expected) => expect(ordinal(n)).toBe(expected));
});
