"use client";

import type { EventStaffRole } from "@tournamentarc/db";
import { CheckIcon, CopyIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { eventManageHref } from "@/lib/manage/event-sections";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import type { SetupPage } from "@/server/setup-page";
import { SetupSection } from "../setup-section";
import {
  changeStaffRoleAction,
  createInviteAction,
  removeStaffAction,
  revokeInviteAction,
} from "../staff-actions";

type Role = "ADMIN" | "ORGANIZER";
const ROLE_LABEL: Record<Role, string> = { ADMIN: "Admin", ORGANIZER: "Organizer" };
const EVENT_ROLE_LABEL: Record<EventStaffRole, string> = {
  EVENT_ADMIN: "Event Admin",
  EVENT_ORGANIZER: "Event Organizer",
};

export interface PendingInvite {
  id: string;
  role: Role;
  /** ISO time. */
  expiresAt: string;
  createdByName: string | null;
}

export interface StaffActions {
  changeRole: (input: {
    slug: string;
    tournamentId: string;
    userId: string;
    role: Role;
  }) => Promise<ActionResult<{ role: Role }>>;
  remove: (input: {
    slug: string;
    tournamentId: string;
    userId: string;
  }) => Promise<ActionResult<{ removed: true }>>;
  createInvite: (input: {
    slug: string;
    tournamentId: string;
    role: Role;
  }) => Promise<ActionResult<{ token: string; role: Role; expiresAt: string }>>;
  revokeInvite: (input: {
    slug: string;
    tournamentId: string;
    inviteId: string;
  }) => Promise<ActionResult<{ revoked: true }>>;
}

const defaultActions: StaffActions = {
  changeRole: changeStaffRoleAction,
  remove: removeStaffAction,
  createInvite: createInviteAction,
  revokeInvite: revokeInviteAction,
};

export function inviteLink(origin: string, token: string): string {
  return `${origin}/invite/${token}`;
}

function formatExpiry(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function StaffPanel({
  setup,
  currentUserId,
  invites,
  actions = defaultActions,
  origin,
}: {
  setup: SetupPage;
  currentUserId: string;
  invites: PendingInvite[];
  actions?: StaffActions;
  /** Where invite links point; the browser's own origin when not given. */
  origin?: string;
}) {
  const adminCount = setup.staff.filter((s) => s.role === "ADMIN").length;
  const eventRoles = new Map(setup.eventStaff.map((s) => [s.userId, s.role]));
  const tournamentStaffIds = new Set(setup.staff.map((s) => s.userId));
  // Event staff who hold no Tournament role of their own: listed here, but managed on the Event.
  const eventOnly = setup.eventStaff.filter((s) => !tournamentStaffIds.has(s.userId));
  return (
    <SetupSection id="staff" title="Staff" description="Admins and Organizers, and invite links.">
      <div className="flex flex-col gap-6">
        <ul className="flex flex-col divide-y" aria-label="Staff">
          {setup.staff.map((member) => (
            <StaffRow
              key={member.userId}
              slug={setup.slug}
              tournamentId={setup.tournamentId}
              member={member}
              eventRole={eventRoles.get(member.userId) ?? null}
              isYou={member.userId === currentUserId}
              // A Tournament in an Event needs no Admin of its own: its Event Admins count.
              lastAdmin={member.role === "ADMIN" && adminCount === 1 && setup.event === null}
              actions={actions}
            />
          ))}
        </ul>
        {setup.event && (
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Event staff</h3>
            <p className="text-sm text-muted-foreground">
              Staff of {setup.event.name} work here too: Event Admins as Admins, Event Organizers as
              Organizers. They&apos;re managed on the{" "}
              <Link href={eventManageHref(setup.event.slug)} className="underline underline-offset-4">
                Event dashboard
              </Link>
              .
            </p>
            {eventOnly.length > 0 && (
              <ul className="flex flex-col divide-y" aria-label="Event staff">
                {eventOnly.map((member) => (
                  <li
                    key={member.userId}
                    className="flex flex-wrap items-center gap-2 py-3"
                    aria-label={member.name}
                  >
                    <span className="font-medium">
                      {member.name}
                      {member.userId === currentUserId && " (you)"}
                    </span>
                    <Badge variant={member.role === "EVENT_ADMIN" ? "default" : "secondary"}>
                      {EVENT_ROLE_LABEL[member.role]}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <InviteControls
          slug={setup.slug}
          tournamentId={setup.tournamentId}
          invites={invites}
          actions={actions}
          origin={origin}
        />
      </div>
    </SetupSection>
  );
}

function StaffRow({
  slug,
  tournamentId,
  member,
  eventRole,
  isYou,
  lastAdmin,
  actions,
}: {
  slug: string;
  tournamentId: string;
  member: { userId: string; name: string; role: Role };
  /** Their role in the Tournament's Event too, if they have one. Both are kept; the higher applies. */
  eventRole: EventStaffRole | null;
  isYou: boolean;
  lastAdmin: boolean;
  actions: StaffActions;
}) {
  const [confirming, setConfirming] = useState(false);
  const change = useOperation(actions.changeRole);
  const remove = useOperation(actions.remove);
  const busy = change.saving || remove.saving;
  const other: Role = member.role === "ADMIN" ? "ORGANIZER" : "ADMIN";
  const label = `${member.name}${isYou ? " (you)" : ""}`;

  return (
    <li className="flex flex-col gap-2 py-3" aria-label={label}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{label}</span>
        <Badge variant={member.role === "ADMIN" ? "default" : "secondary"}>
          {eventRole
            ? `${EVENT_ROLE_LABEL[eventRole]} · ${ROLE_LABEL[member.role]} here`
            : ROLE_LABEL[member.role]}
        </Badge>
        {!lastAdmin && (
          <div className="ml-auto flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              aria-label={`Make ${member.name} ${ROLE_LABEL[other]}`}
              onClick={() => change.run({ slug, tournamentId, userId: member.userId, role: other })}
            >
              Make {ROLE_LABEL[other]}
            </Button>
            {!confirming && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                aria-label={`Remove ${member.name}`}
                onClick={() => setConfirming(true)}
              >
                Remove
              </Button>
            )}
          </div>
        )}
      </div>
      {lastAdmin && (
        <p className="text-sm text-muted-foreground">
          The only Admin. Make someone else an Admin before changing this.
        </p>
      )}
      {confirming && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>
            Remove {member.name} from the staff?
            {isYou && " You'll lose access to staff pages."}
          </span>
          <Button
            variant="destructive"
            size="sm"
            disabled={busy}
            onClick={async () => {
              const result = await remove.run({ slug, tournamentId, userId: member.userId });
              if (result.ok) setConfirming(false);
            }}
          >
            Confirm remove
          </Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        </div>
      )}
      <SaveStatus state={change.state} onRetry={change.retry} savedLabel="Role changed" />
      <SaveStatus state={remove.state} onRetry={remove.retry} savedLabel="Removed" />
    </li>
  );
}

function InviteControls({
  slug,
  tournamentId,
  invites,
  actions,
  origin,
}: {
  slug: string;
  tournamentId: string;
  invites: PendingInvite[];
  actions: StaffActions;
  origin?: string;
}) {
  const [role, setRole] = useState<Role>("ORGANIZER");
  const [link, setLink] = useState<{ url: string; role: Role; expiresAt: string } | null>(null);
  const create = useOperation(actions.createInvite, {
    onSaved: (v) =>
      setLink({
        url: inviteLink(origin ?? window.location.origin, v.token),
        role: v.role,
        expiresAt: v.expiresAt,
      }),
  });

  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-sm font-medium">Invites</h3>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Invite role"
          className="h-9 rounded-md border bg-background px-2 text-sm"
          value={role}
          onChange={(e) => setRole(e.target.value as Role)}
        >
          <option value="ORGANIZER">Organizer</option>
          <option value="ADMIN">Admin</option>
        </select>
        <Button disabled={create.saving} onClick={() => create.run({ slug, tournamentId, role })}>
          Create invite
        </Button>
        <SaveStatus state={create.state} onRetry={create.retry} savedLabel="Invite created" />
      </div>
      {link && <NewInviteLink {...link} />}
      {invites.length === 0 ? (
        <p className="text-sm text-muted-foreground">No pending invites.</p>
      ) : (
        <ul className="flex flex-col divide-y" aria-label="Pending invites">
          {invites.map((invite) => (
            <InviteRow
              key={invite.id}
              slug={slug}
              tournamentId={tournamentId}
              invite={invite}
              actions={actions}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function NewInviteLink({ url, role, expiresAt }: { url: string; role: Role; expiresAt: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div
      className="flex flex-col gap-2 rounded-md border bg-muted/40 p-3"
      role="group"
      aria-label="New invite link"
    >
      <p className="text-sm">
        {ROLE_LABEL[role]} invite, valid until {formatExpiry(expiresAt)}. It works once. Copy it now: it
        can&apos;t be shown again.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          readOnly
          aria-label="Invite link"
          value={url}
          onFocus={(e) => e.currentTarget.select()}
          className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1.5 font-mono text-xs"
        />
        <Button
          variant="outline"
          size="sm"
          onClick={async () => {
            await navigator.clipboard.writeText(url);
            setCopied(true);
          }}
        >
          {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
          {copied ? "Copied" : "Copy link"}
        </Button>
      </div>
    </div>
  );
}

function InviteRow({
  slug,
  tournamentId,
  invite,
  actions,
}: {
  slug: string;
  tournamentId: string;
  invite: PendingInvite;
  actions: StaffActions;
}) {
  const revoke = useOperation(actions.revokeInvite);
  return (
    <li className="flex flex-col gap-1 py-2" aria-label={`${ROLE_LABEL[invite.role]} invite`}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{ROLE_LABEL[invite.role]}</Badge>
        <span className="text-sm text-muted-foreground">
          Expires {formatExpiry(invite.expiresAt)}
          {invite.createdByName && ` · from ${invite.createdByName}`}
        </span>
        <Button
          className="ml-auto"
          variant="outline"
          size="sm"
          disabled={revoke.saving}
          aria-label={`Revoke ${ROLE_LABEL[invite.role]} invite expiring ${formatExpiry(invite.expiresAt)}`}
          onClick={() => revoke.run({ slug, tournamentId, inviteId: invite.id })}
        >
          Revoke
        </Button>
      </div>
      <SaveStatus state={revoke.state} onRetry={revoke.retry} savedLabel="Revoked" />
    </li>
  );
}
