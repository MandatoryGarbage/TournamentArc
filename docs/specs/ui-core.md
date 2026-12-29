# Spec: UI core

- **Status:** Draft
- **Date:** 2026-11-23
- **Vocabulary:** every capitalised term is defined in [`CONTEXT.md`](../../CONTEXT.md).
- **Builds on:** [Tournament core](tournament-core.md) (operations in §3, rules in §4), [ADR-0001 Tech stack](../decisions/0001-tech-stack.md), [ADR-0002 Pools are sections of one Bracket](../decisions/0002-pools-are-sections-of-one-bracket.md)

This spec covers the first user interface on top of the tournament core: an Admin sets up a standalone Tournament, Organizers run it, and anyone follows it live. It says what each screen must do and how it behaves. It doesn't pick components or layouts beyond what a requirement needs.

## 1. Scope

**In scope:** the whole loop for one standalone Tournament of about 15–30 Participants: sign-in, creating and setting up a Tournament, Staff Invites, running every Stage, and the public live pages.

**Deferred** (separate tickets; the requirements leave room for them):

| Item                                           | Notes                                                                                                                                                                       |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Events**                                     | See §9 and [events.md](events.md).                                                                                                                                          |
| Adding Participants in bulk (pasted list, CSV) | Comes with self-registration, when Players sign up themselves.                                                                                                              |
| Scheduling conflict resolver                   | Looks ahead and flags a Player who'd hold up more than one Tournament at once. Belongs with Events (§9).                                                                    |
| Live setup                                     | Setup screens updating live for every Admin. Long term.                                                                                                                     |
| Offline reporting beyond an open page          | Queued reports on an open page are specified in §6.9. The queue survives a reload (IndexedDB, §6.9). Still deferred: opening the app with no connection (a service worker). |
| Player page and "my next Match"                | Needs Players linked to Users.                                                                                                                                              |
| Assigning Organizers to Pools                  | v1 uses a Pool filter instead.                                                                                                                                              |
| Notifying Players when a Match is called       | Needs Players linked to Users.                                                                                                                                              |

## 2. Who uses what

| Who               | Signs in? | Main screens                                            | Main device                                      |
| ----------------- | --------- | ------------------------------------------------------- | ------------------------------------------------ |
| Spectator, Player | No        | Home, Tournament page, Stage and Pool pages             | Phone                                            |
| Organizer         | Yes       | Match queue, Bracket with the Match panel, Participants | Phone, or a laptop at the bracket table          |
| Admin             | Yes       | Everything an Organizer has, plus Setup                 | Desktop for setup, phone or laptop while running |

**Organizers' experience is the priority.** Every running screen (Match queue, Match panel, Participant panel) must be fully usable one-handed on a phone and at a laptop. Setup screens are desktop first but must still work on a tablet. Public pages are mobile first.

## 3. Sign-in and access

- **Sign-in** uses Better Auth with **Discord only** (ADR-0001). It's needed only to create a Tournament or to act as staff. Every public page works signed out.
- The header shows **Sign in** until the browser confirms who's signed in, then swaps it for the User's avatar and Sign out. It's never blank, even if the page's JavaScript doesn't run.
- **Any signed-in User** can create a Tournament and becomes its Admin.
- Opening a `/manage` page while signed out goes to Discord sign-in, then back to the page.
- A signed-in User who isn't staff of that Tournament gets a **404** on its `/manage` pages.
- An **Unpublished** Tournament's pages are a **404** for everyone who isn't its staff, so nobody learns it exists.

## 4. URLs and navigation

| URL                                   | Page                                                            |
| ------------------------------------- | --------------------------------------------------------------- |
| `/`                                   | Home                                                            |
| `/t/{tournament}`                     | Tournament page                                                 |
| `/t/{tournament}/{stage}`             | Stage page. For a Stage with one Pool, this is the Bracket.     |
| `/t/{tournament}/{stage}/{pool}`      | Pool page (its label, or else its number)                       |
| `/t/{tournament}/manage`              | Staff area: Setup (Admins), and the start screen while in Draft |
| `/t/{tournament}/manage/queue`        | Match queue, the start screen once Started                      |
| `/t/{tournament}/manage/bracket`      | Bracket with staff controls                                     |
| `/t/{tournament}/manage/participants` | Participants, with the Participant panel                        |
| `/invite/{token}`                     | Accepting a Staff Invite                                        |
| `/admin/take-down`                    | Take down page, for site admins only (404 for everyone else)    |

