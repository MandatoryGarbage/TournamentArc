import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_AUTH_ENV, cookieHeader, signedInHeaders, testAuth } from "../testing/auth";
import { db } from "../testing/db";
import { createUser } from "../testing/fixtures";
import {
  CLOSED_BETA_ERROR,
  createAuth,
  parseDiscordIds,
  parseOrigins,
  type Auth,
  type AuthEnv,
} from "./config";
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
async function signInWithDiscord(returnTo?: string, auth: Auth = testAuth): Promise<Response> {
  const query = returnTo === undefined ? "" : `?${new URLSearchParams({ returnTo })}`;
  const start = await handleSignIn(auth, TEST_AUTH_ENV, new Request(`${BASE}/sign-in${query}`));
  expect(start.status).toBe(302);

  const authorize = new URL(start.headers.get("location")!);
  expect(`${authorize.origin}${authorize.pathname}`).toBe("https://discord.com/api/oauth2/authorize");
  expect(authorize.searchParams.get("redirect_uri")).toBe(`${BASE}/api/auth/callback/discord`);
  expect(authorize.searchParams.get("client_id")).toBe(TEST_AUTH_ENV.discord!.clientId);

  // Discord sends the browser back with a code and the state it was given.
  const callback = new URL(`${BASE}/api/auth/callback/discord`);
  callback.searchParams.set("code", "discord-code");
  callback.searchParams.set("state", authorize.searchParams.get("state")!);
  return auth.handler(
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

  it("keeps a custom avatar when they sign in again", async () => {
    await signInWithDiscord();
    const user = await db.user.findUniqueOrThrow({ where: { email: discord.profile.email } });
    const avatar = await db.image.create({ data: { kind: "AVATAR", uploadedById: user.id, variants: {} } });
    await db.user.update({ where: { id: user.id }, data: { avatarImageId: avatar.id } });

    const again = await signInWithDiscord();

    const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.avatarImageId).toBe(avatar.id);
    const signedIn = await userFromHeaders(testAuth, signedInHeadersFrom(again));
    expect(signedIn?.avatarImageId).toBe(avatar.id);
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

describe("signing in from another address in development (DEV_ALLOWED_ORIGINS)", () => {
  const LAN = "http://192.168.1.67:3000";
  const env: AuthEnv = { ...TEST_AUTH_ENV, devOrigins: [LAN] };
  const auth = createAuth(db, env);

  /** Starts signing in from `origin` and returns the redirect_uri Discord is given, plus the start response. */
  async function startFrom(origin: string, authEnv = env, authInstance = auth) {
    const start = await handleSignIn(
      authInstance,
      authEnv,
      new Request(`${origin}/sign-in?returnTo=%2Ft%2Fweekly`),
    );
    expect(start.status).toBe(302);
    const authorize = new URL(start.headers.get("location")!);
    return { start, authorize, redirectUri: authorize.searchParams.get("redirect_uri") };
  }

  it("has Discord send a phone on the LAN address back to that address, then to the page it started on", async () => {
    const { start, authorize, redirectUri } = await startFrom(LAN);
    expect(redirectUri).toBe(`${LAN}/api/auth/callback/discord`);

    const callback = new URL(redirectUri!);
    callback.searchParams.set("code", "discord-code");
    callback.searchParams.set("state", authorize.searchParams.get("state")!);
    const done = await auth.handler(
      new Request(callback, { headers: { cookie: cookieHeader(start.headers.getSetCookie()) } }),
    );

    expect(done.status).toBe(302);
    expect(new URL(done.headers.get("location")!, LAN).href).toBe(`${LAN}/t/weekly`);
    expect(await userFromHeaders(auth, signedInHeadersFrom(done))).not.toBeNull();
  });

  it("still uses BETTER_AUTH_URL from localhost", async () => {
    expect((await startFrom(BASE)).redirectUri).toBe(`${BASE}/api/auth/callback/discord`);
  });

  it("ignores an address that isn't listed", async () => {
    expect((await startFrom("http://evil.example:3000")).redirectUri).toBe(
      `${BASE}/api/auth/callback/discord`,
    );
  });

  it("ignores the LAN address when DEV_ALLOWED_ORIGINS is unset", async () => {
    expect((await startFrom(LAN, TEST_AUTH_ENV, testAuth)).redirectUri).toBe(
      `${BASE}/api/auth/callback/discord`,
    );
  });

  it("signs out from the LAN address", async () => {
    const user = await createUser();
    const headers = await signedInHeaders(user.id);
    headers.set("origin", LAN);

    const response = await handleSignOut(
      auth,
      env,
      new Request(`${LAN}/sign-out`, { method: "POST", headers, body: new FormData() }),
    );

    expect(response.status).toBe(303);
    expect(await db.session.count({ where: { userId: user.id } })).toBe(0);
  });
});

describe("parseOrigins", () => {
  it("reads a comma-separated list of origins, ignoring blanks and trailing slashes", () => {
    expect(parseOrigins(" http://192.168.1.67:3000/, ,http://my-pc.local:3000 ")).toEqual([
      "http://192.168.1.67:3000",
      "http://my-pc.local:3000",
    ]);
    expect(parseOrigins(undefined)).toEqual([]);
  });
});

describe("closed beta (BETA_ALLOWED_DISCORD_IDS)", () => {
  function betaAuth(ids: string[] | undefined) {
    return createAuth(db, { ...TEST_AUTH_ENV, betaAllowedDiscordIds: ids });
  }

  it("creates a User for a Discord id on the list", async () => {
    const auth = betaAuth(["111", discord.profile.id]);

    const done = await signInWithDiscord(undefined, auth);

    expect(locationPath(done)).toBe("/");
    expect(await db.user.count({ where: { email: discord.profile.email } })).toBe(1);
    expect(await userFromHeaders(auth, signedInHeadersFrom(done))).not.toBeNull();
  });

  it("creates no User for a Discord id that isn't on the list, and sends them to the closed-beta page", async () => {
    const auth = betaAuth(["111", "222"]);

    const done = await signInWithDiscord("/t/weekly", auth);

    expect(done.status).toBe(302);
    const location = new URL(done.headers.get("location")!, BASE);
    expect(location.pathname).toBe("/sign-in/error");
    expect(location.searchParams.get("error")).toBe(CLOSED_BETA_ERROR);
    expect(await db.user.count({ where: { email: discord.profile.email } })).toBe(0);
    expect(await db.account.count({ where: { accountId: discord.profile.id } })).toBe(0);
    expect(await userFromHeaders(auth, signedInHeadersFrom(done))).toBeNull();
  });

  it("still signs in an existing User who isn't on the list", async () => {
    await signInWithDiscord(); // signs up while sign-up is open
    const auth = betaAuth(["222"]);

    const done = await signInWithDiscord("/t/weekly", auth);

    expect(locationPath(done)).toBe("/t/weekly");
    expect(await db.user.count({ where: { email: discord.profile.email } })).toBe(1);
    expect(await userFromHeaders(auth, signedInHeadersFrom(done))).not.toBeNull();
  });

  it("lets everyone sign up when the list is unset", async () => {
    const done = await signInWithDiscord(undefined, betaAuth(undefined));

    expect(locationPath(done)).toBe("/");
    expect(await db.user.count({ where: { email: discord.profile.email } })).toBe(1);
  });
});

describe("parseDiscordIds", () => {
  it("reads a comma-separated list, ignoring blanks and spaces", () => {
    expect(parseDiscordIds(" 123 , ,456")).toEqual(["123", "456"]);
  });

  it("is undefined, meaning sign-up is open, when unset or blank", () => {
    expect(parseDiscordIds(undefined)).toBeUndefined();
    expect(parseDiscordIds("")).toBeUndefined();
    expect(parseDiscordIds(" , ")).toBeUndefined();
  });
});
