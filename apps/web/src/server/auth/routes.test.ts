import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_AUTH_ENV, cookieHeader, signedInHeaders, testAuth } from "../testing/auth";
import { db } from "../testing/db";
import { createUser } from "../testing/fixtures";
import { createAuth } from "./config";
import { handleSignIn, handleSignOut } from "./routes";
import { userFromHeaders } from "./session";

// The whole sign-in round trip, with Discord's token and profile endpoints faked: /sign-in sends the
// browser to Discord, Discord sends it back to Better Auth's callback with a code, and the callback
// signs the User in and redirects to the return path.

const BASE = TEST_AUTH_ENV.baseURL;

interface DiscordProfile {
  id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
  discriminator: string;
  email: string;
  verified: boolean;
}

function discordProfile(overrides: Partial<DiscordProfile> = {}): DiscordProfile {
  return {
    id: String(100_000_000_000_000_000n + BigInt(Math.floor(Math.random() * 1e15))),
    username: "alice",
    global_name: "Alice",
    avatar: "abc123",
    discriminator: "0",
    email: `${randomUUID()}@example.test`,
    verified: true,
    ...overrides,
  };
}

let discord: { profile: DiscordProfile };

beforeEach(() => {
  discord = { profile: discordProfile() };
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    // betterFetch percent-encodes the "@" in /users/@me.
    const url = decodeURIComponent(input instanceof Request ? input.url : String(input));
    if (url === "https://discord.com/api/oauth2/token") {
      return Response.json({
        access_token: "discord-access-token",
        token_type: "Bearer",
        expires_in: 604800,
        refresh_token: "discord-refresh-token",
        scope: "identify email",
      });
    }
    if (url === "https://discord.com/api/users/@me") return Response.json(discord.profile);
    return realFetch(input, init);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Signs in through /sign-in and the Discord callback, as a browser would. Returns the final response. */
async function signInWithDiscord(returnTo?: string): Promise<Response> {
  const query = returnTo === undefined ? "" : `?${new URLSearchParams({ returnTo })}`;
  const start = await handleSignIn(testAuth, TEST_AUTH_ENV, new Request(`${BASE}/sign-in${query}`));
  expect(start.status).toBe(302);

  const authorize = new URL(start.headers.get("location")!);
  expect(`${authorize.origin}${authorize.pathname}`).toBe("https://discord.com/api/oauth2/authorize");
  expect(authorize.searchParams.get("redirect_uri")).toBe(`${BASE}/api/auth/callback/discord`);
  expect(authorize.searchParams.get("client_id")).toBe(TEST_AUTH_ENV.discord!.clientId);

  // Discord sends the browser back with a code and the state it was given.
  const callback = new URL(`${BASE}/api/auth/callback/discord`);
  callback.searchParams.set("code", "discord-code");
  callback.searchParams.set("state", authorize.searchParams.get("state")!);
  return testAuth.handler(
    new Request(callback, { headers: { cookie: cookieHeader(start.headers.getSetCookie()) } }),
  );
}

function signedInHeadersFrom(response: Response): Headers {
  return new Headers({ cookie: cookieHeader(response.headers.getSetCookie()) });
}

function locationPath(response: Response): string {
  const url = new URL(response.headers.get("location")!, BASE);
  expect(url.origin).toBe(BASE);
  return `${url.pathname}${url.search}`;
}

describe("signing in with Discord", () => {
  it("creates a User the first time, from the Discord profile, and signs them in", async () => {
    const done = await signInWithDiscord();

    expect(done.status).toBe(302);
    const users = await db.user.findMany({
      where: { email: discord.profile.email },
      include: { accounts: true },
    });
    expect(users).toHaveLength(1);
    const user = users[0]!;
    expect(user).toMatchObject({
      name: "Alice",
      emailVerified: true,
      image: `https://cdn.discordapp.com/avatars/${discord.profile.id}/abc123.png`,
    });
    expect(user.accounts).toMatchObject([{ providerId: "discord", accountId: discord.profile.id }]);

    const signedIn = await userFromHeaders(testAuth, signedInHeadersFrom(done));
    expect(signedIn?.id).toBe(user.id);
  });

  it("reuses the same User when they sign in again", async () => {
    const first = await signInWithDiscord();
    const second = await signInWithDiscord();

    const users = await db.user.findMany({ where: { email: discord.profile.email } });
    expect(users).toHaveLength(1);
    expect(await db.account.count({ where: { providerId: "discord", accountId: discord.profile.id } })).toBe(
      1,
    );
    expect((await userFromHeaders(testAuth, signedInHeadersFrom(first)))?.id).toBe(users[0]!.id);
    expect((await userFromHeaders(testAuth, signedInHeadersFrom(second)))?.id).toBe(users[0]!.id);
  });

  it("uses the username when there's no display name", async () => {
    discord.profile = discordProfile({ global_name: null, username: "bob_42", avatar: null });

    await signInWithDiscord();

    const user = await db.user.findUniqueOrThrow({ where: { email: discord.profile.email } });
    expect(user.name).toBe("bob_42");
  });

  it("returns to the given path on this site", async () => {
    const done = await signInWithDiscord("/t/weekly/manage/queue?pool=2");

    expect(locationPath(done)).toBe("/t/weekly/manage/queue?pool=2");
  });

  it("returns to the home page when there's no return path", async () => {
    expect(locationPath(await signInWithDiscord())).toBe("/");
  });

  it.each(["https://evil.example/phish", "//evil.example", "/\\evil.example", "javascript:alert(1)"])(
    "never leaves the site, even when asked to return to %s",
    async (returnTo) => {
      expect(locationPath(await signInWithDiscord(returnTo))).toBe("/");
    },
  );

  it("says sign-in isn't set up when the Discord credentials are missing", async () => {
    const env = { ...TEST_AUTH_ENV, discord: undefined };
    const response = await handleSignIn(createAuth(db, env), env, new Request(`${BASE}/sign-in`));

    expect(response.status).toBe(503);
    expect(await response.text()).toMatch(/isn't set up/);
  });
});

describe("signing out", () => {
  function signOutRequest(headers: Headers, options: { origin?: string; returnTo?: string } = {}) {
    headers.set("origin", options.origin ?? BASE);
    const body = new FormData();
    if (options.returnTo !== undefined) body.set("returnTo", options.returnTo);
    return new Request(`${BASE}/sign-out`, { method: "POST", headers, body });
  }

  it("ends the session and returns to the given path", async () => {
    const user = await createUser();
    const headers = await signedInHeaders(user.id);

    const response = await handleSignOut(
      testAuth,
      TEST_AUTH_ENV,
      signOutRequest(headers, { returnTo: "/t/weekly" }),
    );

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/t/weekly");
    expect(await db.session.count({ where: { userId: user.id } })).toBe(0);
    expect(await userFromHeaders(testAuth, headers)).toBeNull();
  });

  it("returns home rather than to another site", async () => {
    const user = await createUser();
    const request = signOutRequest(await signedInHeaders(user.id), { returnTo: "https://evil.example" });

    const response = await handleSignOut(testAuth, TEST_AUTH_ENV, request);

    expect(response.headers.get("location")).toBe("/");
  });

  it("refuses a request from another site", async () => {
    const user = await createUser();
    const headers = await signedInHeaders(user.id);

    const response = await handleSignOut(
      testAuth,
      TEST_AUTH_ENV,
      signOutRequest(headers, { origin: "https://evil.example" }),
    );

    expect(response.status).toBe(403);
    expect(await db.session.count({ where: { userId: user.id } })).toBe(1);
  });

  it("just redirects when already signed out", async () => {
    const response = await handleSignOut(testAuth, TEST_AUTH_ENV, signOutRequest(new Headers()));

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/");
  });
});
