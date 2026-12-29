import { isValidElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ManagePage from "@/app/t/[tournament]/manage/page";
import ManageQueuePage from "@/app/t/[tournament]/manage/queue/page";
import { MANAGE_PATH_HEADER } from "@/lib/manage/sections";
import { findStaffArea, requireStaffArea } from "./staff-area";
import { seedSession, sessionCookie, testAuth } from "./testing/auth";
import { db } from "./testing/db";
import { createUser, setTournamentStatus, setUpTournament } from "./testing/fixtures";

// requireStaffArea and the `/manage` pages read the request's headers, the app's auth instance and
// database. Here those are a Cookie and path header the test controls, and the test database.
const request = vi.hoisted(() => ({ cookie: "", path: "" as string | null }));
vi.mock("next/headers", () => ({
  headers: async () => {
    const h = new Headers();
    if (request.cookie) h.set("cookie", request.cookie);
    if (request.path) h.set("x-tournamentarc-manage-path", request.path);
    return h;
  },
}));
vi.mock("./auth/instance", async () => ({ getAuth: () => testAuth }));
vi.mock("./db", async () => {
  const { db } = await import("./testing/db");
  return { getDb: () => db };
});

async function signIn(userId: string | null) {
  request.cookie = userId ? await sessionCookie(await seedSession(userId)) : "";
}

/** How `fn` ended: a redirect's URL, "404", or `{ rendered: true }` when it rendered a page. */
async function outcome(fn: () => Promise<unknown>): Promise<string | { rendered: boolean }> {
  try {
    return { rendered: isValidElement(await fn()) };
  } catch (error) {
    const digest = (error as { digest?: string }).digest ?? "";
    if (digest.startsWith("NEXT_REDIRECT;")) return digest.split(";").slice(2, -2).join(";");
    if (digest === "NEXT_HTTP_ERROR_FALLBACK;404") return "404";
    throw error;
  }
}

function manage(slug: string, search: Record<string, string> = {}) {
  return () =>
    ManagePage({ params: Promise.resolve({ tournament: slug }), searchParams: Promise.resolve(search) });
}

beforeEach(() => {
  request.cookie = "";
  request.path = null;
});

describe("findStaffArea", () => {
  it("gives the Tournament with the viewer's Staff role", async () => {
    const { tournament, admin, organizer } = await setUpTournament();

    expect(await findStaffArea(db, admin.id, tournament.slug)).toEqual({
      tournamentId: tournament.id,
      name: tournament.name,
      slug: tournament.slug,
      eventSlug: null,
      eventName: null,
      eventStaff: false,
      status: "DRAFT",
      resetCount: 0,
      published: false,
      role: "ADMIN",
      eventTournaments: [],
    });
    expect((await findStaffArea(db, organizer.id, tournament.slug))?.role).toBe("ORGANIZER");
  });

  it("is null for a User who isn't staff, and for a slug nobody has", async () => {
    const { tournament, outsider } = await setUpTournament();

    expect(await findStaffArea(db, outsider.id, tournament.slug)).toBeNull();
    expect(await findStaffArea(db, outsider.id, "no-such-tournament")).toBeNull();
  });
});

describe("requireStaffArea", () => {
  it("sends a signed-out visitor to sign-in and back to the page they visited", async () => {
    const { tournament } = await setUpTournament();
    request.path = `/t/${tournament.slug}/manage/participants?x=1`;

    expect(await outcome(() => requireStaffArea(tournament.slug, undefined))).toBe(
      `/sign-in?returnTo=${encodeURIComponent(request.path)}`,
    );
  });

  it("returns to /manage when the proxy didn't say which page", async () => {
    const { tournament } = await setUpTournament();

    expect(await outcome(() => requireStaffArea(tournament.slug, undefined))).toBe(
      `/sign-in?returnTo=${encodeURIComponent(`/t/${tournament.slug}/manage`)}`,
    );
  });

  it("is a 404 for a signed-in User who isn't staff, even of a Published Tournament", async () => {
    const { tournament, outsider } = await setUpTournament();
    await db.tournament.update({ where: { id: tournament.id }, data: { published: true } });
    await signIn(outsider.id);

    expect(await outcome(() => requireStaffArea(tournament.slug, undefined))).toBe("404");
    expect(await outcome(() => requireStaffArea("no-such-tournament", undefined))).toBe("404");
  });

  it("gives staff the Tournament, their role and themselves", async () => {
    const { tournament, organizer } = await setUpTournament();
    await signIn(organizer.id);

    const area = await requireStaffArea(tournament.slug, undefined);

    expect(area).toMatchObject({
      tournamentId: tournament.id,
      role: "ORGANIZER",
      user: { id: organizer.id },
    });
  });
});

describe("the /manage pages", () => {
  it("open on Setup for an Admin in Draft", async () => {
    const { tournament, admin } = await setUpTournament();
    await signIn(admin.id);

    expect(await outcome(manage(tournament.slug))).toEqual({ rendered: true });
  });

  it("open on Queue once Started, and Setup is still reachable with ?setup", async () => {
    const { tournament, admin } = await setUpTournament();
    await setTournamentStatus(tournament.id, "STARTED");
    await signIn(admin.id);

    expect(await outcome(manage(tournament.slug))).toBe(`/t/${tournament.slug}/manage/queue`);
    expect(await outcome(manage(tournament.slug, { setup: "" }))).toEqual({ rendered: true });
  });

  it("send an Organizer to Queue, even in Draft or asking for Setup", async () => {
    const { tournament, organizer } = await setUpTournament();
    await signIn(organizer.id);

    expect(await outcome(manage(tournament.slug))).toBe(`/t/${tournament.slug}/manage/queue`);
    expect(await outcome(manage(tournament.slug, { setup: "" }))).toBe(`/t/${tournament.slug}/manage/queue`);
  });

  it("guard each section: sign-in when signed out, 404 for non-staff", async () => {
    const { tournament } = await setUpTournament();
    const queue = () =>
      ManageQueuePage({ params: Promise.resolve({ tournament: tournament.slug }) } as never);
    request.path = `/t/${tournament.slug}/manage/queue`;

    expect(await outcome(queue)).toBe(`/sign-in?returnTo=${encodeURIComponent(request.path)}`);

    await signIn((await createUser()).id);
    expect(await outcome(queue)).toBe("404");
  });
});

it("the path header name matches the proxy's", () => {
  expect(MANAGE_PATH_HEADER).toBe("x-tournamentarc-manage-path");
});
