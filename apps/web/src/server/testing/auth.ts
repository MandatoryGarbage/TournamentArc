import { randomBytes } from "node:crypto";
import { createAuth, type AuthEnv } from "../auth/config";
import { db } from "./db";

// Signing in for integration tests, with no Discord application: a Better Auth instance on the test
// database with made-up credentials, and a way to be a signed-in User without going through Discord.

export const TEST_AUTH_ENV: AuthEnv = {
  baseURL: "http://localhost:3000",
  secret: "test-only-secret-that-is-long-enough-0123456789",
  discord: { clientId: "test-discord-client-id", clientSecret: "test-discord-client-secret" },
};

export const testAuth = createAuth(db, TEST_AUTH_ENV);

/** Writes a Session row for the User and returns its token. Expires in a day unless told otherwise. */
export async function seedSession(userId: string, expiresAt = new Date(Date.now() + 86_400_000)) {
  const token = randomBytes(24).toString("base64url");
  await db.session.create({ data: { userId, token, expiresAt } });
  return token;
}

/** The Cookie header a browser holding this session token would send, signed like Better Auth signs it. */
export async function sessionCookie(token: string, secret = TEST_AUTH_ENV.secret!): Promise<string> {
  const { authCookies } = await testAuth.$context;
  return `${authCookies.sessionToken.name}=${encodeURIComponent(`${token}.${await sign(token, secret)}`)}`;
}

/** Request headers for the User, signed in through a seeded Session. */
export async function signedInHeaders(userId: string): Promise<Headers> {
  return new Headers({ cookie: await sessionCookie(await seedSession(userId)) });
}

/** The Cookie header that sends back every cookie in these Set-Cookie headers. */
export function cookieHeader(setCookies: string[]): string {
  return setCookies.map((c) => c.split(";")[0]).join("; ");
}

/** HMAC-SHA256, base64: how better-call signs cookie values. */
async function sign(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return Buffer.from(signature).toString("base64");
}
