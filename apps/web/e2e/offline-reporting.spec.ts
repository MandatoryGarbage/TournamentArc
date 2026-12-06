import type { Locator, Page } from "@playwright/test";
import { addStaff } from "../src/server/staff";
import {
  TWO_STAGES,
  createStartedTournament,
  createUser,
  e2eDb,
  expect,
  signedInContext,
  test,
  type StartedTournament,
} from "./fixtures";

// Offline reporting (issue #72, ui-core §6.9): an Organizer whose page is open keeps reporting after the
// connection drops; the reports wait as Queued reports and are sent in order when it comes back.

const DRAIN_TIMEOUT = 60_000;

const indicator = (page: Page): Locator => page.locator("[role=status][data-state]");
const queuePath = (t: StartedTournament) => `/t/${t.slug}/manage/queue`;
const bracketPath = (t: StartedTournament) => `/t/${t.slug}/manage/bracket`;
const openQueueLive = (page: Page, t: StartedTournament) => openLive(page, queuePath(t));
/** A Match row's main button: "A vs B". */
const rowButton = (page: Page, names: string) => page.getByRole("button", { name: names, exact: true });
const anyProvisional = (page: Page) => page.locator("[data-provisional]");
/** Queue rows the Organizer can still report: not already holding a Queued report. */
const reportable = (page: Page) =>
  page.locator('li:not([data-provisional="reported"]) button[aria-expanded][aria-label*=" vs "]');

/**
 * Opens the Match queue and waits until the page is quiet enough to go offline: Live, the Bracket snapshot
 * (the provider's first Server Action, a POST to the page; it is inert before it) has arrived, and the
 * refresh that joining the room triggers (an RSC GET) is done. The app starts no refresh while offline
 * (live-tournament.tsx), but one already in flight when the network is cut still makes Next hard-navigate
 * to the browser's error page: that residual window is why the join refresh is awaited here (see the
 * report: `experimental.useOffline` would close it).
 */
async function openLive(page: Page, path: string) {
  const snapshot = page.waitForResponse(
    (response) => response.request().method() === "POST" && response.url().includes(path),
  );
  const refreshed = page.waitForResponse(
    (response) => response.request().method() === "GET" && response.url().includes("_rsc="),
  );
  await page.goto(path);
  await expect(indicator(page)).toHaveAttribute("data-state", "live");
  await Promise.all([snapshot, refreshed]);
}

/** Records what the page asks Next for, so a test can show a lost connection never moved it. */
function watchNavigation(page: Page) {
  const seen = {
    rscFailed: [] as string[],
    offlineRsc: [] as string[],
    urls: [] as string[],
    offline: false,
  };
  page.on("requestfailed", (request) => {
    if (request.url().includes("_rsc=")) seen.rscFailed.push(request.url());
  });
  page.on("request", (request) => {
    if (seen.offline && request.url().includes("_rsc=")) seen.offlineRsc.push(request.url());
  });
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) seen.urls.push(frame.url());
  });
  return seen;
}

async function goOffline(page: Page) {
  await page.context().setOffline(true);
  await expect(indicator(page)).not.toHaveAttribute("data-state", "live");
}

async function goOnline(page: Page) {
  await page.context().setOffline(false);
  await expect(indicator(page)).toHaveAttribute("data-state", "live");
}

/** Opens the row and enters a sweep for Participant A or B (First To 2), then taps the submit button. */
async function report(page: Page, names: string, winner: "A" | "B", submit: "Queue report" | "Submit Score") {
  const [a, b] = names.split(" vs ");
  await rowButton(page, names).click();
  await page
    .getByRole("group", { name: `Games won by ${winner === "A" ? a : b}` })
    .getByRole("button", { name: "2" })
    .click();
  await page.getByRole("button", { name: submit, exact: true }).click();
}

interface Entered {
  names: string;
  winner: string;
  /** Whether only Queued reports made the Match Ready. */
  wasProvisionalReady: boolean;
}

/**
 * Queues `count` reports, Participant A winning each time, waiting for the next reportable row (one
 * the chain just made Ready, or one of the first Round). Ends by checking that nothing else is reportable.
 */
