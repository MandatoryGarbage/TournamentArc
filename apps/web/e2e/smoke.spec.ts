import { TWO_STAGES, createStartedTournament, e2eDb, expect, test } from "./fixtures";

// The harness end to end: sign-in without Discord, a Match reported online, a second viewer updating
// live, and the Live indicator reacting to the network going away.

test("an Organizer reports a Match and a spectator sees it live", async ({
  tournament,
  organizerPage,
  spectatorPage,
}) => {
  const queue = `/t/${tournament.slug}/manage/queue`;

  await spectatorPage.goto(`/t/${tournament.slug}`);
  await expect(spectatorPage.getByRole("status").filter({ hasText: "Live" })).toHaveAttribute(
    "data-state",
    "live",
  );

  await organizerPage.goto(queue);
  const indicator = organizerPage
    .getByRole("status")
    .filter({ hasText: /Live|Connecting|Offline|Reconnecting/ });
  await expect(indicator).toHaveAttribute("data-state", "live");

  // Seed 1 v Seed 8 is Ready first. Open the row, tap a sweep (First To 2 fills the other side with 0).
  await organizerPage.getByRole("button", { name: "Player 1 vs Player 8", exact: true }).click();
  await organizerPage
    .getByRole("group", { name: "Games won by Player 1" })
    .getByRole("button", { name: "2" })
    .click();
  await organizerPage.getByRole("button", { name: "Submit Score" }).click();
  await expect(organizerPage.getByRole("button", { name: "Player 1 vs Player 8", exact: true })).toHaveCount(
    0,
  );

  // The spectator's page updated without a reload: Player 1 advanced, Player 8 is placed 5th.
  await expect(
    spectatorPage.getByRole("group", { name: "Quarters Match 1: Player 1 vs Player 8" }),
  ).toContainText(/winner/);
  await expect(spectatorPage.getByRole("listitem", { name: "5th" })).toContainText("Player 8");
});

test("the Live indicator follows the network", async ({ tournament, organizerPage }) => {
  await organizerPage.goto(`/t/${tournament.slug}/manage/queue`);
  const indicator = organizerPage
    .getByRole("status")
    .filter({ hasText: /Live|Connecting|Offline|Reconnecting/ });
  await expect(indicator).toHaveAttribute("data-state", "live");

  await organizerPage.context().setOffline(true);
  await expect(indicator).not.toHaveAttribute("data-state", "live");
  await expect(indicator).toHaveText(/Offline|Reconnecting…/);

  await organizerPage.context().setOffline(false);
  await expect(indicator).toHaveAttribute("data-state", "live");
  await expect(indicator).toHaveText("Live");
});

test("a two-Stage Tournament starts with Stage 1 Started and Stage 2 in Draft", async () => {
  const t = await createStartedTournament({ participants: 8, stages: TWO_STAGES });
  const stages = await e2eDb().stage.findMany({
    where: { tournamentId: t.id },
    orderBy: { position: "asc" },
  });
  expect(stages.map((s) => s.status)).toEqual(["STARTED", "DRAFT"]);
  expect(await e2eDb().pool.count({ where: { stage: { tournamentId: t.id } } })).toBeGreaterThanOrEqual(2);
});
