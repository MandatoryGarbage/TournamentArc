import type { ImageKind, TournamentStatus } from "@tournamentarc/db";
import { largestImageSize, takeDownTarget, type TakeDownTarget } from "@tournamentarc/shared";
import { parseInput, type Db } from "./operation";
import { requireSiteAdmin } from "./take-down";
import { siteAdminDiscordIds } from "./titles";

// The read behind the Take down page (`/admin/take-down`, ADR-0005, ADR-0006): a site admin pastes a
// link or a slug and sees what it points to, whatever its Published state, before anything is taken down.

export interface TakeDownPerson {
  id: string;
  name: string;
}

export type TakeDownMatch =
  | {
      type: "tournament";
      id: string;
      name: string;
      title: string;
      published: boolean;
      status: TournamentStatus;
      event: { name: string; slug: string } | null;
      admins: TakeDownPerson[];
      /** Where it is, as a path. */
      path: string;
    }
  | {
      type: "event";
      id: string;
      name: string;
      published: boolean;
      /** Its Tournaments that are still there, which go with it. */
      tournamentCount: number;
      admins: TakeDownPerson[];
      path: string;
    }
  | {
      type: "image";
      id: string;
      kind: ImageKind;
      /** Its largest size, as a path. */
      src: string;
      uploadedBy: string | null;
      uploadedAt: string;
      /** The User whose avatar it is, or the Events whose banner or logo it is. */
      usedBy: { as: "avatar" | "banner" | "logo"; name: string; path: string | null }[];
    };

export interface TakeDownLookup {
  /** Everything the pasted text points to that's still there. More than one only for a bare slug. */
  matches: TakeDownMatch[];
  /** Whether it pointed to something that's already deleted, taken down or removed. */
  gone: boolean;
}

function uniquePeople(people: TakeDownPerson[]): TakeDownPerson[] {
  return [...new Map(people.map((person) => [person.id, person])).values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
}

async function findTournaments(db: Db, slug: string, eventSlug: string | null): Promise<TakeDownLookup> {
  const rows = await db.tournament.findMany({
    where: { slug, event: eventSlug === null ? null : { slug: eventSlug } },
    select: {
      id: true,
      name: true,
      slug: true,
      published: true,
      status: true,
      deletedAt: true,
      title: { select: { name: true } },
      event: {
        select: {
          name: true,
          slug: true,
          deletedAt: true,
          roles: { where: { role: "EVENT_ADMIN" }, select: { user: { select: { id: true, name: true } } } },
        },
      },
      roles: { where: { role: "ADMIN" }, select: { user: { select: { id: true, name: true } } } },
    },
  });
  const matches: TakeDownMatch[] = [];
  let gone = false;
  for (const row of rows) {
    if (row.deletedAt !== null || row.event?.deletedAt) {
      gone = true;
      continue;
    }
    matches.push({
      type: "tournament",
      id: row.id,
      name: row.name,
      title: row.title.name,
      published: row.published,
      status: row.status,
      event: row.event ? { name: row.event.name, slug: row.event.slug } : null,
      // An Event Admin is an Admin of every Tournament in the Event.
      admins: uniquePeople([
        ...row.roles.map((role) => role.user),
        ...(row.event?.roles ?? []).map((role) => role.user),
      ]),
      path: row.event ? `/e/${row.event.slug}/${row.slug}` : `/t/${row.slug}`,
    });
  }
  return { matches, gone };
}

async function findEvent(db: Db, slug: string): Promise<TakeDownLookup> {
  const row = await db.event.findUnique({
    where: { slug },
    select: {
      id: true,
      name: true,
      slug: true,
      published: true,
      deletedAt: true,
      roles: { where: { role: "EVENT_ADMIN" }, select: { user: { select: { id: true, name: true } } } },
      _count: { select: { tournaments: { where: { deletedAt: null } } } },
    },
  });
  if (!row) return { matches: [], gone: false };
  if (row.deletedAt !== null) return { matches: [], gone: true };
  return {
    matches: [
      {
        type: "event",
        id: row.id,
        name: row.name,
        published: row.published,
        tournamentCount: row._count.tournaments,
        admins: uniquePeople(row.roles.map((role) => role.user)),
        path: `/e/${row.slug}`,
      },
    ],
    gone: false,
  };
}

async function findImage(db: Db, imageId: string): Promise<TakeDownLookup> {
  const row = await db.image.findUnique({
    where: { id: imageId },
    select: {
      id: true,
      kind: true,
      createdAt: true,
      removedAt: true,
      uploadedBy: { select: { name: true } },
      avatarOf: { select: { name: true } },
      bannerOf: { where: { deletedAt: null }, select: { name: true, slug: true } },
      logoOf: { where: { deletedAt: null }, select: { name: true, slug: true } },
    },
  });
  if (!row) return { matches: [], gone: false };
  if (row.removedAt !== null) return { matches: [], gone: true };
  return {
    matches: [
      {
        type: "image",
        id: row.id,
        kind: row.kind,
        src: `/img/${encodeURIComponent(row.id)}/${largestImageSize(row.kind)}`,
        uploadedBy: row.uploadedBy?.name ?? null,
        uploadedAt: row.createdAt.toISOString(),
        usedBy: [
          ...row.avatarOf.map((user) => ({ as: "avatar" as const, name: user.name, path: null })),
          ...row.bannerOf.map((event) => ({
            as: "banner" as const,
            name: event.name,
            path: `/e/${event.slug}`,
          })),
          ...row.logoOf.map((event) => ({ as: "logo" as const, name: event.name, path: `/e/${event.slug}` })),
        ],
      },
    ],
    gone: false,
  };
}

/**
 * A site admin looks up what a pasted link or slug points to, in any state (Published or not). Anyone
 * else gets a RuleViolationError (NOT_SITE_ADMIN), before the input is looked at. A bare slug returns
 * every match, a standalone Tournament and an Event both if both have it. Something already deleted,
 * taken down or removed isn't a match: it's reported as `gone` only when there is no match at all.
 */
export async function lookUpTakeDownTarget(
  db: Db,
  actingUserId: string,
  input: TakeDownTarget,
  adminDiscordIds: readonly string[] = siteAdminDiscordIds(),
): Promise<TakeDownLookup> {
  await requireSiteAdmin(db, actingUserId, adminDiscordIds, "look up what to take down");
  const target = parseInput(takeDownTarget, input);

  switch (target.type) {
    case "tournament":
      return findTournaments(db, target.slug, target.eventSlug);
    case "event":
      return findEvent(db, target.slug);
    case "image":
      return findImage(db, target.imageId);
    case "slug": {
      const [tournaments, event] = await Promise.all([
        findTournaments(db, target.slug, null),
        findEvent(db, target.slug),
      ]);
      const matches = [...tournaments.matches, ...event.matches];
      return { matches, gone: matches.length === 0 && (tournaments.gone || event.gone) };
    }
  }
}
