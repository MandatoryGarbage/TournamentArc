# Spec: Events

- **Status:** Accepted (2026-12-07, for v0.2.0, the open beta)
- **Date:** 2026-11-23, revised 2026-12-07
- **Vocabulary:** every capitalised term is defined in [`CONTEXT.md`](../../CONTEXT.md).
- **Builds on:** [Tournament core](tournament-core.md), [UI core](ui-core.md) (this spec replaces its §9 "Later: Events")

An Event is a collection of Tournaments run together, such as a monthly with five or six Tournaments across different Titles. This spec covers what an Event is, who runs it, how Players enter it, and its pages. Everything about a single Tournament inside an Event works as in the Tournament core and UI core specs unless this spec says otherwise.

## 1. Scope

**In scope:** creating, editing, publishing and deleting an Event; its branding; Event staff; Registrations, as far as they're shaped by Events; the Event page, the URLs under `/e/{event}` and moving between an Event's Tournaments; Placements across an Event.

**Deferred** (each needs its own requirements session):

| Item                                    | Notes                                                                                                                                        |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **Registration and check-in**           | Now specced in [Self-registration and check-in](registration.md). §5 here stays the part Events decide.                                      |
| **Entry fees**                          | Some Events charge one. It will limit when a Player can change their Registration (§5.2).                                                    |
| **Scheduling conflict resolver**        | See §8 for what's settled. Brings a number of setups per Tournament and Match-length estimates. Tournament start times exist already (§2.6). |
| **Event-wide Match queue**              | Every Tournament's queue in one list, for Event Organizers. Design it with the resolver's live flags.                                        |
| **Branding for standalone Tournaments** | The fields in §2.2 could move onto Tournaments later.                                                                                        |

**Not supported:** anything combined across an Event's Tournaments, such as points, standings or an Event champion. Rankings are a separate, later feature.

## 2. The Event

### 2.1 Fields