async function queueEverything(page: Page, count: number): Promise<Entered[]> {
  const entered: Entered[] = [];
  for (let i = 0; i < count; i++) {
    const button = reportable(page).first();
    await expect(button).toBeVisible();
    const names = (await button.getAttribute("aria-label"))!;
    const wasProvisionalReady =
      (await rowButton(page, names).locator("xpath=ancestor::li[1]").getAttribute("data-provisional")) ===
      "ready";
    await report(page, names, "A", "Queue report");
    const li = rowButton(page, names).locator("xpath=ancestor::li[1]");
    await expect(li).toHaveAttribute("data-provisional", "reported");
    await expect(li).toHaveAttribute("data-queue-status", "queued");
    entered.push({ names, winner: names.split(" vs ")[0]!, wasProvisionalReady });
  }
  await expect(reportable(page)).toHaveCount(0);
  return entered;
}

/** The Tournament's Matches as the server has them, completed ones in the order they were reported. */
async function completedInOrder(t: StartedTournament) {
  const matches = await e2eDb().match.findMany({
    where: { tournamentId: t.id, status: "COMPLETED" },
    orderBy: { reportedAt: "asc" },
    include: { participantA: true, participantB: true, winner: true },
  });
  return matches.map((m) => ({
    names: `${m.participantA!.entryName} vs ${m.participantB!.entryName}`,
    winner: m.winner!.entryName,
  }));
}

const completedCount = (t: StartedTournament) =>
  e2eDb().match.count({ where: { tournamentId: t.id, status: "COMPLETED" } });

/** Round 1 Matches of the Winners side, by position, with entry names. */
async function firstRound(t: StartedTournament) {
  const matches = await e2eDb().match.findMany({
    where: { tournamentId: t.id, round: 1, side: "WINNERS" },
    orderBy: { position: "asc" },
    include: { participantA: true, participantB: true },
  });
  return matches.map((m) => ({
    id: m.id,
    names: `${m.participantA!.entryName} vs ${m.participantB!.entryName}`,
    a: m.participantA!.entryName,
    b: m.participantB!.entryName,
  }));
}

async function secondOrganizer(t: StartedTournament) {
  const user = await createUser("E2E Organizer B");
  await addStaff(e2eDb(), t.admin.id, { tournamentId: t.id, userId: user.id, role: "ORGANIZER" });
  return user;
}

