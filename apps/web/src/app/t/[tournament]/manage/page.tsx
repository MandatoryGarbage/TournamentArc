import { redirect } from "next/navigation";
import { manageHref, manageLanding, SETUP_PARAM } from "@/lib/manage/sections";
import { getDb } from "@/server/db";
import { setupPage } from "@/server/setup-page";
import { requireStaffArea } from "@/server/staff-area";
import { tournamentSlugsOf, type TournamentRouteParams } from "../route-params";
import { SetupDashboard } from "./setup/setup-dashboard";

// `/t/{tournament}/manage`: Setup for Admins (ui-core spec §5.2), the start screen in Draft. A
// Started Tournament opens on Queue instead; the Setup tab adds `?setup` to stay here.

export default async function ManagePage({
  params,
  searchParams,
}: {
  params: Promise<TournamentRouteParams>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug, eventSlug } = await tournamentSlugsOf(params);
  const area = await requireStaffArea(slug, eventSlug);
  const setupRequested = (await searchParams)[SETUP_PARAM] !== undefined;
  if (manageLanding(area.status, area.role, setupRequested) === "queue") {
    redirect(manageHref(area, "queue"));
  }

  const setup = await setupPage(getDb(), area.user.id, { tournamentId: area.tournamentId });
  return <SetupDashboard setup={setup} />;
}
