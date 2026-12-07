import type { Prisma } from "@tournamentarc/db";
import type { MyTournamentItem, TournamentListItem } from "@tournamentarc/shared";
import { effectiveRoleOfRow, effectiveRoleSelect, staffedBy } from "./effective-role";
import type { Db } from "./operation";
import { visibleTo } from "./visibility";

// The home page's lists (ui-core spec §4, §10): the public list of Published Tournaments, and a
// signed-in User's "My Tournaments". No search in v1.

/**
 * How long a Completed Tournament stays in the home list: it's "recent" while any of its Matches
 * changed (was reported, corrected or DQ'd) in the last 14 days. The last Match to change is when
 * the Tournament completed, unless a correction came later, which keeps it listed a little longer.
 * Draft and Started Tournaments are always listed: Draft ones are coming up, Started ones in progress.
 */
export const RECENT_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

/** What both lists need from each Tournament row. */
const listSelect = {
  id: true,
  name: true,
  slug: true,
  format: true,
  event: { select: { slug: true } },
  status: true,
  createdAt: true,
  title: { select: { id: true, name: true } },
  // Stage 1 starts the Tournament, so its startedAt is when the Tournament started.
  stages: { where: { position: 1 }, select: { startedAt: true } },
  _count: { select: { participants: true } },
} satisfies Prisma.TournamentSelect;

type ListRow = Prisma.TournamentGetPayload<{ select: typeof listSelect }>;

function toListItem(row: ListRow): TournamentListItem {
  return {
    tournamentId: row.id,
    name: row.name,
    slug: row.slug,
    eventSlug: row.event?.slug ?? null,
    title: { titleId: row.title.id, name: row.title.name },
    format: row.format,
    status: row.status,
    participantCount: row._count.participants,
  };
}

/** When it started, or for a Draft Tournament when it was created. */
const sortTime = (row: ListRow): number => (row.stages[0]?.startedAt ?? row.createdAt).getTime();

/** Newest first, by when they started (Draft ones by when they were created), then by id. */
function bySortTime(a: ListRow, b: ListRow): number {
  return sortTime(b) - sortTime(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * Public. The home list: Published Tournaments that are coming up (Draft), in progress (Started) or
 * recent (Completed, see RECENT_DAYS), newest first by when they started, Draft ones by when they
 * were created. Unpublished Tournaments are never in it, even for their staff: they have My
 * Tournaments. `now` is for tests.
 */
export async function homeList(db: Db, now: Date = new Date()): Promise<TournamentListItem[]> {
  const recentSince = new Date(now.getTime() - RECENT_DAYS * DAY_MS);
  const rows = await db.tournament.findMany({
    where: {
      // Published, and in a Published Event if it's in one: everyone's view, so `visibleTo(null)`.
      AND: [
        visibleTo(null),
        {
          OR: [
            { status: { in: ["DRAFT", "STARTED"] } },
            { status: "COMPLETED", matches: { some: { updatedAt: { gte: recentSince } } } },
          ],
        },
      ],
    },
    select: listSelect,
  });
  return rows.sort(bySortTime).map(toListItem);
}

/**
 * Signed-in only. "My Tournaments": every Tournament `userId` is staff on, Published or not and in
 * any status, with their Staff role. Same order as the home list.
 */
export async function myTournaments(db: Db, userId: string): Promise<MyTournamentItem[]> {
  const rows = await db.tournament.findMany({
    where: { deletedAt: null, ...staffedBy(userId) },
    select: {
      ...listSelect,
      published: true,
      ...effectiveRoleSelect(userId),
      event: { select: { slug: true, ...effectiveRoleSelect(userId).event.select } },
    },
  });
  return rows.sort(bySortTime).map((row) => ({
    ...toListItem(row),
    published: row.published,
    role: effectiveRoleOfRow(row)!,
  }));
}