test.describe("offline reporting", () => {
  test("reports a whole Pool offline, then sends it on reconnect: server and a second viewer agree", async ({
    tournament,
    organizerPage,
    spectatorPage,
  }) => {
    test.setTimeout(150_000);
    await spectatorPage.goto(`/t/${tournament.slug}`);
    await expect(indicator(spectatorPage)).toHaveAttribute("data-state", "live");
    await openQueueLive(organizerPage, tournament);

    await goOffline(organizerPage);
    const entered = await queueEverything(organizerPage, 7);

    // 4 Quarters, then 2 Semis and the Final that only the Queued reports made Ready.
    expect(entered).toHaveLength(7);
    expect(entered.filter((e) => e.wasProvisionalReady)).toHaveLength(3);
    await expect(organizerPage.locator('li[data-provisional="reported"]')).toHaveCount(7);
    await expect(organizerPage.locator('li[data-queue-status="queued"]')).toHaveCount(7);

    // Nothing reached the server, and nobody else sees anything provisional.
    expect(await completedCount(tournament)).toBe(0);
    await expect(anyProvisional(spectatorPage)).toHaveCount(0);
    await expect(
      spectatorPage.getByRole("group", { name: /Match \d+:/ }).filter({ hasText: /winner/ }),
    ).toHaveCount(0);

    await goOnline(organizerPage);
    await expect(anyProvisional(organizerPage)).toHaveCount(0, { timeout: DRAIN_TIMEOUT });

    await expect.poll(() => completedCount(tournament), { timeout: DRAIN_TIMEOUT }).toBe(7);
    // Same Matches, same winners, sent in the order they were entered.
    expect(await completedInOrder(tournament)).toEqual(
      entered.map(({ names, winner }) => ({ names, winner })),
    );
    await expect
      .poll(async () => (await e2eDb().tournament.findUniqueOrThrow({ where: { id: tournament.id } })).status)
      .toBe("COMPLETED");
    expect(await e2eDb().placement.count({ where: { participant: { tournamentId: tournament.id } } })).toBe(
      8,
    );

    // The second viewer sees the final result without reloading.
    const champion = entered.at(-1)!.winner;
    await expect(spectatorPage.getByRole("listitem", { name: "1st" })).toContainText(champion);
    await expect(anyProvisional(spectatorPage)).toHaveCount(0);
  });

  test("the chain stops at the Stage boundary: Stage 2 stays closed until back online", async ({
    browser,
  }) => {
    test.setTimeout(150_000);
    const t = await createStartedTournament({ participants: 8, stages: TWO_STAGES });
    const context = await signedInContext(browser, t.organizer);
    const page = await context.newPage();
    await openQueueLive(page, t);

    await goOffline(page);
    const entered = await queueEverything(page, 4);
    expect(entered).toHaveLength(4); // each Pool of 4 is decided after its first Round: the cut is 2 per Pool

    await expect(page.locator("[data-stage-boundary]")).toContainText(
      "Next Stage starts once you're back online",
    );
    // No Match of the next Stage became reportable.
    await expect(page.locator("li", { hasText: "Top 4" })).toHaveCount(0);
    await expect(reportable(page)).toHaveCount(0);
    expect(await completedCount(t)).toBe(0);

    await goOnline(page);
    await expect(anyProvisional(page)).toHaveCount(0, { timeout: DRAIN_TIMEOUT });
    await expect.poll(() => completedCount(t), { timeout: DRAIN_TIMEOUT }).toBe(4);
    await expect(page.locator("[data-stage-boundary]")).toHaveCount(0);

    await expect
      .poll(async () =>
        (await e2eDb().stage.findMany({ where: { tournamentId: t.id }, orderBy: { position: "asc" } })).map(
          (s) => s.status,
        ),
      )
      .toEqual(["COMPLETED", "DRAFT"]);
    expect(
      await e2eDb().match.count({ where: { tournamentId: t.id, pool: { stage: { id: t.stageIds[1]! } } } }),
    ).toBe(0);
    await context.close();
  });

  test("the staff Bracket and the Match panel draw queued results as Provisional, with no Qualifiers from them", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const t = await createStartedTournament({ participants: 8, stages: TWO_STAGES });
    const context = await signedInContext(browser, t.organizer);
    const page = await context.newPage();
    await openLive(page, bracketPath(t));
    await goOffline(page);

    const matches = [
      [1, 1, 8],
      [2, 4, 5],
      [3, 2, 7],
      [4, 3, 6],
    ] as const;
    for (const [n, a, b] of matches) {
      await page
        .getByRole("button", { name: `Quarters Match ${n}: Player ${a} vs Player ${b}` })
        .first()
        .click();
      const dialog = page.getByRole("dialog");
      await dialog
        .getByRole("group", { name: `Games won by Player ${a}` })
        .getByRole("button", { name: "2" })
        .click();
      await dialog.getByRole("button", { name: "Queue report" }).click();
      // The panel stays open and now shows the result as not sent.
      await expect(dialog).toContainText("Not sent. This result is queued on this device");
      await expect(dialog).toContainText(`Player ${a} 2–0 Player ${b}`);
      await dialog.getByRole("button", { name: "Close" }).first().click();
      await expect(dialog).toHaveCount(0);
    }

    await expect(page.locator('[data-provisional="true"]')).toHaveCount(4);
    await expect(page.locator('[data-pool-complete="provisional"]')).toHaveCount(2);
    await expect(page.locator("[data-stage-boundary]")).toContainText(
      "Next Stage starts once you're back online",
    );
    // Qualifier slots and the next Stage don't come from Queued reports.
    await expect(
      page.getByRole("group", { name: "Qualifier → Top 4" }).filter({ hasText: "To be decided" }),
    ).toHaveCount(4);
    await expect(page.getByRole("button", { name: "Semis Match 1: Qualifier vs Qualifier" })).toBeVisible();
    expect(await completedCount(t)).toBe(0);

    await goOnline(page);
    await expect(page.locator("[data-provisional]")).toHaveCount(0, { timeout: DRAIN_TIMEOUT });
    await expect(page.locator("[data-pool-complete]")).toHaveCount(0);
    await expect.poll(() => completedCount(t), { timeout: DRAIN_TIMEOUT }).toBe(4);
    await context.close();
  });

  test("a result reported meanwhile by another Organizer is a Conflict, its dependents are held, the rest land", async ({
    tournament,
    organizerPage,
    browser,
  }) => {
    test.setTimeout(150_000);
    const [qf1, qf2, qf3] = await firstRound(tournament);
    const userB = await secondOrganizer(tournament);
    const contextB = await signedInContext(browser, userB);
    const pageB = await contextB.newPage();
    await openQueueLive(pageB, tournament);
    await openQueueLive(organizerPage, tournament);

    await goOffline(organizerPage);
    await report(organizerPage, qf1!.names, "A", "Queue report");
    await report(organizerPage, qf2!.names, "A", "Queue report");
    // The Semi that both feed is now provisionally Ready: a dependent report.
    const semi = organizerPage.locator(
      'li[data-provisional="ready"] button[aria-expanded][aria-label*=" vs "]',
    );
    await expect(semi).toHaveCount(1);
    const semiNames = (await semi.getAttribute("aria-label"))!;
    await report(organizerPage, semiNames, "A", "Queue report");
    await report(organizerPage, qf3!.names, "A", "Queue report");

    // Meanwhile B reports the first Match online, the other side winning.
    await report(pageB, qf1!.names, "B", "Submit Score");
    await expect
      .poll(async () => (await e2eDb().match.findUniqueOrThrow({ where: { id: qf1!.id } })).status)
      .toBe("COMPLETED");
    const before = await e2eDb().match.findUniqueOrThrow({ where: { id: qf1!.id } });
    expect(before.reportedById).toBe(userB.id);

    await goOnline(organizerPage);
    // Queue order is QF1, QF2, Semi, QF3: once QF3 landed, QF1 was refused and the Semi held.
    await expect
      .poll(async () => (await e2eDb().match.findUniqueOrThrow({ where: { id: qf3!.id } })).status, {
        timeout: DRAIN_TIMEOUT,
      })
      .toBe("COMPLETED");
    expect((await e2eDb().match.findUniqueOrThrow({ where: { id: qf2!.id } })).status).toBe("COMPLETED");

    // B's result is untouched.
    const after = await e2eDb().match.findUniqueOrThrow({ where: { id: qf1!.id } });
    expect(after.winnerId).toBe(before.winnerId);
    expect(after.scoreA).toBe(before.scoreA);
    expect(after.scoreB).toBe(before.scoreB);
    expect(after.version).toBe(before.version);
    expect(after.reportedById).toBe(userB.id);
    expect(after.reportedAt).toEqual(before.reportedAt);
    // The dependent Semi was never sent.
    const completed = await completedInOrder(tournament);
    expect(completed.map((m) => m.names)).not.toContain(semiNames);
    expect(completed).toHaveLength(3); // QF1 (B), QF2, QF3
    await contextB.close();
  });

  test("a report the server already holds, with the identical Score, counts as sent", async ({
    tournament,
    organizerPage,
    browser,
  }) => {
    test.setTimeout(120_000);
    const [qf1] = await firstRound(tournament);
    const userB = await secondOrganizer(tournament);
    const contextB = await signedInContext(browser, userB);
    const pageB = await contextB.newPage();
    await openQueueLive(pageB, tournament);
    await openQueueLive(organizerPage, tournament);

    await goOffline(organizerPage);
    await report(organizerPage, qf1!.names, "A", "Queue report");
    await expect(organizerPage.locator('li[data-provisional="reported"]')).toHaveCount(1);

    await report(pageB, qf1!.names, "A", "Submit Score");
    await expect
      .poll(async () => (await e2eDb().match.findUniqueOrThrow({ where: { id: qf1!.id } })).status)
      .toBe("COMPLETED");
    const before = await e2eDb().match.findUniqueOrThrow({ where: { id: qf1!.id } });

    await goOnline(organizerPage);
    await expect(anyProvisional(organizerPage)).toHaveCount(0, { timeout: DRAIN_TIMEOUT });
    await expect(organizerPage.locator('[data-queue-status="conflict"]')).toHaveCount(0);

    const after = await e2eDb().match.findUniqueOrThrow({ where: { id: qf1!.id } });
    expect(after).toEqual(before);
    expect(after.reportedById).toBe(userB.id);
    await contextB.close();
  });

  test("a lost connection, a missed event and the drain on reconnect never move the page: no refresh is started offline or mid-drain", async ({
    tournament,
    organizerPage,
    browser,
  }) => {
    test.setTimeout(150_000);
    const [qf1, qf2] = await firstRound(tournament);
    const userB = await secondOrganizer(tournament);
    const contextB = await signedInContext(browser, userB);
    const pageB = await contextB.newPage();
    await openQueueLive(pageB, tournament);
    await openQueueLive(organizerPage, tournament);
    const seen = watchNavigation(organizerPage);

    await goOffline(organizerPage);
    seen.offline = true;
    await report(organizerPage, qf1!.names, "A", "Queue report");
    // B reports another Match online: A misses the event, and would have refreshed on it.
    await report(pageB, qf2!.names, "A", "Submit Score");
    await expect.poll(() => completedCount(tournament)).toBe(1);
    await organizerPage.waitForTimeout(1_500);
    expect(seen.offlineRsc).toEqual([]);
    await expect(organizerPage.locator('li[data-provisional="reported"]')).toHaveCount(1);

    seen.offline = false;
    await goOnline(organizerPage);
    await expect(anyProvisional(organizerPage)).toHaveCount(0, { timeout: DRAIN_TIMEOUT });
    await expect.poll(() => completedCount(tournament), { timeout: DRAIN_TIMEOUT }).toBe(2);
    // The owed refresh ran once it was safe: B's result shows without a reload.
    await expect(rowButton(organizerPage, qf2!.names)).toHaveCount(0);

    expect(seen.rscFailed).toEqual([]);
    expect(seen.urls.every((url) => url.endsWith(queuePath(tournament)))).toBe(true);
    await contextB.close();
  });

  test("a link to another manage section is held while offline, and works again online", async ({
    tournament,
    organizerPage,
  }) => {
    test.setTimeout(120_000);
    const [qf1] = await firstRound(tournament);
    await openQueueLive(organizerPage, tournament);
    const seen = watchNavigation(organizerPage);
    const link = organizerPage
      .getByRole("navigation", { name: "Staff sections" })
      .getByRole("link", { name: "Bracket" });

    await goOffline(organizerPage);
    await report(organizerPage, qf1!.names, "A", "Queue report");
    await link.click();
    await expect(organizerPage.getByText("Stay on this page until your reports are sent.")).toBeVisible();
    await organizerPage.waitForTimeout(500);
    expect(organizerPage.url()).toContain(queuePath(tournament));
    expect(seen.urls).toEqual([]);
    await expect(organizerPage.locator('li[data-provisional="reported"]')).toHaveCount(1);

    await goOnline(organizerPage);
    await expect(anyProvisional(organizerPage)).toHaveCount(0, { timeout: DRAIN_TIMEOUT });
    await link.click();
    await expect(organizerPage).toHaveURL(new RegExp(bracketPath(tournament) + "$"));
  });

  test("leaving the page warns only while reports are waiting", async ({ tournament, organizerPage }) => {
    test.setTimeout(120_000);
    const [qf1] = await firstRound(tournament);
    const dialogs: string[] = [];
    organizerPage.on("dialog", (dialog) => dialogs.push(dialog.type()));
    await openQueueLive(organizerPage, tournament);

    await goOffline(organizerPage);
    await report(organizerPage, qf1!.names, "A", "Queue report");
    await expect(organizerPage.locator('li[data-provisional="reported"]')).toHaveCount(1);

    // Closing the page runs beforeunload (without waiting for it to finish); staying keeps the page and the queue.
    const dialog = organizerPage.waitForEvent("dialog");
    await organizerPage.close({ runBeforeUnload: true });
    const warning = await dialog;
    expect(warning.type()).toBe("beforeunload");
    await warning.dismiss();
    expect(organizerPage.isClosed()).toBe(false);

    await goOnline(organizerPage);
    await expect(anyProvisional(organizerPage)).toHaveCount(0, { timeout: DRAIN_TIMEOUT });
    const closed = organizerPage.waitForEvent("close");
    await organizerPage.close({ runBeforeUnload: true });
    await closed;
    expect(dialogs).toEqual(["beforeunload"]);
  });
});

