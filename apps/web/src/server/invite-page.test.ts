import { isValidElement, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import InvitePage from "@/app/invite/[token]/page";
import { StaffSection } from "@/app/t/[tournament]/manage/setup/staff-section";
import { setupPage } from "./setup-page";
import { createEventStaffInvite } from "./event-staff-invites";
import { createStaffInvite, revokeStaffInvite } from "./staff-invites";
import { seedSession, sessionCookie, testAuth } from "./testing/auth";
import { db } from "./testing/db";
import { createUser, setUpEvent, setUpTournament } from "./testing/fixtures";

const request = vi.hoisted(() => ({ cookie: "" }));
vi.mock("next/headers", () => ({
  headers: async () => {
    const h = new Headers();
    if (request.cookie) h.set("cookie", request.cookie);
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

type Outcome = { redirect: string } | { notice: { title: string; message: string; href?: string } };

async function openInvite(token: string): Promise<Outcome> {
  try {
    const element = await InvitePage({
      params: Promise.resolve({ token }),
      searchParams: Promise.resolve({}),
    });
    expect(isValidElement(element)).toBe(true);
    const props = (element as ReactElement<{ title: string; message: string; action?: { href: string } }>)
      .props;
    return { notice: { title: props.title, message: props.message, href: props.action?.href } };
  } catch (error) {
    const digest = (error as { digest?: string }).digest ?? "";
    if (digest.startsWith("NEXT_REDIRECT;")) return { redirect: digest.split(";").slice(2, -2).join(";") };
    throw error;
  }
}

beforeEach(() => {
  request.cookie = "";
});

describe("/invite/{token}", () => {
  it("sends a signed-out visitor to sign in and back to the invite", async () => {
    const { tournament, admin } = await setUpTournament();
    const { token } = await createStaffInvite(db, admin.id, {
      tournamentId: tournament.id,
      role: "ORGANIZER",
    });

    expect(await openInvite(token)).toEqual({
      redirect: `/sign-in?returnTo=${encodeURIComponent(`/invite/${token}`)}`,
    });
    // Nothing was used up by looking.
    const newcomer = await createUser("Newcomer");
    await signIn(newcomer.id);
    expect(await openInvite(token)).toEqual({ redirect: `/t/${tournament.slug}/manage` });
  });

  it("gives a signed-in visitor the role and takes them to the staff area", async () => {
    const { tournament, admin } = await setUpTournament();
    const { token } = await createStaffInvite(db, admin.id, { tournamentId: tournament.id, role: "ADMIN" });
    const newcomer = await createUser("Newcomer");
    await signIn(newcomer.id);

    expect(await openInvite(token)).toEqual({ redirect: `/t/${tournament.slug}/manage` });
    const role = await db.tournamentRole.findUnique({
      where: { tournamentId_userId: { tournamentId: tournament.id, userId: newcomer.id } },
    });
    expect(role?.role).toBe("ADMIN");
  });

  it("says an invite was already used", async () => {
    const { tournament, admin } = await setUpTournament();
    const { token } = await createStaffInvite(db, admin.id, {
      tournamentId: tournament.id,
      role: "ORGANIZER",
    });
    await signIn((await createUser("First")).id);
    await openInvite(token);
    await signIn((await createUser("Second")).id);

    expect(await openInvite(token)).toMatchObject({
      notice: { message: expect.stringContaining("already been used") },
    });
  });

  it("says an invite has expired", async () => {
    const { tournament, admin } = await setUpTournament();
    const { token, invite } = await createStaffInvite(db, admin.id, {
      tournamentId: tournament.id,
      role: "ORGANIZER",
    });
    await db.staffInvite.update({ where: { id: invite.id }, data: { expiresAt: new Date(Date.now() - 1) } });
    await signIn((await createUser("Late")).id);

    expect(await openInvite(token)).toMatchObject({
      notice: { message: expect.stringContaining("expired") },
    });
  });

  it("says an invite was revoked", async () => {
    const { tournament, admin } = await setUpTournament();
    const { token, invite } = await createStaffInvite(db, admin.id, {
      tournamentId: tournament.id,
      role: "ORGANIZER",
    });
    await revokeStaffInvite(db, admin.id, { tournamentId: tournament.id, inviteId: invite.id });
    await signIn((await createUser("Late")).id);

    expect(await openInvite(token)).toMatchObject({
      notice: { message: expect.stringContaining("revoked") },
    });
  });

  it("says a link that matches no invite doesn't work", async () => {
    await signIn((await createUser("Lost")).id);

    expect(await openInvite("x".repeat(43))).toMatchObject({
      notice: { message: expect.stringContaining("doesn't work") },
    });
  });

  it("tells someone who's already staff, keeps their role and leaves the invite usable", async () => {
    const { tournament, admin, organizer } = await setUpTournament();
    const { token } = await createStaffInvite(db, admin.id, { tournamentId: tournament.id, role: "ADMIN" });
    await signIn(organizer.id);

    expect(await openInvite(token)).toEqual({
      notice: {
        title: "You're already staff",
        message: expect.stringContaining("already an Organizer"),
        href: `/t/${tournament.slug}/manage`,
      },
    });
    const role = await db.tournamentRole.findUnique({
      where: { tournamentId_userId: { tournamentId: tournament.id, userId: organizer.id } },
    });
    expect(role?.role).toBe("ORGANIZER");

    await signIn((await createUser("Newcomer")).id);
    expect(await openInvite(token)).toEqual({ redirect: `/t/${tournament.slug}/manage` });
  });
});

describe("/invite/{token} for an Event Staff Invite", () => {
  it("gives the Event role and takes the person to the Event dashboard", async () => {
    const { event, admin } = await setUpEvent();
    const { token } = await createEventStaffInvite(db, admin.id, {
      eventId: event.id,
      role: "EVENT_ORGANIZER",
    });

    expect(await openInvite(token)).toEqual({
      redirect: `/sign-in?returnTo=${encodeURIComponent(`/invite/${token}`)}`,
    });
    const newcomer = await createUser("Newcomer");
    await signIn(newcomer.id);

    expect(await openInvite(token)).toEqual({ redirect: `/e/${event.slug}/manage` });
    const role = await db.eventRole.findUnique({
      where: { eventId_userId: { eventId: event.id, userId: newcomer.id } },
    });
    expect(role?.role).toBe("EVENT_ORGANIZER");
  });

  it("says when it was already used, and tells someone who's already Event staff", async () => {
    const { event, admin } = await setUpEvent();
    const { token } = await createEventStaffInvite(db, admin.id, {
      eventId: event.id,
      role: "EVENT_ORGANIZER",
    });

    await signIn(admin.id);
    expect(await openInvite(token)).toMatchObject({
      notice: { title: "You're already staff", href: `/e/${event.slug}/manage` },
    });

    await signIn((await createUser("First")).id);
    await openInvite(token);
    await signIn((await createUser("Second")).id);
    expect(await openInvite(token)).toMatchObject({
      notice: { message: expect.stringContaining("already been used") },
    });
  });
});

describe("StaffSection", () => {
  it("lists the Tournament's pending invites with their expiry", async () => {
    const { tournament, admin } = await setUpTournament();
    const { invite } = await createStaffInvite(db, admin.id, {
      tournamentId: tournament.id,
      role: "ORGANIZER",
    });
    await signIn(admin.id);
    const setup = await setupPage(db, admin.id, { tournamentId: tournament.id });

    const element = (await StaffSection({ setup })) as ReactElement<{
      currentUserId: string;
      invites: { id: string; role: string; expiresAt: string }[];
    }>;

    expect(element.props.currentUserId).toBe(admin.id);
    expect(element.props.invites).toEqual([
      expect.objectContaining({
        id: invite.id,
        role: "ORGANIZER",
        expiresAt: invite.expiresAt.toISOString(),
      }),
    ]);
  });
});