- **Take down page** (`/admin/take-down`, ADR-0005, ADR-0006): a site admin pastes a Tournament, Event or Image link, or a slug, sees what it is (whatever its Published state) and confirms. Everyone else, signed in or not, gets the normal 404. A site admin reaches it from `/account`. How the pasted text is read: `/t/{slug}` and any page under it is that Tournament; `/e/{event}` and its other pages (`manage`…) are the Event; `/e/{event}/{tournament}` and any page under it is that one Tournament inside the Event; `/img/{id}/{size}` is an Image; a bare slug may be a standalone Tournament, an Event or both, and every match is shown as its own card for the site admin to pick from. Full URLs count only on the site's own origin.
- **The Tournament slug** is suggested from its name. It's unique among standalone Tournaments, and the Admin can edit it only while the Tournament is Unpublished, so shared links never break.
- **Stage slugs** come from Stage names and are fixed when the Tournament starts.
- **Home** (`/`) lists Published Tournaments that are in progress or recent. **Published Tournaments that haven't started and whose start time is still ahead come first, soonest first, and their cards show it.** The rest are sorted by when they started; a Draft one whose start time has passed by that start time, and a Draft one with no start time by when it was created. A Draft one still not started 14 days after its start time leaves Home (a Completed one leaves 14 days after its last Match); it stays in My Tournaments, which never drops anything. A Draft with no start time is always listed. For a signed-in User, a "My Tournaments" list of everything they're staff on sits above it. For a signed-out visitor, a one-line banner sits at the top, above the list: what TournamentArc is and that the beta is invite-only (no request-access link). Signed-in Users don't see it. v1 has no search.
- **Staff navigation:** on a phone, a bottom tab bar in `/manage` with **Queue · Bracket · Participants · Setup**. Setup is shown to Admins only. On desktop, the same sections sit in a sidebar. A Started Tournament opens on Queue, and a Draft one opens on Setup. _Re-evaluate this navigation once there's user feedback._
- **Link previews:** every public page has Open Graph tags (Tournament and Stage name, Title, status and number of Participants), so links unfurl in Discord. Tournament, Stage and Pool pages also carry a generated **card** as `og:image` (1200 × 630, `twitter:card` is `summary_large_image`), with its width, height and alt text. The Event page keeps its plain banner ([events spec](events.md) §2.2).
  - **Card by status.** Tournament page, before it starts: name, Title, the start date and time if set (in the venue's time zone only) and the Participant count. Running: name, Title, the current Stage, the last three Completed Matches with Scores (a DQ shows as a DQ), and how many Participants are still in. Completed: name, Title and the top three Placements. A Stage page, or a Pool page, shows that Pool's (or the Stage's single Pool's) final Rounds as a mini Bracket with Entry Names and Scores: its last three Winners Bracket Rounds, its Losers Finals in Double Elimination, and Grand Finals when the Pool holds it. A slot nobody holds yet is blank, never projected. A Stage that hasn't started gets the Draft card with the Stage's name on it, and a Stage with several Pools (which has no one Pool to draw) a one-line summary.
  - **Branding.** A Tournament in an Event gets a card in the Event's main and accent colors, with its logo and a strip of its banner. A standalone one, or one in an Event with no Branding, uses TournamentArc's own styling.
  - **Address.** `/og/t/<tournament>[/<stage>[/<pool>]]`, or `/og/e/<event>/<tournament>[/<stage>[/<pool>]]` in an Event, read like the page itself for a signed-out visitor: **404** for anything Unpublished, deleted, taken down or not there. Nothing is stored: each image is drawn on request, from fonts bundled with the app (Noto Sans: Latin, Cyrillic, Greek, Vietnamese, and kana and common kanji; a character they lack, such as an emoji or Hangul, is drawn as "?"). Long names are cut with an ellipsis.
  - **Version and caching.** The `og:image` URL ends in `?v=<version>`, which changes whenever the picture would: it covers the status, Participant count, the highest Match `version` in scope, the Placements, the names drawn, and the Event's colors and image ids. Discord caches by URL, so a new version unfurls afresh. The current version is served `Cache-Control: public, max-age=31536000, immutable`. Nothing is stored, so an older version (or none) can't draw the older picture: it still answers, drawn from the Tournament as it is now with `max-age=300`, while copies already cached elsewhere stay as they were.
- **Theme:** light and dark, following the system setting. Both are tested.

## 5. Setting up a Tournament (Admin)

### 5.1 Creating it

Name, slug, Title (type to search the list of Titles and pick one), Format, and Grand Finals Reset (on by default, shown only for Double Elimination). An optional **start date and time** (below). A new Tournament starts Unpublished and opens on the setup dashboard.

**Start date and time.** Stored as a UTC instant plus the **venue's IANA time zone**, and entered as the wall-clock time at the venue.

- A **standalone Tournament** picks a date, a time and a time zone, which starts as the browser's. The zone is validated against the zones the runtime supports.
- A **Tournament in an Event** picks a date and time only: its zone is the Event's ([events spec](events.md) §2.6), and the picker is limited to the Event's dates in that zone. If the Event has no time zone yet, the control says to set one in the Event's Settings first.
- It can be set, changed and cleared in Setup while the Tournament is in Draft. Once it has started, its first Stage's `startedAt` is what pages show as when it started, and the scheduled time is no longer shown.
- It's shown in the **venue's time zone** ("Sat, Mar 14 · 7:00 PM EST") with the **viewer's own time** beside it when their zone differs ("4:00 PM your time"). One formatter does it everywhere: the Tournament page header, the Event page's Tournament list, Home and My Tournaments cards, and the text Open Graph description (venue time only). The viewer's zone is only known in the browser, so the server renders venue time and the local time is added after mount, which keeps hydration consistent.
- Out of scope: end times or durations, per-Stage or per-Match schedules, calendar export and reminders.

**Adding a Title.** A **site admin** who types a name that no Title matches is offered **Add "…" as a new Title**, which adds it and picks it. Site admins are the Discord users listed in `SITE_ADMIN_DISCORD_IDS` (Discord is the only way to sign in). Anyone else sees "No Title matches. Ask a site admin to add it." Matching ignores case, Latin accents, spaces and punctuation (but not symbols like the + in "C++"), so "tekken8" finds "Tekken 8" and is never offered as new. The server applies the same rule, one add at a time so two admins can't add near-duplicates together, and refuses a near-duplicate, pointing at the existing Title. Review queues and merging Titles are not built: a misspelled Title that was added can be fixed in the database.

### 5.2 The setup dashboard

Setup isn't linear. Participants arrive until the deadline and Admins work in different orders, so it's **not a wizard**. It's one dashboard with sections for **Settings, Participants, Stages, Seeds, Staff and Projected Bracket**, and a **readiness checklist** that's always visible, for example:

> 24 Participants ✓ · Stages valid ✓ · 1 warning ⚠ · Seeds complete ✓ · **Start Stage 1**

- The checklist re-runs the Stage checks (core §4.1) after every change to Participants, Stages, Seeds or Format.
- **Settings** are name, slug, Title, Format, **Start date and time** (§5.1, Draft only), **Name Rounds from** (next to Format), **Round names** (a field per Round of the current Bracket, with the generated name as placeholder and a Reset per Round) and Grand Finals Reset. They lock once Stage 1 starts, except Name Rounds from and Round names: they're display only, so it can be changed at any time, and live pages pick up the change (§8).
- **Blocking problems** are red and disable Start. **Warnings** are amber and are accepted at Start (§5.8).
- **Saving:** each section saves on its own. Last save wins: there's no setup version in v1. After each save the section reloads the saved state from the server. Setup screens don't update live.
- **Delete Tournament** is a control at the bottom of the dashboard, for Admins. It works from **any state**: Published or not, Draft, in progress or Completed, with no need to Unpublish first. A Tournament in **Draft** needs only a simple confirm. One that is **in progress or Completed** needs the Admin to **type its name**, and the dialog spells out what's lost (its Matches, results and Participants), that the slug stays reserved, and that it can't be undone from the app. The Admin then lands on `/`.
  - It's a **soft delete**: the row stays, marked deleted, and the Tournament is treated as **not existing** everywhere. It drops off My Tournaments and the home list, and its public and `/manage` pages are a 404 for everyone, its staff included. Its Staff Invites stop working. Every staff-only operation on it is refused like one on a Tournament that doesn't exist (core §3).
  - Its **slug stays reserved**, so no new Tournament can take it and a restore never collides.
  - There's **no undelete in the UI**. During the beta a deleted Tournament is restored by hand in the database, by clearing its `deletedAt`.

### 5.3 Publishing

- A **Publish** toggle on the dashboard. An Admin can **Unpublish from any state**: Draft, in progress or Completed. Starting Stage 1 publishes the Tournament automatically.
- **Unpublishing** hides the Tournament from the public, the homepage and its Event page (its staff still see it), and closes registration. **Publishing it again restores it** with all its data intact. Unpublishing a Tournament in Draft just happens. For one that's in progress or Completed, a **warning dialog** says it will be hidden from the public and that registration closes. **Unpublishing only hides**: it never pauses results. Staff keep reporting, correcting and DQing in a Started Tournament that's Unpublished, whether it was Unpublished on its own or through its Event, and a Queued report (§6.9) is sent as usual.
- A Tournament in an Event is Published or Unpublished with its Event too (events spec §2.3), but can also be Published or Unpublished on its own. A deleted Tournament can't be published: it isn't found.

### 5.4 Participants

- Added **one at a time, in one step**: type a name, and type-ahead offers existing Players **not linked to a User** (only Players an Admin typed in; a User's own Player never appears, and the server refuses its id too). **Picking a result adds the Participant immediately**, whether an existing Player or "Create new Player", with the Player's name as the Entry Name. The Entry Name can be edited afterwards on the Participant's row.
- **Keyboard:** ↑/↓ move through the results, starting on an exact (case-insensitive) name match, otherwise on "Create new Player". Enter adds the highlighted result. After an add the input clears and keeps focus. The field follows the combobox ARIA pattern.
- A Player who's already a Participant is shown disabled with that label, and can't be picked or highlighted.
- While saving the panel shows "Saving…". A failed add keeps the typed name and offers Retry. The new Participant appears, briefly highlighted, once the server confirms.
- Adding a Player who's already a Participant is refused with that reason.
- Entry Names can be edited and Participants removed while the Tournament is in Draft.

### 5.5 Stages

For each Stage: name, Cut, number of Pools, default First To, and First To overrides as "Top N → First To M".

As the Admin edits, the editor shows:

- **Suggested Cuts:** the valid Cuts for the current number of Participants and Format, offered as a choice instead of a free number. In Double Elimination these are written as Winners + Losers, for example "Top 48 (16 + 32)".
- **Qualifiers per Pool** on each side (Winners Bracket and Losers Bracket), worked out from the Cut and the number of Pools.
- **Which Rounds each override covers**, for example "Top 3: Winners Finals, Losers Finals, Grand Finals".
- **Problems inline**, next to the field they concern: blocking ones in red and warnings in amber, using the engine's own reasons (the problems and warnings in `StagesBlockedError`).

### 5.6 Seeds

- A list of Participants in Seed order. Drag to reorder, or type a Seed number to move someone.
- **Shuffle** gives a random order.
- **Next to every Participant, the Pool they'll land in at Stage 1**, updating as Seeds change. Moving someone to another Pool means changing their Seed (core §3.1).

### 5.7 Staff and Staff Invites

- A staff list with each User's role. An Admin can change a role or remove someone, but never the last Admin.
- **Create invite** for a role (Admin or Organizer) gives a link to copy into Discord. Each link works once, expires after 7 days, and can be revoked. Pending invites are listed with when they expire.
- Opening an invite asks the person to sign in with Discord, then gives them the role and takes them to `/manage`. An invite that's been used, has expired or was revoked says so.
- Staff can be changed at any time, including while the Tournament runs (core §3.1).

### 5.8 The Projected Bracket and starting

- **Projected Bracket** draws the Bracket from the current Participants, Seeds and Stages using the same Bracket component as the public pages (§7), including Pools and Byes. With **Show projected results** on (§7.3), it fills every later slot through Grand Finals and shows the projected Tournament winner.
- **Start Stage 1** sits at the bottom of the checklist. It's disabled while anything blocks. If there are warnings, the confirmation lists them for the Admin to accept (`acceptWarnings`). It also says that starting locks the Participants, Seeds and Stages.
- **Later Stages:** each Stage's Start button is on the staff area's Bracket view for that Stage. It becomes available live as soon as the previous Stage completes. Organizers see the Stage's status but don't get the button.
- **Recording a result starts a Stage** that hasn't started (core §4.2): its Matches that would be Ready are listed in the Match queue and tappable in the staff Bracket section and round robin Pool, for Admins and Organizers. Reporting one asks first, then starts the Stage and records the result. A Stage that can't start this way says why instead.

## 6. Running a Stage (Organizer)

### 6.1 The Match queue

- It shows the **Match queue**: In Progress Matches first, each with how long since it was called, then Ready Matches, **earliest Round first**. Pending and Completed Matches aren't shown.
- A **Pool filter**, remembered on each device, so a pool runner sets it once.
- **Reporting inline:** tapping a row expands it into the Score input (§6.3). Submitting collapses it and keeps the scroll position. The Score can be typed on a keyboard (§6.3), and focus starts in the Score input when the row expands. Matches that become Ready slide in, marked "new". This supports how Organizers actually work: they call several Matches out loud and then enter the Scores in a batch.
- Each row also has **Call** / **Uncall** and a way to open the full Match panel.

### 6.2 Calling

**Call Match is optional.** Reporting works from Ready or In Progress. Calling is one tap. It shows the Match as "on now" on the public Bracket and starts the timer in the queue. It doesn't notify anyone in v1.

### 6.3 Entering a Score

- **Under each Participant's Entry Name, a row of Game buttons from 0 to First To.** The selected one shows as pressed. The Entry Names are labels, not buttons: the winner is whichever side has First To Games.
- **Tapping First To on one side fills an empty other side with 0**, so a sweep (2–0, 3–0) is one tap and any other Score two. Games already entered are never thrown away: a loser's count on the other side stays, and only an other side that also had First To falls back to 0, since only one side can win. Tapping a lower number just sets that side's Games.
- **Nothing submits until Submit is tapped**, so a mis-tap never records a wrong Score.
- A Score that isn't valid (the winner must have exactly First To Games and the loser fewer) **can't be submitted**, so 2–1 in a First To 3 is refused. The First To is shown on the input.
- The same input is used to report and to correct.
- **Keyboard entry** (a laptop at the bracket table): **type the Score in order, then Enter.** It works in the Score input of the Match panel (§6.4, corrections included) and of an expanded Match queue row (§6.1), whenever focus is inside that input. Focus starts there when it opens, so no click is needed first. Keys never act page-wide, and never while focus is in a text field; keys with Ctrl, Alt or Meta are left alone.
  - **Digits fill the sides in order:** the first sets the top Participant's Games, the second the bottom's, a third starts again at the top. Main-row and numpad digits both work. The rules are those of tapping: a digit equal to First To fills an empty other side with 0, so `3`, Enter is a 3–0 sweep and `0`, `3`, Enter is 0–3. A digit higher than First To is ignored. Typing never submits.
  - **The side the next digit goes to is highlighted** (with a "next" marker, not by color alone) and announced to screen readers.
  - **Backspace steps back:** it clears the side last typed (a sweep's filled 0 with it) and makes it next again.
  - **Enter submits** when the Score is valid, exactly like Submit; when it isn't, nothing happens. In a correction, **Enter always opens the correction preview (§6.5) first**, even when the winner stays the same, and never saves directly; only Confirm saves. (The correction button itself is unchanged: it saves a Score-only correction straight away.) The same holds when a Score is typed for a Match that turns out to be already reported (§6.7).
  - **No other keys:** Call, Uncall and DQ stay clicks. Esc closes the panel as before. Tapping works as ever and can be mixed with typing.
  - **Discovery:** one quiet hint line under the Score input ("Type the Score: 3 then 1, Enter to report") from 768px up, hidden on a phone.

### 6.4 The Match panel

Opens from the queue or by tapping a Match on the Bracket (in `/manage`, and on the public pages for signed-in staff). It shows both Participants, their Seeds, status, First To and the current result, plus the actions the Match's status allows:

- **Ready / In Progress:** Call or Uncall, report a Score (typed on a keyboard or tapped, §6.3), and **DQ [Entry Name]** for either Participant, each needing one confirmation.
- **Completed:** **Correct result** (§6.5).
- Tapping a Participant's name opens their **Participant panel** (§6.6).

**Sheet or dialog.** Under 768px (a phone) the panel is a **bottom sheet**. From 768px up (a laptop at the bracket table) it's a **centered dialog**: a dimmed backdrop, scrolling inside when it's tall, and actions aligned right. The contents are the same either way, and resizing the window while it's open keeps what's been entered. Esc, the backdrop and ✕ close it, focus stays inside while it's open and goes back to what opened it. The Participant panel (§6.6) works the same way.

On desktop, a Participant's name **replaces** the Match in the same dialog, with **Back** returning to the Match as it was left (an entered Score included): only one dialog at a time. On a phone the Match sheet closes and the Participant's opens.

Inline reporting in a Match queue row (§6.1) stays inline.

### 6.5 Corrections

- **The winner stays the same:** saved straight away, with no preview, when the correction button is used. Enter on the keyboard (§6.3) always opens the preview first, even here: it says the winner stays the same, that no later Match is cleared, and its Confirm button reads "Confirm: save the new Score". So a keyboard correction is never saved without a second confirm.
- **The winner changes** (button or Enter): the **correction preview** lists every Match that will be cleared, with its current result. The Organizer confirms or cancels. The preview leads with the new winner in large type, shows what the result was before, and names the winner on the Confirm button.
- **If the list changed** between the preview and the confirm (`WinnerChangeNotConfirmedError`), the preview is shown again with the new list.
- **A later Stage has already started:** the winner can't be changed, and the panel says why. A Score-only correction is still allowed.
- **Undoing a DQ in a Match** is a correction: the Organizer turns it into a played result or DQs the other Participant (core §4.4).

### 6.6 DQ from the Tournament

- On the **Participant panel**, opened from Participants or from a name in a Match panel. It's never next to the DQ-in-a-Match buttons. Like the Match panel it's a bottom sheet on a phone and a centered dialog from 768px up (§6.4); opened from a Match panel on desktop, it shows in that same dialog, with Back to the Match.
- It has a **stronger confirmation** that spells out the effect: "Ends their current Match and every later Match as a DQ".
- **Undo** is on the same panel. It shows its own preview of what will be cleared, which works like a correction preview, including the Stage boundary.

### 6.7 When another Organizer gets there first

- Staff screens update live (§8), so an open Match panel or expanded queue row can change while it's in use.
- If that Match changes, the panel shows a notice, for example **"This Match was just reported: 2–0 to [Entry Name]"**. It keeps what the Organizer entered and turns the action into **"Correct instead?"**, which they have to choose on purpose, or they can cancel.
- The server's stale-version check (`StaleMatchVersionError`) is the safety net. If it rejects a save, the UI behaves exactly the same way. Nothing is ever overwritten silently.

### 6.8 A poor connection

- A save shows **"Saving…"** on its row or panel. **Nothing is shown as confirmed until the server confirms it.** A Queued report (§6.9) is the one exception, and it is always drawn as Provisional.
- On failure or timeout, what was entered is kept and a **Retry** is offered.
- The Live indicator (§8) shows when the device is offline.
- While the device is offline or the Live indicator says "Reconnecting…", a result or DQ in a Match is **queued** instead (§6.9).

### 6.9 Offline reporting

A Tournament reset (tournament-core §4.7) discards every Queued report entered before it, with a message that stays until dismissed; none is sent.

Reporting a result or a DQ in a Match keeps working when the connection drops on a page that's already open. Nothing else does: corrections, DQ from the Tournament, calling Matches and all setup stay online-only. Opening or reloading the app with no connection is not supported. The queue is also saved on the device (see **Saved on this device**), so a reload, or the browser's offline page after a refresh that failed mid-flight, doesn't lose it. A "leave this page?" warning shows while the queue isn't empty.

**Entering reports**

- When the Live indicator shows offline or "Reconnecting…", the report is queued at once and the button reads **"Queue report"**. Otherwise the save is tried against the server and falls back to the queue on a network failure or timeout. A server rejection (invalid Score, Match not Ready, stale version) is shown at once and is never queued.
- While the queue isn't empty, every report goes through it and is sent in order, even if the connection looks fine.
- **Reports can chain.** The page runs the bracket engine on the queue, so a Queued report advances its winner and the next Match becomes Ready and reportable. The chain ends at the end of the current Stage (starting the next Stage needs the server): once its Pools are complete the page says "Next Stage starts once you're back online".
- **Provisional state.** Results and Match slots that come from Queued reports are drawn in a distinct style with a "Not sent" badge, in the Match queue, the Bracket and the Match panel. Pool completion is provisional too. Qualifier slots and Placements are not drawn from Queued reports. Only confirmed state is shown to anyone else.
- **Editing** a Queued report reuses the correction rules locally. If the winner changes, a preview lists the Queued reports that depend on it and will be cleared. **Discard** removes a report together with the reports that depend on it, after a confirm that lists them. Results already confirmed by the server can only be changed online (§6.5).

**State on the page**

- A provider in the `manage` layout holds a snapshot of the full started Bracket and the queue. The Match queue, the staff Bracket and the Match panel all read from it. The snapshot is fetched on entering `manage` and replaced on every resync (§8).
- Live events that arrive while the queue isn't empty are applied to the snapshot (highest `version` wins) and the queue is projected again on top. A Queued report that no longer fits (its Match changed, or has different Participants) becomes a Conflict at once, with the notice from §6.7.

**Sending**

- Sending starts when the Live indicator reconnects or the browser fires `online`, with a retry on a backoff timer as a fallback.
- Reports are sent **one at a time, in the order they were entered**. Each uses the Match `version` from the previous server response, not the version first seen.
- A report is only sent if the Match on the server still has the same two Participants as when it was queued.
- If the server's result already equals the Queued one (including a response lost in transit), the report counts as sent.
- **Any other rejection** (stale version, invalid Score, Match not Ready, Stage changed) makes the report a **Conflict**, with the server's message as the reason. The reports that depend on it are held as "Blocked by a conflict". Independent reports keep being sent.
- The Organizer resolves a Conflict with **Correct instead?** (a normal correction, with its preview) or **Discard**, one report at a time. The held reports are then checked again against fresh server state: those still valid are sent, the rest become Conflicts of their own.
- If the sign-in has expired the queue **pauses** ("Sign in again to send N reports") and resumes after an in-page sign-in that doesn't leave the page.
- **The queue belongs to the User who entered its reports.** The provider records the signed-in User's id when it mounts, with the queue (in memory and in the saved copy). Before a paused queue resumes (when the sign-in popup closes, the page regains focus, the Organizer says they've signed in, or they choose Send now), the page asks the server who is signed in. The same User resumes as above. A different User keeps the queue paused and the chip reads **"Signed in as someone else. Sign in as [Organizer's name] to send N reports."** Nothing is sent as the other User. If that User signs out and the Organizer signs in, the queue resumes. If nobody is signed in, or the check can't be made, the queue stays paused with the usual "Sign in again" text. The check never navigates, so the queue stays on the page. The saved queue follows the same rule: it is only ever loaded by the User who entered it.
- If the User's access was removed, the reports show as **Not allowed** until discarded.

**Saved on this device**

- **Saved on every change.** The reports not yet confirmed, and the id and name of the User who entered them, are written to the browser's IndexedDB, one record per Tournament and User. Nothing else is stored, and no service worker is involved.
- **Restored only for its owner.** When a `manage` page mounts for a started Tournament, it loads the queue saved for the signed-in User. A queue saved by another User isn't loaded or shown and stays stored; it comes back when its owner opens the page. Reports that were mid-send come back as Queued, and the lost-response check above settles any that had in fact been saved.
- **Checked again on restore.** A restored queue is projected over the fresh snapshot with the rules above, so reports that no longer fit become Conflicts, as they do for live events. If the connection is up, it is then sent.
- **Signing out** with reports not sent asks first: **"N reports not sent. They'll be kept on this device for [name]."** The queue stays stored, and the same User gets it back after signing in again.
- **Cleared** when the queue is empty (everything sent or discarded), and when the Tournament is not found (it was deleted, or the User can no longer see it).
- If IndexedDB isn't available, or a write fails, reporting carries on and the queue lives in the page's memory only.

**The queue list**

- A **counter chip** ("5 not sent") beside the Live indicator on every `manage` screen opens the list in a centered dialog on desktop and a bottom sheet on a phone (§6.4).
- Each report shows its status (Queued, Sending, Sent, Conflict, Blocked by a conflict, Not allowed) and offers Edit, Discard, Correct instead and **Send now** where they apply.
- When the queue empties, a toast ("5 reports sent") shows and changed Matches flash as usual (§8).

## 7. Viewing the Bracket

### 7.1 The Tournament page

- **Header:** name, Title, Format and status, and while it's in Draft its start date and time, if it has one (§5.1).
- **Stage tabs.** A Stage with several Pools shows a **grid of Pools**, each with its progress and Qualifiers so far. A Stage with one Pool shows its Bracket directly.
- **Placements** fill in live as people are knocked out, labelled "so far" until the Tournament is Completed. Shared Placements are shown as shared (core §4.6).
- **A Published Tournament in Draft** shows the Participant list in Seed order and the **Projected Bracket**, marked "Projected, may change". It updates live when Participants register, drop out, or are added, removed or renamed ([registration spec](registration.md) §8), but not for other setup changes, because setup publishes no events.

### 7.2 Pool and Stage pages

- A Pool page draws that Pool's section of the Bracket, Winners Bracket and Losers Bracket.
- **It ends in Qualifier slots**, for example "→ Top 8 (Winners Bracket)", filled in as each Qualifier becomes known. That explains why a Pool looks unfinished (ADR-0002) and shows where each Qualifier goes next. Later Rounds are never drawn as empty Matches.

### 7.3 Drawing the Bracket

- **Two views:** the **Bracket**, which is the default on every device and scrolls and zooms on a phone, and a **Round-by-Round** view: one Round at a time as a list, swiped left and right, with tabs for the Winners Bracket and Losers Bracket. The choice is remembered on the device.
- **Each Match shows:** Entry Names, Seeds, Score, its status ("on now" when In Progress) and the winner.
- **Byes aren't drawn as Matches.** A Participant with a Bye is drawn feeding straight into their next Match. So is a vacant Bracket Seed after round robin Pools ([round robin spec](round-robin.md) §2.5): nobody holds it, and the Participant who would have faced it moves on.
- **After round robin Pools,** the Bracket shows each Qualifier's Bracket Seed next to their Entry Name, and before every Pool is complete it's drawn with the Qualifiers projected from the Standings, marked "Projected, may change" ([round robin spec](round-robin.md) §2.6, §6).
- **Round names:** every screen names a Round the same way (the Bracket's column headings, the Match queue, the Match and Participant panels, the correction preview and the First To override text), from one function in the bracket engine. Rounds from the Tournament's **Name Rounds from** setting (Top 8 by default, or Top 16, Top 32 or Off) are named by how many Participants are left when they start, on a full Bracket: Double Elimination has Winners Top 16, Winners Semis, Winners Finals, Losers Top 16, Losers Top 12, Losers Top 8, Losers Quarters, Losers Semis, Losers Finals; Single Elimination has Top 16, Quarters, Semis, Finals. Earlier Rounds are numbered: "Round 2" and "Losers Round 3" in labels, "Round 3" under the Losers Bracket's column heading. Grand Finals and Grand Finals Reset are always named. A custom Round name (Settings) replaces any of these, in every place.
- **Grand Finals Reset:** while Reset is on but not yet needed, a faded "Reset (if needed)" slot. It disappears if the Winners Bracket Participant wins Grand Finals.
- **Show projected results:** a checkbox next to the view toggle on every Bracket (public pages and the staff area, Draft and running, both views, whole Bracket or one Pool). It's off on every load and never remembered. When on, every slot not decided yet is filled by assuming the higher Seed wins every remaining Match, starting from the real results so far (`projectRemaining` in the bracket engine): Ready and In Progress Matches project the higher Seed, winners and losers follow the Bracket's paths through Qualifier slots and later Stages, and a Participant DQ'd from the Tournament is projected to lose. Grand Finals Reset is drawn only when it's projected (the Losers Bracket Participant is the higher Seed and Reset is on), in place of the "Reset (if needed)" slot. The **Tournament winner** is drawn after the deciding Match ("Projected winner"). Projected entries are italic and muted in a dashed box, with no Score, a "projected winner" marker on the Seed expected to win, and a legend beside the checkbox; they're never confused with reported or provisional results. When off, the Bracket is drawn exactly as without it. Live updates recompute the projection.
- **DQs:** a Match decided by a DQ shows **"DQ"** in place of the DQ'd Participant's Score, with the winner marked. A Participant DQ'd from the Tournament has a **"DQ'd"** tag wherever their Entry Name appears.

## 8. Live updates

- Every Bracket, Match queue and Placements view updates live, signed in or not, from the Tournament's room (core §3.4). A client keeps whichever copy of a Match has the highest `version`.
- **A changed Match flashes briefly**, including Matches cleared by a correction.
- **A Live indicator** on every live page. When the connection drops, it shows "Reconnecting…". On reconnecting, the page **refetches its full state**, because events sent while offline are lost. On a staff screen with Queued reports the refetch replaces the snapshot, and the queue is sent and projected on top of it (§6.9).
- **Name Rounds from or a Round name changed:** the Round names update.
- **Stage started:** a toast, and its Matches appear. **Stage, Pool or Tournament completed:** the matching status, Qualifier slots and Placements update. **Stage, Pool or Tournament reopened** (a correction undid its completion): it goes back to Started, with no reload.
- Setup screens aren't live in v1 (§5.2).

## 9. Later: Events

Events aren't built in v1. These decisions are settled so v1 doesn't get in their way. The full requirements are in [events.md](events.md).

- An **Event** is a collection of Tournaments, for example a monthly with five or six Tournaments. Many Tournaments stay standalone.
- **URLs:** standalone Tournaments stay at `/t/{tournament}`. Tournaments in an Event are at `/e/{event}/{tournament}`, with slugs unique within the Event. The Event page is `/e/{event}`.
- A Tournament is in an Event only if it was **created there**, and it never moves out of it.
- **Registration:** a Player registers once for the Event and picks which Tournaments to enter, becoming one Participant in each, with its own Seed and Entry Name.
- **Staff:** an Event has Admins who are Admins of every Tournament in it. Each Tournament can also have staff of its own, so one person can run one game without managing the rest.
- The **scheduling conflict resolver** belongs here: it flags a Player whose Matches in different Tournaments of the same Event would hold each other up.

## 10. What the core needs to add

The UI needs these, and the tournament core doesn't have them yet:

- **Tournament:** a slug, and Published / Unpublished (with the rules in §5.3).
- **Staff Invite:** stored with its role, token, expiry, and whether it's been used or revoked. Operations to create it, revoke it and accept it.
- **Better Auth** wired to the `User` model, with Discord.
- **Reads:**
  - the Tournament page (Stages, Pools, Matches, Participants and Placements so far);
  - the Match queue, with a Pool filter;
  - Player type-ahead by name;
  - the list for the home page;
  - "My Tournaments";
  - the Titles list.
- **Seeded Titles.**
- A way to show "Saving…" and then a confirmation for every running operation. The typed errors in `apps/web/src/server/errors.ts` already give the UI what it needs to explain problems.