// The queue is saved on the device (issue #134, ui-core §6.9 "Saved on this device").
test.describe("the queue survives a reload", () => {
  /**
   * Lets the page's first Server Action through (the Bracket snapshot) and holds every later POST to the
   * manage pages (the sends) until `release()`, so a restored queue can be looked at before it's sent.
   */
  async function holdSends(page: Page, t: StartedTournament) {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let posts = 0;
    await page.route(
      (url) => url.pathname.startsWith(`/t/${t.slug}/manage`),
      async (route) => {
        if (route.request().method() === "POST" && posts++ > 0) await gate;
        await route.continue().catch(() => {});
      },
    );
    return release;
  }

  /** Queues a sweep for Participant A in the first `count` Matches of Round 1. */
  async function queueFirstRound(page: Page, t: StartedTournament, count: number) {
    const matches = (await firstRound(t)).slice(0, count);
    for (const m of matches) await report(page, m.names, "A", "Queue report");
    await expect(page.locator('li[data-provisional="reported"]')).toHaveCount(count);
    return matches.map((m) => ({ names: m.names, winner: m.a }));
  }

  /** Reloads while offline: the browser shows its own error page, and the page's memory is gone. */
  async function loseThePage(page: Page) {
    await page.reload().catch(() => {});
  }

  test("reports queued offline are restored after a reload once back online, then sent", async ({
    tournament,
    organizerPage,
  }) => {
    test.setTimeout(150_000);
    const page = organizerPage;
    await openQueueLive(page, tournament);
    await goOffline(page);
    const entered = await queueFirstRound(page, tournament, 3);
    await loseThePage(page);

    await page.context().setOffline(false);
    const release = await holdSends(page, tournament);
    await page.goto(queuePath(tournament));
    // Back from storage, listed as not sent, and nothing has reached the server yet.
    await expect(page.getByRole("button", { name: /3 not sent/i })).toBeVisible();
    expect(await completedCount(tournament)).toBe(0);
    await expect(indicator(page)).toHaveAttribute("data-state", "live");
    await expect(page.locator('li[data-provisional="reported"]')).toHaveCount(3);
    await expect(page.locator('li[data-queue-status="queued"]')).toHaveCount(3);

    release();
    await expect(anyProvisional(page)).toHaveCount(0, { timeout: DRAIN_TIMEOUT });
    await expect.poll(() => completedCount(tournament), { timeout: DRAIN_TIMEOUT }).toBe(3);
    expect(await completedInOrder(tournament)).toEqual(entered);

    // Sent means gone from the device too: another reload brings back nothing.
    await page.reload();
    await expect(indicator(page)).toHaveAttribute("data-state", "live");
    await expect(page.getByRole("button", { name: /not sent/i })).toHaveCount(0);
    await expect(anyProvisional(page)).toHaveCount(0);
  });

  test("the connection cut right after Live loses nothing: the queue is back once online", async ({
    tournament,
    organizerPage,
  }) => {
    test.setTimeout(150_000);
    const page = organizerPage;
    await openQueueLive(page, tournament);
    await goOffline(page);
    const entered = await queueFirstRound(page, tournament, 2);
    await loseThePage(page);

    // Back online, the page restores the queue and joins the room; cut the network about 100 ms after Live.
    await page.context().setOffline(false);
    await page.goto(queuePath(tournament)).catch(() => {});
    await expect(indicator(page)).toHaveAttribute("data-state", "live");
    await page.waitForTimeout(100);
    await page.context().setOffline(true);
    // Whether the page held (offline) or Next fell back to the browser's error page, reopening it works.
    await page.waitForTimeout(500);
    await page.context().setOffline(false);
    await page.goto(queuePath(tournament));
    await expect(indicator(page)).toHaveAttribute("data-state", "live");

    await expect.poll(() => completedCount(tournament), { timeout: DRAIN_TIMEOUT }).toBe(2);
    expect(await completedInOrder(tournament)).toEqual(entered);
    await expect(anyProvisional(page)).toHaveCount(0, { timeout: DRAIN_TIMEOUT });
    await expect(page.getByRole("button", { name: /not sent/i })).toHaveCount(0);
  });
});

