import type { PrismaClient } from "@tournamentarc/db";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";

// Better Auth with Discord as the only way to sign in (ui-core spec §3, ADR-0001), stored in the
// User, Session, Account and Verification tables (packages/db/prisma/schema.prisma).
//
// A User is created the first time someone signs in with Discord, and found again through their
// Account (Discord user id) after that.

export interface AuthEnv {
  /** Where the app is served, such as http://localhost:3000. The Discord redirect URL hangs off it. */
  baseURL: string;
  /** Signs session cookies. Better Auth refuses a missing one in production. */
  secret: string | undefined;
  /** Left out when the Discord application isn't set up: everything works except signing in. */
  discord: { clientId: string; clientSecret: string } | undefined;
}

/** The auth settings from the environment variables documented in .env.example. */
export function authEnvFromProcess(env: NodeJS.ProcessEnv = process.env): AuthEnv {
  const clientId = env.DISCORD_CLIENT_ID;
  const clientSecret = env.DISCORD_CLIENT_SECRET;
  return {
    baseURL: env.BETTER_AUTH_URL || "http://localhost:3000",
    secret: env.BETTER_AUTH_SECRET || undefined,
    discord: clientId && clientSecret ? { clientId, clientSecret } : undefined,
  };
}

export function createAuth(db: PrismaClient, env: AuthEnv) {
  return betterAuth({
    baseURL: env.baseURL,
    secret: env.secret,
    database: prismaAdapter(db, { provider: "postgresql" }),
    advanced: {
      // Rows get cuid ids from the database, like every other table.
      database: { generateId: false },
      // Reject cookie-carrying POSTs from other sites. Better Auth's default turns this off when
      // NODE_ENV is "test", so saying it here keeps the tests honest.
      disableOriginCheck: false,
    },
    emailAndPassword: { enabled: false },
    socialProviders: env.discord ? { discord: env.discord } : {},
    telemetry: { enabled: false },
    // Lets Server Actions and route handlers refresh the session cookie. Must be the last plugin.
    plugins: [nextCookies()],
  });
}

export type Auth = ReturnType<typeof createAuth>;
