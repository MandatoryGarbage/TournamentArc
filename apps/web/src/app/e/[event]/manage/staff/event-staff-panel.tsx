"use client";

import type { EventStaffRole } from "@tournamentarc/db";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useState } from "react";
import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import type { EventStaffMember } from "@/server/event-staff";
import {
  changeEventStaffRoleAction,
  createEventInviteAction,
  removeEventStaffAction,
  revokeEventInviteAction,
} from "../event-staff-actions";
import { EventSection } from "../event-section";

const ROLE_LABEL: Record<EventStaffRole, string> = {
  EVENT_ADMIN: "Event Admin",
  EVENT_ORGANIZER: "Event Organizer",
};
const TOURNAMENT_ROLE_LABEL = { ADMIN: "Admin", ORGANIZER: "Organizer" } as const;

export interface PendingEventInvite {
  id: string;
  role: EventStaffRole;
  /** ISO time. */
  expiresAt: string;
  createdByName: string | null;
}

export interface EventStaffActions {
  changeRole: (input: {
    slug: string;
    eventId: string;
    userId: string;
    role: EventStaffRole;
  }) => Promise<ActionResult<{ role: EventStaffRole }>>;
  remove: (input: {
    slug: string;
    eventId: string;
    userId: string;
  }) => Promise<ActionResult<{ removed: true }>>;
  createInvite: (input: {
    slug: string;
    eventId: string;
    role: EventStaffRole;
  }) => Promise<ActionResult<{ token: string; role: EventStaffRole; expiresAt: string }>>;
  revokeInvite: (input: {
    slug: string;
    eventId: string;
    inviteId: string;
  }) => Promise<ActionResult<{ revoked: true }>>;
}

const defaultActions: EventStaffActions = {
  changeRole: changeEventStaffRoleAction,
  remove: removeEventStaffAction,
  createInvite: createEventInviteAction,
  revokeInvite: revokeEventInviteAction,
};

export function eventInviteLink(origin: string, token: string): string {
  return `${origin}/invite/${token}`;
}

function formatExpiry(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/**
 * The Event dashboard's Staff section (events spec §3). Each person shows their Event role and, if
 * they hold any, their roles in the Event's Tournaments ("Event Organizer · Admin in Singles"): both
 * are kept, and in a Tournament the higher applies. Removing an Event role leaves the Tournament ones.
 * `readOnly` is for Event Organizers: the list without any controls.
 */
export function EventStaffPanel({
  eventId,
  slug,
  readOnly,
  currentUserId,
  members,
  invites,
  actions = defaultActions,
  origin,
}: {
  eventId: string;
  slug: string;
  readOnly: boolean;
  currentUserId: string;
  members: EventStaffMember[];
  invites: PendingEventInvite[];
  actions?: EventStaffActions;
  /** Where invite links point; the browser's own origin when not given. */
  origin?: string;
}) {
  const adminCount = members.filter((m) => m.eventRole === "EVENT_ADMIN").length;
  return (
    <EventSection
      id="staff"
      title="Staff"
      description="Event Admins and Event Organizers cover every Tournament in the Event. Tournament staff cover only theirs."
    >
      <div className="flex flex-col gap-6">
        <ul className="flex flex-col divide-y" aria-label="Staff">
          {members.map((member) => (
            <StaffRow
              key={member.userId}
              slug={slug}
              eventId={eventId}
              member={member}
              readOnly={readOnly}
              isYou={member.userId === currentUserId}
              lastAdmin={member.eventRole === "EVENT_ADMIN" && adminCount === 1}
              actions={actions}
            />
          ))}
        </ul>
        {!readOnly && (
          <InviteControls slug={slug} eventId={eventId} invites={invites} actions={actions} origin={origin} />
        )}
      </div>
    </EventSection>
  );
}

function StaffRow({
  slug,
  eventId,
  member,
  readOnly,
  isYou,
  lastAdmin,
  actions,
}: {
  slug: string;
  eventId: string;
  member: EventStaffMember;
  readOnly: boolean;
  isYou: boolean;
  lastAdmin: boolean;
  actions: EventStaffActions;
}) {
  const [confirming, setConfirming] = useState(false);
  const change = useOperation(actions.changeRole);
  const remove = useOperation(actions.remove);
  const busy = change.saving || remove.saving;
  const label = `${member.name}${isYou ? " (you)" : ""}`;
  const eventRole = member.eventRole;
  const other: EventStaffRole = eventRole === "EVENT_ADMIN" ? "EVENT_ORGANIZER" : "EVENT_ADMIN";

  return (
    <li className="flex flex-col gap-2 py-3" aria-label={label}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{label}</span>
        {eventRole && (
          <Badge variant={eventRole === "EVENT_ADMIN" ? "default" : "secondary"}>
            {ROLE_LABEL[eventRole]}
          </Badge>
        )}
        {member.tournamentRoles.map((t) => (
          <Badge key={t.tournamentId} variant="outline">
            {TOURNAMENT_ROLE_LABEL[t.role]} in {t.name}
          </Badge>
        ))}
        {!readOnly && eventRole && !lastAdmin && (
          <div className="ml-auto flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              aria-label={`Make ${member.name} ${ROLE_LABEL[other]}`}
              onClick={() => change.run({ slug, eventId, userId: member.userId, role: other })}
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
      {!readOnly && lastAdmin && (
        <p className="text-sm text-muted-foreground">
          The only Event Admin. Make someone else an Event Admin before changing this.
        </p>
      )}
      {confirming && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>
            Remove {member.name} from the Event staff? They lose access in every Tournament of the Event right
            away
            {member.tournamentRoles.length > 0 && ", except where they hold a Tournament role"}.
            {isYou && " You'll lose access to this dashboard."}
          </span>
          <Button
            variant="destructive"
            size="sm"
            disabled={busy}
            onClick={async () => {
              const result = await remove.run({ slug, eventId, userId: member.userId });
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
  eventId,
  invites,
  actions,
  origin,
}: {
  slug: string;
  eventId: string;
  invites: PendingEventInvite[];
  actions: EventStaffActions;
  origin?: string;
}) {
  const [role, setRole] = useState<EventStaffRole>("EVENT_ORGANIZER");
  const [link, setLink] = useState<{ url: string; role: EventStaffRole; expiresAt: string } | null>(null);
  const create = useOperation(actions.createInvite, {
    onSaved: (v) =>
      setLink({
        url: eventInviteLink(origin ?? window.location.origin, v.token),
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
          onChange={(e) => setRole(e.target.value as EventStaffRole)}
        >
          <option value="EVENT_ORGANIZER">Event Organizer</option>
          <option value="EVENT_ADMIN">Event Admin</option>
        </select>
        <Button disabled={create.saving} onClick={() => create.run({ slug, eventId, role })}>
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
            <InviteRow key={invite.id} slug={slug} eventId={eventId} invite={invite} actions={actions} />
          ))}
        </ul>
      )}
    </div>
  );
}

function NewInviteLink({ url, role, expiresAt }: { url: string; role: EventStaffRole; expiresAt: string }) {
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
  eventId,
  invite,
  actions,
}: {
  slug: string;
  eventId: string;
  invite: PendingEventInvite;
  actions: EventStaffActions;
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
          onClick={() => revoke.run({ slug, eventId, inviteId: invite.id })}
        >
          Revoke
        </Button>
      </div>
      <SaveStatus state={revoke.state} onRetry={revoke.retry} savedLabel="Revoked" />
    </li>
  );
}
