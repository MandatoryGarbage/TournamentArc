import { revalidatePath } from "next/cache";
import { TOURNAMENT_ROUTES } from "@/lib/tournament-paths";

// What a Server Action revalidates after it changes a Tournament. A Tournament's pages are served at
// `/t/{tournament}/…` and, in an Event, at `/e/{event}/{tournament}/…` (docs/specs/events.md §6.1), and an
// action doesn't know which. So these revalidate the route patterns of both: only the visitor's
// own cached pages are dropped, and every page reads its data fresh anyway.

/** Every `/manage` page of Tournaments: the staff area and everything in it. */
export function revalidateManage(): void {
  for (const route of TOURNAMENT_ROUTES) revalidatePath(`${route}/manage`, "layout");
}

/** The Match queue page, for the reports and calls that only change it. */
export function revalidateQueue(): void {
  for (const route of TOURNAMENT_ROUTES) revalidatePath(`${route}/manage/queue`, "page");
}

/** Every Event page and dashboard, for changes to what's in an Event or whether it's Published. */
export function revalidateEventPages(): void {
  revalidatePath("/e/[event]", "layout");
  revalidatePath("/");
}

/** The public pages of Tournaments, and with them the staff area under them. */
export function revalidatePublicPages(): void {
  for (const route of TOURNAMENT_ROUTES) revalidatePath(route, "layout");
}
