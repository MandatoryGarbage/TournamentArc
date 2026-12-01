import type { MyTournamentItem, TournamentListItem } from "@tournamentarc/shared";
import type { Db } from "./operation";
import { homeList, myTournaments } from "./tournament-lists";

// What the home page (ui-core spec §4) shows: the public list for everyone, and "My Tournaments"
// only for a signed-in User.

export interface HomePageData {
  /** Published Tournaments in progress or recent. */
  tournaments: TournamentListItem[];
  /** The signed-in User's Tournaments, or null when signed out (so the section isn't shown). */
  mine: MyTournamentItem[] | null;
}

export async function homePageData(db: Db, userId: string | null, now?: Date): Promise<HomePageData> {
  const [tournaments, mine] = await Promise.all([
    homeList(db, now),
    userId === null ? Promise.resolve(null) : myTournaments(db, userId),
  ]);
  return { tournaments, mine };
}
