import { describe, expect, it, vi } from "vitest";
import { SignedOutError } from "../errors";
import { TEST_AUTH_ENV, seedSession, sessionCookie, signedInHeaders, testAuth } from "../testing/auth";
import { db } from "../testing/db";
import { createUser } from "../testing/fixtures";
import { createAuth } from "./config";
import { getCurrentUser, requireUser, userFromHeaders } from "./session";

// getCurrentUser and requireUser read the request's headers and the app's auth instance. Here they
// read a Cookie header the test controls and the auth instance on the test database.
const request = vi.hoisted(() => ({ cookie: "" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(request.cookie ? { cookie: request.cookie } : {}),
}));
vi.mock("./instance", async () => ({ getAuth: () => testAuth }));

describe("userFromHeaders", () => {
  it("returns the signed-in User", async () => {
    const user = await createUser("Alice");

    const signedIn = await userFromHeaders(testAuth, await signedInHeaders(user.id));

    expect(signedIn).toEqual({
      id: user.id,
      name: "Alice",
      email: user.email,
      image: null,
      avatarImageId: null,
    });
  });

  it("returns null when signed out", async () => {
    expect(await userFromHeaders(testAuth, new Headers())).toBeNull();
  });

  it("returns null for a session that has expired", async () => {
    const user = await createUser();
    const token = await seedSession(user.id, new Date(Date.now() - 1000));

    expect(await userFromHeaders(testAuth, new Headers({ cookie: await sessionCookie(token) }))).toBeNull();
  });

  it("returns null for a session token that doesn't exist", async () => {
    const cookie = await sessionCookie("no-such-token");

    expect(await userFromHeaders(testAuth, new Headers({ cookie }))).toBeNull();
  });

  it("returns null for a cookie not signed with the app's secret", async () => {
    const user = await createUser();
    const token = await seedSession(user.id);
    const forged = await sessionCookie(token, "some-other-secret-that-is-long-enough-012345");

    expect(await userFromHeaders(testAuth, new Headers({ cookie: forged }))).toBeNull();
  });

  it("returns the Discord avatar as the image", async () => {
    const user = await createUser();
    await db.user.update({ where: { id: user.id }, data: { image: "https://cdn.discordapp.com/a.png" } });

    const signedIn = await userFromHeaders(testAuth, await signedInHeaders(user.id));

    expect(signedIn?.image).toBe("https://cdn.discordapp.com/a.png");
  });
});

describe("getCurrentUser and requireUser", () => {
  it("return the User signed in on this request", async () => {
    const user = await createUser("Bob");
    request.cookie = await sessionCookie(await seedSession(user.id));

    expect((await getCurrentUser())?.id).toBe(user.id);
    expect((await requireUser()).id).toBe(user.id);
  });

  it("getCurrentUser returns null and requireUser throws SignedOutError when signed out", async () => {
    request.cookie = "";

    expect(await getCurrentUser()).toBeNull();
    await expect(requireUser()).rejects.toBeInstanceOf(SignedOutError);
  });
});

describe("createAuth", () => {
  it("works without Discord credentials or a secret, so the app builds and public pages render", async () => {
    const auth = createAuth(db, { ...TEST_AUTH_ENV, secret: undefined, discord: undefined });

    expect(await userFromHeaders(auth, new Headers())).toBeNull();
  });
});