test.describe("reporting online is unchanged", () => {
  test("with the connection up and nothing queued, a report is saved at once", async ({
    tournament,
    organizerPage,
  }) => {
    const [qf1] = await firstRound(tournament);
    await openQueueLive(organizerPage, tournament);

    await rowButton(organizerPage, qf1!.names).click();
    await expect(organizerPage.getByRole("button", { name: "Queue report" })).toHaveCount(0);
    await organizerPage
      .getByRole("group", { name: `Games won by ${qf1!.a}` })
      .getByRole("button", { name: "2" })
      .click();
    await organizerPage.getByRole("button", { name: "Submit Score" }).click();

    await expect
      .poll(async () => (await e2eDb().match.findUniqueOrThrow({ where: { id: qf1!.id } })).winnerId)
      .not.toBeNull();
    await expect(rowButton(organizerPage, qf1!.names)).toHaveCount(0);
    await expect(anyProvisional(organizerPage)).toHaveCount(0);
    await expect(organizerPage.locator("[data-queue-status]")).toHaveCount(0);
  });

  test("a server rejection is shown at once and never queued", async ({ tournament, organizerPage }) => {
    const [qf1] = await firstRound(tournament);
    await openQueueLive(organizerPage, tournament);

    await rowButton(organizerPage, qf1!.names).click();
    // The Match's version moves under the Organizer without a live event: their page is now stale.
    await e2eDb().match.update({ where: { id: qf1!.id }, data: { version: { increment: 1 } } });
    await organizerPage
      .getByRole("group", { name: `Games won by ${qf1!.a}` })
      .getByRole("button", { name: "2" })
      .click();
    await organizerPage.getByRole("button", { name: "Submit Score" }).click();

    // Nothing was queued and nothing was saved; the Organizer is told, and the connection is still Live.
    await expect(organizerPage.getByText(/This Match was just (updated|reported)/).first()).toBeVisible();
    await expect(anyProvisional(organizerPage)).toHaveCount(0);
    await expect(organizerPage.locator('li[data-provisional], [data-queue-status="queued"]')).toHaveCount(0);
    await expect(indicator(organizerPage)).toHaveAttribute("data-state", "live");
    expect((await e2eDb().match.findUniqueOrThrow({ where: { id: qf1!.id } })).status).not.toBe("COMPLETED");
  });
});

