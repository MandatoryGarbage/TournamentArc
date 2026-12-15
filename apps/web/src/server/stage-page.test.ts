import { bracketAt, roundRobinAt } from "@/lib/page-segments";
import { describe, expect, it } from "vitest";
import { NotFoundError } from "./errors";
import { findPool, narrowToStage, stagePageForVisitor } from "./stage-page";
import { rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { setUpSeeded, setUpStartedStage, type StageInput } from "./testing/fixtures";
import { publishTournament } from "./tournaments";

const poolsThenTop4: StageInput[] = [
  { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
  { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
];

const signedOut = async () => null;

async function publishedStarted() {
  const setup = await setUpStartedStage({ format: "DOUBLE_ELIMINATION", count: 8, stages: poolsThenTop4 });
  await publishTournament(db, setup.admin.id, { tournamentId: setup.tournament.id });
  return setup;
}

describe("stagePageForVisitor", () => {
  it("finds a Stage by its slug", async () => {
    const { tournament } = await publishedStarted();
    const read = await stagePageForVisitor(db, signedOut, { tournament: tournament.slug, stage: "pools" });
    expect(read.stage).toMatchObject({ name: "Pools", slug: "pools" });
    expect(read.pool).toBeNull();
    expect(read.stage.pools).toHaveLength(2);
  });

  it("finds a Pool by its number, and by its label once it has one", async () => {
    const { tournament } = await publishedStarted();
    const where = (number: number) => ({ stage: { tournamentId: tournament.id }, number });
    const byNumber = await stagePageForVisitor(db, signedOut, {
      tournament: tournament.slug,
      stage: "pools",
      pool: "2",
    });
    expect(byNumber.pool).toMatchObject({ number: 2, label: null });

    await db.pool.updateMany({ where: where(2), data: { label: "B" } });
    const byLabel = await stagePageForVisitor(db, signedOut, {
      tournament: tournament.slug,
      stage: "pools",
      pool: "B",
    });
    expect(byLabel.pool).toMatchObject({ number: 2, label: "B" });
    expect(byLabel.pool?.section).toEqual({ kind: "pool", stage: 1, pool: 2 });
    // The number still reaches a labelled Pool.
    const labelled = await stagePageForVisitor(db, signedOut, {
      tournament: tournament.slug,
      stage: "pools",
      pool: "2",
    });
    expect(labelled.pool).toMatchObject({ number: 2, label: "B" });

    // A URL-encoded label resolves too.
    await db.pool.updateMany({ where: where(1), data: { label: "Pool A" } });
    const encoded = await stagePageForVisitor(db, signedOut, {
      tournament: tournament.slug,
      stage: "pools",
      pool: "Pool%20A",
    });
    expect(encoded.pool).toMatchObject({ number: 1, label: "Pool A" });
  });

  it("gives the Pool's Qualifiers so far for the Qualifier slots", async () => {
    const { tournament } = await publishedStarted();
    const read = await stagePageForVisitor(db, signedOut, {
      tournament: tournament.slug,
      stage: "pools",
      pool: "1",
    });
    expect(read.pool).toMatchObject({ qualifierCount: { winners: 1, losers: 1 }, qualifiers: [] });
    expect(bracketAt(read.page)).not.toBeNull();
  });

  it("is not found for an unknown Tournament, Stage or Pool", async () => {
    const { tournament } = await publishedStarted();
    const unknownStage = await rejectionOf(
      stagePageForVisitor(db, signedOut, { tournament: tournament.slug, stage: "nope" }),
    );
    expect(unknownStage).toBeInstanceOf(NotFoundError);
    expect(unknownStage).toMatchObject({ entity: "Stage" });
    for (const pool of ["3", "0", "Z", "1.5", "-1", "01"]) {
      const error = await rejectionOf(
        stagePageForVisitor(db, signedOut, { tournament: tournament.slug, stage: "pools", pool }),
      );
      expect(error).toMatchObject({ entity: "Pool" });
    }
    const unknownTournament = await rejectionOf(
      stagePageForVisitor(db, signedOut, { tournament: "no-such", stage: "pools" }),
    );
    expect(unknownTournament).toMatchObject({ entity: "Tournament" });
  });

  it("is not found for an Unpublished Tournament to non-staff, but shown to its staff", async () => {
    const { tournament, admin, outsider } = await setUpSeeded({
      format: "DOUBLE_ELIMINATION",
      count: 8,
      stages: poolsThenTop4,
    });
    const input = { tournament: tournament.slug, stage: "pools", pool: "1" };
    for (const viewer of [null, outsider.id]) {
      const error = await rejectionOf(stagePageForVisitor(db, async () => viewer, input));
      expect(error).toBeInstanceOf(NotFoundError);
    }
    const read = await stagePageForVisitor(db, async () => admin.id, input);
    expect(read.pool).toMatchObject({ number: 1 });
    expect(read.page.published).toBe(false);
  });
});

describe("findPool and narrowToStage", () => {
  const stage = {
    slug: "pools",
    pools: [
      { poolId: "a", number: 1, label: "2" },
      { poolId: "b", number: 2, label: null },
    ],
  } as never;

  it("prefers a label over a number that looks the same", () => {
    expect(findPool(stage, "2")).toMatchObject({ poolId: "a" });
  });

  it("falls back to the number, and doesn't mind a malformed escape", () => {
    expect(findPool(stage, "1")).toMatchObject({ poolId: "a" });
    expect(findPool(stage, "%E0%A4%A")).toBeUndefined();
  });

  it("rejects an unknown Stage", () => {
    expect(() => narrowToStage({ stages: [stage] } as never, "other")).toThrow(NotFoundError);
  });
});
