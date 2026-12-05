import Link from "next/link";
import { QueueChip } from "@/components/offline/queue-chip";
import { OfflineReporting } from "@/components/offline/offline-reporting";
import { Badge } from "@/components/ui/badge";
import { requireStaffArea } from "@/server/staff-area";
import { ManageNav } from "./manage-nav";

// The staff area shell (ui-core spec §3, §4). requireStaffArea sends signed-out visitors to sign-in
// and gives non-staff a 404 before anything renders. Each section page calls it again (it's cached
// per request) to get the Tournament and role.

export default async function ManageLayout({ children, params }: LayoutProps<"/t/[tournament]/manage">) {
  const { tournament } = await params;
  const area = await requireStaffArea(tournament);

  // The provider sits above every page, so Queued reports and the snapshot survive a page's own refreshes.
  return (
    <OfflineReporting
      tournamentId={area.tournamentId}
      slug={area.slug}
      role={area.role}
      status={area.status}
      owner={{ id: area.user.id, name: area.user.name }}
    >
      <div className="mx-auto max-w-5xl px-4 pt-4 pb-24 md:pb-8">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Link href={`/t/${area.slug}`} className="text-lg font-semibold tracking-tight hover:underline">
            {area.name}
          </Link>
          <Badge variant="secondary">{area.role === "ADMIN" ? "Admin" : "Organizer"}</Badge>
          {/* One place on every manage screen, so it never moves between sections (spec §6.9). */}
          <QueueChip className="ml-auto" />
        </div>
        <div className="flex gap-8">
          <ManageNav tournamentSlug={area.slug} role={area.role} />
          <main className="min-w-0 flex-1">{children}</main>
        </div>
      </div>
    </OfflineReporting>
  );
}