// The counter chip, queue list and "N reports sent" toast (ui-core §6.9 "The queue list").
test.describe("counter chip and sent toast", () => {
  test("the chip counts unsent reports, and a toast announces the drain", async ({
    tournament,
    organizerPage,
  }) => {
    const [qf1, qf2] = await firstRound(tournament);
    await openQueueLive(organizerPage, tournament);
    await goOffline(organizerPage);
    await report(organizerPage, qf1!.names, "A", "Queue report");
    await report(organizerPage, qf2!.names, "A", "Queue report");

    const chip = organizerPage.getByRole("button", { name: /2 not sent/i });
    await expect(chip).toBeVisible();
    await chip.click();
    const dialog = organizerPage.getByRole("dialog");
    await expect(dialog.getByText("Queued", { exact: true })).toHaveCount(2);
    await organizerPage.keyboard.press("Escape");

    await goOnline(organizerPage);
    await expect(organizerPage.getByText("2 reports sent")).toBeVisible({ timeout: DRAIN_TIMEOUT });
    await expect(chip).toHaveCount(0);
  });

  test("a Conflict shows in the queue list and its dependent is Blocked by a conflict", async ({
    tournament,
    organizerPage,
    browser,
  }) => {
    const [qf1, qf2] = await firstRound(tournament);
    const contextB = await signedInContext(browser, await secondOrganizer(tournament));
    const pageB = await contextB.newPage();
    await openQueueLive(pageB, tournament);
    await openQueueLive(organizerPage, tournament);
    await goOffline(organizerPage);
    await report(organizerPage, qf1!.names, "A", "Queue report");
    await report(organizerPage, qf2!.names, "A", "Queue report");
    const semi = organizerPage.locator(
      'li[data-provisional="ready"] button[aria-expanded][aria-label*=" vs "]',
    );
    await report(organizerPage, (await semi.getAttribute("aria-label"))!, "A", "Queue report");
    await report(pageB, qf1!.names, "B", "Submit Score");
    await goOnline(organizerPage);

    await organizerPage.getByRole("button", { name: /not sent/i }).click();
    const dialog = organizerPage.getByRole("dialog");
    await expect(dialog.getByText("Conflict", { exact: true })).toBeVisible({ timeout: DRAIN_TIMEOUT });
    await expect(dialog.getByText("Blocked by a conflict")).toBeVisible();
    await contextB.close();
  });
});
