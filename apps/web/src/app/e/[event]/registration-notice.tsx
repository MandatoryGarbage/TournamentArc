import type { EventStaffRole } from "@tournamentarc/db";
import Link from "next/link";
import { eventManageHref } from "@/lib/manage/event-sections";

/** What an Event's registration looks like to its staff, for the notice (registration spec §3.2). */
export interface RegistrationNoticeInput {
  slug: string;
  published: boolean;
  registrationOpen: boolean;
  /** The Event's Published Tournaments, as far as taking registrations goes. */
  tournaments: { status: "DRAFT" | "STARTED" | "COMPLETED"; takesRegistrations: boolean }[];
  /** How many of the Event's Tournaments aren't Published (they never take registrations). */
  unpublishedCount: number;
  /** The viewer's Event role, or `null` for everyone who isn't Event staff. */
  viewerRole: EventStaffRole | null;
}

interface RegistrationNoticeContent {
  heading: string;
  detail: string;
  /** Only for an Event Admin: the control in Event management that fixes it. */
  link: { href: string; label: string } | null;
}

/**
 * What to tell Event staff about registration, or `null` when there's nothing to say: the viewer isn't
 * staff, or registration is open and at least one Tournament is taking registrations. Pure, so the
 * public Event page and the Event dashboard say the same thing.
 */
export function registrationNoticeContent(input: RegistrationNoticeInput): RegistrationNoticeContent | null {
  const { slug, published, registrationOpen, tournaments, unpublishedCount, viewerRole } = input;
  if (viewerRole === null) return null;
  const admin = viewerRole === "EVENT_ADMIN";
  const manage = eventManageHref(slug);

  if (!published) {
    return {
      heading: "Registration is closed. Players can't register yet.",
      detail: admin
        ? "The Event has to be Published before registration can be opened."
        : "The Event has to be Published before registration can be opened. An Event Admin can do both.",
      link: admin ? { href: `${manage}#publishing`, label: "Publish the Event" } : null,
    };
  }
  if (!registrationOpen) {
    return {
      heading: "Registration is closed. Players can't register yet.",
      detail: admin ? "" : "An Event Admin can open it.",
      link: admin ? { href: `${manage}#registration`, label: "Open registration in Event management" } : null,
    };
  }
  if (tournaments.some((t) => t.takesRegistrations)) return null;
  const started = tournaments.filter((t) => t.status !== "DRAFT").length;
  const checkIn = tournaments.length - started;
  const reasons = [
    started > 0 && `${started} ${started === 1 ? "has" : "have"} started`,
    checkIn > 0 && `${checkIn} ${checkIn === 1 ? "has" : "have"} check-in open`,
    unpublishedCount > 0 &&
      `${unpublishedCount} ${unpublishedCount === 1 ? "isn't" : "aren't"} Published yet`,
  ].filter((r): r is string => r !== false);
  return {
    heading: "Registration is open, but no Tournament is taking registrations.",
    detail:
      reasons.length === 0
        ? "The Event has no Tournaments yet."
        : `${reasons.join("; ")}.`.replace(/^./, (c) => c.toUpperCase()),
    link: null,
  };
}

/**
 * The staff-only notice about registration (registration spec §3.2): on the public Event page, where the
 * Register section would be, and near the top of the Event dashboard. Players and signed-out visitors get
 * nothing, because the server never gives them a role.
 */
export function RegistrationNotice({
  headingLevel = "h2",
  ...input
}: RegistrationNoticeInput & { headingLevel?: "h2" | "p" }) {
  const content = registrationNoticeContent(input);
  if (content === null) return null;
  const Heading = headingLevel;

  return (
    <section
      aria-label="Registration notice"
      role="status"
      className="flex max-w-xl flex-col gap-1 rounded-lg border border-dashed p-3 text-sm"
    >
      <Heading className="font-semibold">{content.heading}</Heading>
      {content.detail && <p className="text-muted-foreground">{content.detail}</p>}
      {content.link && (
        <Link href={content.link.href} className="self-start font-medium underline underline-offset-4">
          {content.link.label}
        </Link>
      )}
    </section>
  );
}
