import { createPrismaClient, type PrismaClient } from "@tournamentarc/db";

// One Prisma client for the running app, kept on globalThis so `next dev` reloads don't open a new
// pool each time. Created on first use, so building the app doesn't need DATABASE_URL.
// Operations still take the client as a parameter; pages and actions pass them `getDb()`.

const globalForDb = globalThis as typeof globalThis & { tournamentArcDb?: PrismaClient };

export function getDb(): PrismaClient {
  if (!globalForDb.tournamentArcDb) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set. See .env.example.");
    globalForDb.tournamentArcDb = createPrismaClient(url);
  }
  return globalForDb.tournamentArcDb;
}
