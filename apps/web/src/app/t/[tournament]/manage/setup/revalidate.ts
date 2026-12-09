import { revalidateManage } from "@/server/revalidate-tournament";

/**
 * Call this from a setup Server Action after a save. It re-renders the dashboard on the server, so
 * Next sends the fresh setup read back with the action's answer: the readiness checklist re-runs the
 * Stage checks, and every section receives the saved state as new props. No client code is needed.
 *
 * It revalidates the whole `/manage` layout, so the staff header (the Tournament's name) updates
 * too, at `/t/…` and `/e/…/…` alike (see revalidate-tournament.ts), and so does a page at a slug
 * the Tournament has just changed from.
 */
export function revalidateSetup(): void {
  revalidateManage();
}
