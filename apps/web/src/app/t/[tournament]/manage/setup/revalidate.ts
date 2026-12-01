import { revalidatePath } from "next/cache";
import { manageHref } from "@/lib/manage/sections";

/**
 * Call this from a setup Server Action after a save. It re-renders the dashboard on the server, so
 * Next sends the fresh setup read back with the action's answer: the readiness checklist re-runs the
 * Stage checks, and every section receives the saved state as new props. No client code is needed.
 *
 * It revalidates the whole `/manage` layout, so the staff header (the Tournament's name) updates
 * too. Pass the slug the page is currently at; after a slug change, pass the old one as well as
 * navigating to the new one.
 */
export function revalidateSetup(slug: string): void {
  revalidatePath(manageHref(slug), "layout");
}
