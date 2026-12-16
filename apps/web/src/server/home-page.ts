import type { EnteredItem, HomeEntry, MyEntry } from "@tournamentarc/shared";
import type { Db } from "./operation";
import { enteredTournaments, homeList, myTournaments } from "./tournament-lists";

// What the home page (ui-core spec §4) shows: the public list for everyone, and "My Tournaments"
// only for a signed-in User.

export interface HomePageData {
  /** Published Tournaments and Events in progress or recent: an Event is one entry, with its Tournaments nested. */
  tournaments: HomeEntry[];
  /** The signed-in User's Events and Tournaments, or null when signed out (so the section isn't shown). */
  mine: MyEntry[] | null;
  /** The Entered section of "My Tournaments" (registration spec §7), or null when signed out. */
  entered: EnteredItem[] | null;
}

export async function homePageData(db: Db, userId: string | null, now?: Date): Promise<HomePageData> {
  const [tournaments, mine, entered] = await Promise.all([
    homeList(db, now),
    userId === null ? Promise.resolve(null) : myTournaments(db, userId, now),
    userId === null ? Promise.resolve(null) : enteredTournaments(db, userId, now),
  ]);
  return { tournaments, mine, entered };
}
