import { createPrismaClient } from "@tournamentarc/db";
import { afterAll } from "vitest";
import { testDatabaseUrl } from "./database-url";

/** The test database. One client per test file, closed when the file finishes. */
export const db = createPrismaClient(testDatabaseUrl());

afterAll(async () => {
  await db.$disconnect();
});
