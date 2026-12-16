import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client";

export * from "./generated/prisma/client";
export { SEEDED_TITLES, seedTitles } from "./titles";
export { inSequence } from "./in-sequence";
export { DEFAULT_TIE_BREAKERS } from "./tie-breakers";

export function createPrismaClient(connectionString: string): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
    // Operations lock their Tournament row, so a transaction can spend a while waiting for the one
    // ahead of it on a busy Tournament. Prisma's default of 5 seconds is too short for that.
    transactionOptions: { timeout: 30_000 },
  });
}
