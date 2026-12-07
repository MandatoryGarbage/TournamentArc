import Link from "next/link";
import { redirect } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { signInHref } from "@/lib/auth/return-path";
import { eventManageHref } from "@/lib/manage/event-sections";
import { manageHref } from "@/lib/manage/sections";
import { failureMessage } from "@/lib/operations/messages";
import { getCurrentUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { StaffInviteUnusableError } from "@/server/errors";
import { acceptEventStaffInvite } from "@/server/event-staff-invites";
import { acceptStaffInvite } from "@/server/staff-invites";

// Opening a Staff Invite (spec §5.7): sign in with Discord, then the role is given and the person
// lands on the staff area. Accepting happens here, on the signed-in visit, so the sign-in round trip
// returns straight to this page. Someone who's already staff keeps their role and is told so.

export const metadata = { title: "Staff Invite", robots: { index: false } };

export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(signInHref(`/invite/${token}`));

  let accepted;
  try {
    try {
      accepted = await acceptStaffInvite(getDb(), user.id, { token });
    } catch (error) {
      // Not a Tournament invite: it may be an Event Staff Invite (events spec §3.3). Both kinds
      // share the `/invite/{token}` link, and a token is only ever one of them.
      if (!(error instanceof StaffInviteUnusableError) || error.reason !== "NOT_FOUND") throw error;
      return await openEventInvite(user.id, token);
    }
  } catch (error) {
    if (error instanceof StaffInviteUnusableError) {
      return (
        <InviteNotice
          title="This invite can't be used"
          message={failureMessage({ kind: "StaffInviteUnusableError", reason: error.reason })}
        />
      );
    }
    throw error;
  }

  const href = manageHref(accepted.tournament.slug);
  if (accepted.alreadyStaff) {
    const role = accepted.role === "ADMIN" ? "an Admin" : "an Organizer";
    return (
      <InviteNotice
        title="You're already staff"
        message={`You're already ${role} of ${accepted.tournament.name}. Your role hasn't changed.`}
        action={{ href, label: "Go to the staff area" }}
      />
    );
  }
  redirect(href);
}

/** Accepts the token as an Event Staff Invite: lands on the Event dashboard, or says why it can't. */
async function openEventInvite(userId: string, token: string) {
  const accepted = await acceptEventStaffInvite(getDb(), userId, { token });
  const href = eventManageHref(accepted.event.slug);
  if (accepted.alreadyStaff) {
    const role = accepted.role === "EVENT_ADMIN" ? "an Event Admin" : "an Event Organizer";
    return (
      <InviteNotice
        title="You're already staff"
        message={`You're already ${role} of ${accepted.event.name}. Your role hasn't changed.`}
        action={{ href, label: "Go to the Event dashboard" }}
      />
    );
  }
  redirect(href);
}

function InviteNotice({
  title,
  message,
  action,
}: {
  title: string;
  message: string;
  action?: { href: string; label: string };
}) {
  return (
    <main className="mx-auto w-full max-w-md p-4">
      <Card>
        <CardHeader>
          <CardTitle role="heading" aria-level={1}>
            {title}
          </CardTitle>
          <CardDescription>{message}</CardDescription>
        </CardHeader>
        {action && (
          <CardContent>
            <Link href={action.href} className="text-sm underline underline-offset-4">
              {action.label}
            </Link>
          </CardContent>
        )}
      </Card>
    </main>
  );
}
