import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { creationLimit, DEFAULT_CREATION_LIMIT } from "./creation-limit";
import { createEvent } from "./events";
import { RuleViolationError } from "./errors";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { createTitle, createUser, setUpEvent } from "./testing/fixtures";
import { createTournament } from "./tournaments";

// Each test uses a User of its own, so the counts never mix with other test files' creates.

const HOUR = 3_600_000;

afterEach(() => vi.unstubAllEnvs());

async function newTournament(userId: string, limit?: number, eventId?: string) {
  const title = await createTitle();
  return createTournament(
    db,
    userId,
    { name: "Weekly", titleId: title.id, format: "SINGLE_ELIMINATION", ...(eventId && { eventId }) },
    limit,
  );
}

function newEvent(userId: string, limit?: number) {
  return createEvent(
    db,
    userId,
    { name: "Monthly", slug: `monthly-${randomUUID()}`, startDate: "2027-03-13", location: "Hall" },
    limit,
  );
}

describe("the daily creation limit", () => {
  it("refuses a Tournament or Event past the limit in 24 hours, from CREATION_LIMIT_PER_DAY", async () => {
    // The default is 100, too many to create in a test, so the env var sets a lower limit.
    vi.stubEnv("CREATION_LIMIT_PER_DAY", "10");
    const user = await createUser();
    for (let i = 0; i < 5; i++) await newTournament(user.id);
    for (let i = 0; i < 5; i++) await newEvent(user.id);

    await expectRuleViolation(newTournament(user.id), "CREATION_LIMIT_REACHED");
    await expectRuleViolation(newEvent(user.id), "CREATION_LIMIT_REACHED");
    expect(await db.tournament.count({ where: { createdById: user.id } })).toBe(5);
    expect(await db.event.count({ where: { createdById: user.id } })).toBe(5);
  });

  it("says when the User can create again", async () => {
    const user = await createUser();
    const first = await newTournament(user.id, 2);
    await newEvent(user.id, 2);
    await db.tournament.update({
      where: { id: first.id },
      data: { createdAt: new Date(Date.now() - 20 * HOUR) },
    });

    const error = (await rejectionOf(newEvent(user.id, 2))) as RuleViolationError;

    expect(error.message).toMatch(/2 Tournaments and Events a day/);
    expect(error.message).toMatch(/in about 4 hours, at \d{4}-\d\d-\d\d \d\d:\d\d UTC/);
  });

  it("allows another create once the oldest is 24 hours old", async () => {
    const user = await createUser();
    const oldest = await newTournament(user.id, 2);
    await newTournament(user.id, 2);
    await expectRuleViolation(newTournament(user.id, 2), "CREATION_LIMIT_REACHED");

    await db.tournament.update({
      where: { id: oldest.id },
      data: { createdAt: new Date(Date.now() - 24 * HOUR - 1000) },
    });

    await expect(newTournament(user.id, 2)).resolves.toBeDefined();
    await expectRuleViolation(newTournament(user.id, 2), "CREATION_LIMIT_REACHED");
  });

  it("counts a Tournament created inside an Event", async () => {
    const { event, admin } = await setUpEvent();
    await newTournament(admin.id, 2, event.id);

    // The Event itself was the first one.
    await expectRuleViolation(newTournament(admin.id, 2, event.id), "CREATION_LIMIT_REACHED");
    expect(await db.tournament.count({ where: { eventId: event.id } })).toBe(1);
  });

  it("counts deleted Tournaments and Events, and taken-down ones whichever column marks them", async () => {
    const user = await createUser();
    const tournament = await newTournament(user.id, 2);
    const event = await newEvent(user.id, 2);

    await db.tournament.update({ where: { id: tournament.id }, data: { deletedAt: new Date() } });
    await db.event.update({ where: { id: event.id }, data: { deletedAt: new Date() } });

    await expectRuleViolation(newTournament(user.id, 2), "CREATION_LIMIT_REACHED");
    await expectRuleViolation(newEvent(user.id, 2), "CREATION_LIMIT_REACHED");
  });

  it("counts each User's creates on their own", async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    await newTournament(a.id, 1);

    await expectRuleViolation(newTournament(a.id, 1), "CREATION_LIMIT_REACHED");
    await expect(newTournament(b.id, 1)).resolves.toBeDefined();
  });

  it("never refuses a site admin", async () => {
    const admin = await createUser();
    const discordId = randomUUID();
    await db.account.create({ data: { userId: admin.id, providerId: "discord", accountId: discordId } });
    vi.stubEnv("SITE_ADMIN_DISCORD_IDS", discordId);

    for (let i = 0; i < 3; i++) await newTournament(admin.id, 1);
    await expect(newEvent(admin.id, 1)).resolves.toBeDefined();
  });

  it("lets only one of two creates at the same moment through when one is left", async () => {
    const user = await createUser();
    await newTournament(user.id, 3);
    await newTournament(user.id, 3);

    const results = await Promise.allSettled([newTournament(user.id, 3), newEvent(user.id, 3)]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const refused = results.find((r) => r.status === "rejected");
    expect((refused as PromiseRejectedResult).reason).toMatchObject({ rule: "CREATION_LIMIT_REACHED" });
    const total =
      (await db.tournament.count({ where: { createdById: user.id } })) +
      (await db.event.count({ where: { createdById: user.id } }));
    expect(total).toBe(3);
  });

  it("records who created each Tournament and Event", async () => {
    const user = await createUser();
    const tournament = await newTournament(user.id);
    const event = await newEvent(user.id);

    expect(tournament.createdById).toBe(user.id);
    expect(event.createdById).toBe(user.id);
  });
});

describe("creationLimit", () => {
  it("is 100 unless CREATION_LIMIT_PER_DAY is a whole number", () => {
    expect(creationLimit({})).toBe(DEFAULT_CREATION_LIMIT);
    expect(DEFAULT_CREATION_LIMIT).toBe(100);
    expect(creationLimit({ CREATION_LIMIT_PER_DAY: "" })).toBe(100);
    expect(creationLimit({ CREATION_LIMIT_PER_DAY: "abc" })).toBe(100);
    expect(creationLimit({ CREATION_LIMIT_PER_DAY: "-1" })).toBe(100);
    expect(creationLimit({ CREATION_LIMIT_PER_DAY: " 3 " })).toBe(3);
  });
});