- **Name.**
- **Slug:** suggested from the name, unique among Events, editable only while the Event is Unpublished.
- **Start date** and optional **end date** (for weekend Events). Dates only, no times.
- **Location:** free text.
- **Time zone:** the venue's IANA zone, which its Tournaments' start times are in (§2.6). Set when the Event is created (the form starts with the browser's zone) and editable in Settings. Events that existed before it was added have none until an Event Admin sets one.
- **Description:** optional, short.
- **Maximum Tournaments per Player:** optional, a whole number of at least 1, empty (no limit) by default. How many of the Event's Tournaments one Player can be entered in ([registration spec](registration.md) §3.3). Set by an Event Admin when creating the Event or in the dashboard's Registration section. Lowering it removes nobody.
- **Check-in default:** off unless set. Whether a Tournament created in the Event starts with check-in turned on ([registration spec](registration.md) §6.1). Set by an Event Admin when creating the Event or in its Settings ("Require check-in for new Tournaments"). It's read once, when a Tournament is created: changing it later changes no existing Tournament, and each Tournament's own setting stays editable. Check-in still starts closed.
- **Branding** (§2.2).

An Event has no Title, Format or First To. Those stay on each Tournament. Two Tournaments in an Event can share a Title (for example SF6 and an SF6 amateur bracket).

### 2.2 Branding

- A **banner image**, a **logo**, a **main color** and an **accent color**. Each can be left empty for the default look.
- The banner is cropped by the Event Admin to a wide 1200 × 630 shape (about 1.9 to 1, the size of a link-preview image) and the logo to a square, before upload. Images are stored and served as described in [ADR-0006](../decisions/0006-image-storage.md). Replacing or removing one marks the old image removed.
- Shown on the Event page: the banner across the top, under the color band, and the logo next to the name. On very wide screens the banner's height is capped, so its middle shows. On a Tournament page in an Event, the banner is across the top and the logo sits next to the Event's name in the header link back to the Event.
- **Suggested colors:** the Branding section offers a few main and accent pairs taken from the logo, or from the banner when there's no logo (never both together). They're worked out in the browser, skipping transparent pixels, near-white, near-black and grey, and pairs whose two colors look alike. Picking a pair only fills the two color fields and the preview: nothing is saved until the Admin saves, and uploading, replacing or removing an image never changes the saved colors. With no usable colors (a black and white logo, say) there are no swatches, just a short note.
- No contrast checks: Admins choose, see the result and change it if it doesn't look good. Light and dark themes both use the chosen colors.
- Applies to **public pages only**: the Event page and every public page of its Tournaments. Staff screens (`/manage`) are never branded.
- **Link previews (Open Graph):** the **Event page** uses the banner as its image (a large card, 1200 × 630). With no banner, the logo is the image (a small card). With neither, the preview is text only. A **Tournament page in an Event** (and its Stage and Pool pages) uses a generated card instead, in the Event's main and accent colors with its logo and a strip of its banner ([UI core](ui-core.md) §4 Link previews); a Tournament in an Event with no Branding gets the card in TournamentArc's own styling. Image URLs are absolute, on our own domain. An Unpublished Event's images exist, but nothing public links them.
- Only an Event Admin can set, replace or remove them (an Event Organizer can't), like the colors. They save at once from the Branding section.

### 2.3 Published and Unpublished

- A new Event is **Unpublished**: it's being set up and hasn't been announced. Its pages are a **404** for anyone who isn't staff of the Event or of one of its Tournaments.
- An Event Admin **Publishes** it to announce it. Registration opens only on a Published Event ([registration spec](registration.md) §3.2).
- **Publishing an Event publishes all its Tournaments with it**, in the same transaction: every Tournament in it that still exists (not deleted or taken down) becomes Published, and one that already was stays as it is. The Event Admin is the actor for all of them and needs no role in each Tournament. Publishing an Event that's already Published changes nothing.
- An Unpublished Event's Tournaments can't be seen, whatever their own state. **Publishing a Tournament, or starting its Stage 1, publishes its Event automatically.**
- **An Event Admin can Unpublish the Event from any state**, including while Tournaments in it are in progress or Completed. It cascades: in the same transaction every Tournament in it that still exists is Unpublished too and its registration closed. Publishing the Event again restores everything intact.
- A Published Event can hold Unpublished Tournaments: one **created in** an already-Published Event stays Unpublished until its own Admin Publishes it (for example a side bracket added late). They stay hidden until they're Published.

### 2.4 Status

Never set or stored. It's worked out from the Event's Tournaments:

- **Upcoming:** none of its Tournaments has started.
- **In Progress:** at least one has started and not all are Completed.
- **Completed:** every Tournament in it is Completed.

It's shown as a badge and used for ordering on Home (§6.4). It never gates an action.

### 2.5 Operations

| Operation                            | Who                                         | Rules                                                                                                                                                                                                                                                                          |
| ------------------------------------ | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Create Event**                     | any User                                    | The creator becomes its first Event Admin. It starts Unpublished.                                                                                                                                                                                                              |
| **Edit Event**                       | Event Admin                                 | Any time. The slug only while Unpublished.                                                                                                                                                                                                                                     |
| **Publish / Unpublish**              | Event Admin                                 | §2.3. Both cascade to every Tournament in the Event, in one transaction. Unpublish works from any state.                                                                                                                                                                       |
| **Create a Tournament in the Event** | Event Admin                                 | The usual fields (UI core §5.1), with check-in pre-set to the Event's default (§2.1) and changeable on the form. It starts Unpublished. Its slug must be unique within the Event.                                                                                              |
| **Delete a Tournament in the Event** | Event Admin, or an Admin of that Tournament | From any state, as for a standalone Tournament (UI core §5.2): a soft delete, and its slug stays reserved within the Event. It's removed from every Registration, and Registrations left empty are removed (§5.3).                                                             |
| **Delete Event**                     | Event Admin                                 | From any state: Published or not, with or without Tournaments, in progress or Completed. A soft delete (`deletedAt`) that cascades: in the same transaction every Tournament in it that still exists is soft deleted too. The slugs stay reserved. There's no undo in the app. |

Tournaments never move between an Event and standalone: a Tournament is in an Event only if it was created there, and stays in it. Moving them in and out was dropped before v0.2.0 shipped, because once Unpublish worked from any state it let a Tournament that had already been shared change its URL, and moving them isn't needed.

The confirmations in the dashboard (UI core §5.2, §5.3): Publish and Unpublish of the Event each ask first, in one combined confirm that says its Tournaments are Published or Unpublished too and, for Unpublish, how many of them are in progress. Delete Event is a simple confirm when none of its Tournaments has started. Once any is in progress or Completed, the Event Admin has to type its name, and the dialog spells out what's lost.

### 2.6 Tournament start times

A Tournament can have a start date and time (UI core §5.1). Inside an Event:

- **The Event has the time zone.** A Tournament in an Event stores no zone of its own: its start is a UTC instant, shown in the Event's zone.
- **It must start within the Event's dates**, a day from the start date to the end date (or the start date alone), counted in the Event's zone. Setting one is refused with the dates in the message, and while the Event has no time zone it can't be scheduled at all.
- **Changing the Event's dates or time zone is refused** if a scheduled Draft Tournament (not deleted) would then start outside its dates, and the message names those Tournaments. Reschedule or clear them first. Started and Completed Tournaments don't count, because their start can't be changed any more.
- The Event page's Tournament card shows the start while the Tournament is in Draft (§6.2).

## 3. Staff

### 3.1 Roles

- **Event Admin:** an Admin of every Tournament in the Event, including ones added later, and the only role that manages the Event itself (§2.5, §3.2).
- **Event Organizer:** an Organizer of every Tournament in the Event. Meant for floating bracket runners.
- **Tournament staff** (Admin, Organizer) work as in the Tournament core and only cover their Tournament.
- An Event role **can't be narrowed** to some of the Event's Tournaments. Someone who should run only some of them gets Tournament roles in those instead.

### 3.2 Holding several roles

- A User can hold an Event role and a Tournament role at the same time. Both are stored. In a given Tournament, the **higher one applies**.
- The staff list shows both, for example "Event Organizer · Admin here".
- Removing one leaves the other.

### 3.3 Invites and removal

- **Event Staff Invites:** an Event Admin creates an invite for Event Admin or Event Organizer from the Event dashboard. Same rules as Tournament Staff Invites (UI core §5.7): single use, expires after 7 days, can be revoked, Discord sign-in.
- An Event Admin can also create Tournament invites for any of the Event's Tournaments, as an Admin of each.
- An Event always has **at least one Event Admin**. A Tournament in an Event needs no Admin of its own, because its Event Admins count.
- Removing an Event role takes effect in every Tournament at once, including while they run. Any Tournament role the User holds stays.

## 4. Who sees what

| URL                         | Who                                                                                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/e/{event}`                | Anyone once the Event is Published. Before that, staff of the Event or of any of its Tournaments. Tournament-only staff see only their own Tournament on it. |
| `/e/{event}/manage`         | Event Admins. Event Organizers can open it to see the Players list but can't change anything. Tournament-only staff get a 404.                               |
| `/e/{event}/{tournament}/…` | As for a standalone Tournament (UI core §3), and hidden while the Event is Unpublished.                                                                      |

## 5. Registrations

Only the parts that Events decide. How Players register themselves is in the [registration spec](registration.md).

### 5.1 What a Registration is

- One **Registration** per Player per Event, listing every Tournament of the Event that Player has entered. Each listed Tournament has exactly one Participant for that Player, with its own Entry Name (defaulting to the Player's name) and Seed.
- It **belongs to the Player**, not to a User. If the Player is linked to a User, that User manages it. A Player created by an Admin typing a name has a Registration with no User behind it, and only a User's own Player is linked to them ([registration spec](registration.md) §2).

### 5.2 Changing it

- Tournaments can be added to or dropped from a Registration while each Tournament is in Draft. Dropping one removes that Participant only. When the Event has a maximum Tournaments per Player, a Player's Registration can't grow past it by self-registration, and an Admin adding a Participant over it gets a warning ([registration spec](registration.md) §3.3).
- Once a Tournament starts, its Participants are locked (Tournament core §4.2), and only DQ from the Tournament applies.
- An entry fee will restrict this later (§1).
- A Registration with no Tournaments left is removed.

### 5.3 How Registrations are created

- **The Player registers** ([registration spec](registration.md) §4.2).
- **An Admin adds a Participant** to one of the Event's Tournaments (UI core §5.4). This creates the Player's Registration, or adds the Tournament to it.
- **A Tournament is deleted** (§2.5): it's removed from every Registration. Registrations left empty are removed.
- **A Participant is removed or drops out:** that Tournament leaves the Registration, which is removed if it's left empty.

So every Participant in one of an Event's Tournaments has a Registration.

## 6. Pages and navigation

### 6.1 URLs

| URL                                               | Page                                                       |
| ------------------------------------------------- | ---------------------------------------------------------- |
| `/e/{event}`                                      | Event page (§6.2)                                          |
| `/e/{event}/manage`                               | Event dashboard (§6.3)                                     |
| `/e/{event}/{tournament}` and everything under it | The same pages as `/t/{tournament}/…`, including `/manage` |

- Tournament slugs are unique within their Event. `manage` is reserved.
- Standalone Tournaments stay at `/t/{tournament}`.

### 6.2 The Event page

From top to bottom:

1. **Header:** banner, name, dates, location, description and status.
2. **Tournaments:** a card for each Published Tournament, with Title, Format, status and number of Participants. While it's in Draft and has a start time, the card shows it (§2.6). While it's running, the card shows where it is, for example "Top 8 · 3 on now". Once it's Completed, the card shows its top 8 Placements.
3. **Players:** one row per Registration, with the Tournaments they entered. Only **Entry Names** are shown, never the Player's own name (for a self-registered Player that's their Discord display name): the row is labelled with the Entry Name of their first Tournament, and an entry under a different Entry Name says so. As results come in, each Tournament on the row shows that Participant's Placement, for example "Alex: 3rd in SF6, 9th in Tekken".
4. **Register:** one row per Tournament, with per-row **Enter**, **Rename**, **Drop** and **Check in**, for a signed-in Player. It's where the Player manages every entry they have in the Event ([registration spec](registration.md) §4.2, §5). It's shown while the Event's registration is open, and afterwards to a Player who has entries, because an entered row never disappears. It says the Event's limit on Tournaments per Player and how many are used, if there is one. It offers **Use this name for all my entries** ([registration spec](registration.md) §5.3). It links nowhere else to manage entries: no `/#entered` link.

It updates live from its Tournaments' live updates, a few seconds behind: each viewer waits a random moment before reading it again, so they don't all reload it at once.

### 6.3 The Event dashboard

Sections for **Settings** (§2.1), **Branding** (§2.2), **Registration** (one switch for the whole Event, [registration spec](registration.md) §3.2, and the maximum Tournaments per Player, §3.3), **Tournaments** (create, delete, and each one's status, linking to its `/manage`), **Staff** (§3) and **Players** (Registrations). Like Tournament setup, each section saves on its own and isn't live.

### 6.4 Navigation

- **A Tournament page inside an Event** uses the Event's branding. Its header links back to the Event ("FGC Monthly #12 › SF6"), and a **switcher** jumps to the Event's other Published Tournaments. Otherwise it's the same as a standalone Tournament page.
- **Staff:** the `/manage` navigation (UI core §4) has a **Tournament switcher** for staff with roles in more than one of the Event's Tournaments. It opens the same screen (Queue, Bracket, Participants, Setup) in the other Tournament.
- **Home:** a Published Event is **one card**, with its Published Tournaments nested inside. It's ordered with standalone Tournaments by when its first Tournament started, or by its start date while Upcoming. Its Tournaments aren't listed again on their own. It's listed while any of its Published Tournaments is, so an Event whose only Published Tournaments are Drafts more than 14 days past their start time leaves Home too (not My Tournaments). Standalone Tournaments that haven't started and whose start time is still ahead come first (UI core §4), and the cards of an Event's Tournaments show their start.
- **My Tournaments:** an Event where the User has an Event role shows as one card. A Tournament where they only have a Tournament role shows on its own, with the Event's name on it.

## 7. Placements across an Event

- Each Tournament's Placements work as in Tournament core §4.6. Nothing is combined across Tournaments.
- The Event page shows each Completed Tournament's top 8 (§6.2), and each Registration's Placements across the Event's Tournaments (§6.2).

## 8. Scheduling conflict resolver (settled so far)

It's a separate, larger feature with its own requirements session. Settled already:

- **Goal:** before the Tournaments start, find points where one Player would have to play Matches in two of the Event's Tournaments at the same time, so the Admins can change things before it happens.
- **Projection:** assumes the better Seed wins every Match.
- **It only suggests.** It never changes Seeds, times or anything else on its own.
- **A conflict is a warning.** It never blocks starting a Stage.
- Likely ingredients, to be decided there: Tournament start times, a number of setups per Tournament, how long a Match takes, re-projecting once Tournaments have started, live "busy" flags in the Match queue, and the Event-wide Match queue (§1).

## 9. What needs adding

- **Event:** the fields in §2, Published / Unpublished, and an optional link from each Tournament to its Event. Tournament slugs unique per Event, and among standalone Tournaments.
- **Event staff roles** (Event Admin, Event Organizer) and **Event Staff Invites**, and working out a User's effective role in a Tournament from both levels.
- **Registration:** Player, Event, and the Tournaments it covers through their Participants, kept in step by §5.3.
- **Image upload** for the banner and logo (§2.2, ADR-0006).
- A **banner** and a **logo** on the Event, each pointing to an uploaded image that is cleared if the image is deleted.
- **Reads:** the Event page (Tournaments, statuses, top 8s, Registrations with Placements), the Event dashboard, Home and My Tournaments with Event cards.
