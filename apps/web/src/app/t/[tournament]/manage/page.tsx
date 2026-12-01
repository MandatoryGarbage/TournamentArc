import { redirect } from "next/navigation";
import { manageHref, manageLanding, SETUP_PARAM } from "@/lib/manage/sections";
import { requireStaffArea } from "@/server/staff-area";
import { SectionPlaceholder } from "./section-placeholder";

// `/t/{tournament}/manage`: Setup for Admins (ui-core spec §5.2), the start screen in Draft. A
// Started Tournament opens on Queue instead; the Setup tab adds `?setup` to stay here.

export default async function ManagePage({ params, searchParams }: PageProps<"/t/[tournament]/manage">) {
  const { tournament } = await params;
  const area = await requireStaffArea(tournament);
  const setupRequested = (await searchParams)[SETUP_PARAM] !== undefined;
  if (manageLanding(area.status, area.role, setupRequested) === "queue") {
    redirect(manageHref(area.slug, "queue"));
  }

  return <SectionPlaceholder title="Setup" />;
}
