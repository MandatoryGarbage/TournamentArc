import { isValidElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import EventPageRoute, { generateMetadata } from "@/app/e/[event]/page";
import EventManageLayout from "@/app/e/[event]/manage/layout";
import EventManagePage from "@/app/e/[event]/manage/page";
import { MANAGE_PATH_HEADER } from "@/lib/manage/sections";
import { publishEvent } from "./events";
import { findEventAdminArea, requireEventAdminArea } from "./event-staff-area";
import { seedSession, sessionCookie, testAuth } from "./testing/auth";
import { db } from "./testing/db";
import { createUser, setUpEvent, setUpTournament } from "./testing/fixtures";

// The Event page and dashboard routes (docs/specs/events.md §4): who gets the page, the sign-in
// redirect, and the 404s. They read the request's headers, the app's auth instance and database; here
// those are a Cookie and path header the test controls, and the test database.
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

const eventPageOf = (slug: string) => () =>
  EventPageRoute({ params: Promise.resolve({ event: slug }) } as never);
const managePageOf = (slug: string) => () =>
  EventManagePage({ params: Promise.resolve({ event: slug }) } as never);
const manageLayoutOf = (slug: string) => () =>
  EventManageLayout({ params: Promise.resolve({ event: slug }), children: null } as never);

beforeEach(() => {
  request.cookie = "";
  request.path = null;
});

describe("/e/{event}", () => {
  it("is a 404 for an Unpublished Event when signed out, or signed in without a role", async () => {
    const { event, outsider } = await setUpEvent();

    expect(await outcome(eventPageOf(event.slug))).toBe("404");
    await signIn(outsider.id);
    expect(await outcome(eventPageOf(event.slug))).toBe("404");
  });

  it("is a 404 for an Event that doesn't exist", async () => {
    expect(await outcome(eventPageOf("no-such-event"))).toBe("404");
  });

  it("shows an Unpublished Event to its Event Admin", async () => {
    const { event, admin } = await setUpEvent();
    await signIn(admin.id);

    expect(await outcome(eventPageOf(event.slug))).toEqual({ rendered: true });
  });

  it("shows a Published Event to a signed-out visitor, and 404s it again once unpublished", async () => {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });

    expect(await outcome(eventPageOf(event.slug))).toEqual({ rendered: true });

    await db.event.update({ where: { id: event.id }, data: { published: false } });
    expect(await outcome(eventPageOf(event.slug))).toBe("404");
  });

  it("gives link previews only for a Published Event", async () => {
    const { event, admin } = await setUpEvent();
    const metadata = () => generateMetadata({ params: Promise.resolve({ event: event.slug }) } as never);

    expect(await metadata()).toEqual({});
    await publishEvent(db, admin.id, { eventId: event.id });
    expect(await metadata()).toMatchObject({
      title: "Test Event",
      description: "Mar 13 – 14, 2027 · Test Hall",
      openGraph: { title: "Test Event" },
    });
  });
});

describe("findEventAdminArea", () => {
  it("gives the Event with the viewer's role, for an Event Admin only", async () => {
    const { event, admin, outsider } = await setUpEvent();
    await db.eventRole.create({ data: { eventId: event.id, userId: outsider.id, role: "EVENT_ORGANIZER" } });

    expect(await findEventAdminArea(db, admin.id, event.slug)).toEqual({
      eventId: event.id,
      name: event.name,
      slug: event.slug,
      published: false,
      role: "EVENT_ADMIN",
    });
    expect(await findEventAdminArea(db, outsider.id, event.slug)).toBeNull();
    expect(await findEventAdminArea(db, admin.id, "no-such-event")).toBeNull();
  });
});

describe("requireEventAdminArea", () => {
  it("sends a signed-out visitor to sign-in and back to the page they visited", async () => {
    const { event } = await setUpEvent();
    request.path = `/e/${event.slug}/manage?x=1`;

    expect(await outcome(() => requireEventAdminArea(event.slug))).toBe(
      `/sign-in?returnTo=${encodeURIComponent(request.path)}`,
    );
  });

  it("returns to /manage when the proxy didn't say which page", async () => {
    const { event } = await setUpEvent();

    expect(await outcome(() => requireEventAdminArea(event.slug))).toBe(
      `/sign-in?returnTo=${encodeURIComponent(`/e/${event.slug}/manage`)}`,
    );
  });

  it("gives an Event Admin the Event, their role and themselves", async () => {
    const { event, admin } = await setUpEvent();
    await signIn(admin.id);

    expect(await requireEventAdminArea(event.slug)).toMatchObject({
      eventId: event.id,
      role: "EVENT_ADMIN",
      user: { id: admin.id },
    });
  });
});

describe("/e/{event}/manage", () => {
  it("opens for an Event Admin", async () => {
    const { event, admin } = await setUpEvent();
    await signIn(admin.id);

    expect(await outcome(manageLayoutOf(event.slug))).toEqual({ rendered: true });
    expect(await outcome(managePageOf(event.slug))).toEqual({ rendered: true });
  });

  it("sends a signed-out visitor to sign-in", async () => {
    const { event } = await setUpEvent();
    request.path = `/e/${event.slug}/manage`;
    const signInUrl = `/sign-in?returnTo=${encodeURIComponent(request.path)}`;

    expect(await outcome(manageLayoutOf(event.slug))).toBe(signInUrl);
    expect(await outcome(managePageOf(event.slug))).toBe(signInUrl);
  });

  it("is a 404 for everyone else, even once the Event is Published", async () => {
    const { event, admin, outsider } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });
    const organizer = await createUser("Event Organizer");
    await db.eventRole.create({ data: { eventId: event.id, userId: organizer.id, role: "EVENT_ORGANIZER" } });
    const { admin: tournamentAdmin, tournament } = await setUpTournament();
    await db.tournament.update({ where: { id: tournament.id }, data: { eventId: event.id } });

    for (const user of [outsider, organizer, tournamentAdmin]) {
      await signIn(user.id);
      expect(await outcome(manageLayoutOf(event.slug))).toBe("404");
      expect(await outcome(managePageOf(event.slug))).toBe("404");
    }
  });

  it("is a 404 for an Event that doesn't exist", async () => {
    const { admin } = await setUpEvent();
    await signIn(admin.id);

    expect(await outcome(manageLayoutOf("no-such-event"))).toBe("404");
    expect(await outcome(managePageOf("no-such-event"))).toBe("404");
  });

  it("is a 404 once the Event is deleted, even for its Event Admin", async () => {
    const { event, admin } = await setUpEvent();
    await db.event.update({ where: { id: event.id }, data: { deletedAt: new Date() } });
    await signIn(admin.id);

    expect(await outcome(managePageOf(event.slug))).toBe("404");
  });
});

it("uses the same path header name as the proxy", () => {
  expect(MANAGE_PATH_HEADER).toBe("x-tournamentarc-manage-path");
});
