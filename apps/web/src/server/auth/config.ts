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
  /**
   * Other addresses the app is reached at in development, such as http://192.168.1.67:3000 for a
   * phone on the same network. Signing in from one of them comes back to it instead of to `baseURL`,
   * as long as Discord has its redirect URL too.
   */
  devOrigins?: string[];
}

/** The auth settings from the environment variables documented in .env.example. */
export function authEnvFromProcess(env: NodeJS.ProcessEnv = process.env): AuthEnv {
  const clientId = env.DISCORD_CLIENT_ID;
  const clientSecret = env.DISCORD_CLIENT_SECRET;
  return {
    baseURL: env.BETTER_AUTH_URL || "http://localhost:3000",
    secret: env.BETTER_AUTH_SECRET || undefined,
    discord: clientId && clientSecret ? { clientId, clientSecret } : undefined,
    devOrigins: parseOrigins(env.DEV_ALLOWED_ORIGINS),
  };
}

/** `DEV_ALLOWED_ORIGINS`, a comma-separated list of origins, as origins. Ignores blanks. */
export function parseOrigins(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map((origin) => new URL(origin).origin);
}

/**
 * The origin to sign in and out on for this request: the one the browser used when it's
 * `baseURL` or one of the `devOrigins`, otherwise `baseURL`. Never one the config doesn't list,
 * since it decides where Discord sends the browser back to.
 */
export function requestOrigin(env: AuthEnv, request: Request): string {
  const base = new URL(env.baseURL).origin;
  if (!env.devOrigins?.length) return base;
  const url = new URL(request.url);
  const origin = `${url.protocol}//${request.headers.get("host") ?? url.host}`;
  return env.devOrigins.includes(origin) ? origin : base;
}

export function createAuth(db: PrismaClient, env: AuthEnv) {
  const devOrigins = env.devOrigins ?? [];
  return betterAuth({
    // With dev origins, Better Auth works out the base URL from each request's Host, among the
    // allowed ones, so the Discord callback returns to the address the browser is on.
    baseURL: devOrigins.length
      ? {
          allowedHosts: [env.baseURL, ...devOrigins].map((origin) => new URL(origin).host),
          fallback: env.baseURL,
        }
      : env.baseURL,
    trustedOrigins: devOrigins,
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
