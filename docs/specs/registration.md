# Spec: Self-registration and check-in

- **Status:** Accepted
- **Date:** 2026-12-07
- **Vocabulary:** every capitalised term is defined in [`CONTEXT.md`](../../CONTEXT.md).
- **Builds on:** [Tournament core](tournament-core.md), [UI core](ui-core.md), [Events](events.md) (this spec fills in the "Registration and check-in" item that spec defers, and its §5), [ADR-0005 Open beta](../decisions/0005-open-beta.md)
- **Release:** v0.2.0, the open beta. Built after Events.

Until now, every Participant was added by an Admin typing a name. This spec lets Players enter Tournaments and Events themselves, and lets a Tournament confirm who actually turned up before it starts. It works for standalone Tournaments and for Tournaments in an Event.

## 1. Scope

**In scope:** linking a User to their own Player, opening and closing registration, registering, the per-Event limit on Tournaments per Player, managing entries (rename, drop, check in) from the Event page, the Tournament page and the home "Entered" section, check-in, and where Players see their entries.

**Deferred:**

| Item                                                                                   | Notes                                                                                                                                                                           |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Caps and waitlists**                                                                 | No limit on how many Participants can register for a Tournament. If such a cap comes later, a waitlist comes with it. (The Event's limit on Tournaments per Player is in §3.3.) |
| **Schedule-clash detection, per-Player exceptions to the limit, limits across Events** | Not part of the limit in §3.3.                                                                                                                                                  |
| **Claiming a Player**                                                                  | A User taking over a Player an Admin typed in earlier, with its history. Until then a duplicate is removed by the Admin (#263).                                                 |
| **Scheduled opening and closing**                                                      | Builds on Tournament start times (#75), which exist now. Until it is built, registration and check-in are opened and closed by hand.                                            |
| **Approval**                                                                           | Registering never waits for an Admin.                                                                                                                                           |
| **Event-wide check-in**                                                                | Check-in is per Tournament, because an Event's Tournaments start at different times.                                                                                            |
| **Entry fees**                                                                         | As in the events spec. They will limit when a Player can drop out.                                                                                                              |
| **Adding Participants in bulk**                                                        | #69. Separate from self-registration.                                                                                                                                           |

## 2. A User's Player

- Registering needs a signed-in User. Signed-out visitors who press **Register** go through Discord sign-in and come back to the same page.
- A User has **at most one Player linked to them**. Their first registration creates it, named after their Discord display name, and links it. Later registrations reuse it.
- **An Admin can't add a User's Player.** Add Participant's search leaves out Players linked to a User, and the server refuses such a Player's id like one that doesn't exist, so a User's Discord name is never listed to Admins. A User enters only by registering. An Admin who adds by hand someone who also has an account creates a separate, Admin-typed Player for them; managing those duplicates is #263.
- Players an Admin creates by typing a name stay unlinked. If that Player is the same person who later registers, there are two Players. The Admin removes the one they don't want (claiming is deferred, §1).
- If a User's account is deleted (on request during the beta, ADR-0005), their Player stays, because Brackets can't lose people, but it's unlinked.

## 3. Opening and closing registration

### 3.1 Standalone Tournaments

- **Registration** is a toggle on the setup dashboard (UI core §5.2), next to Publish. It's **closed** by default.
- An Admin can open it only while the Tournament is **Published** and in **Draft**. Unpublishing closes it.
- Starting Stage 1 **closes it for good**, because the Participants are locked (Tournament core §4.2).
- An Admin can close it and open it again any time before that, except while check-in is open: **opening check-in closes registration** (§6.1).

### 3.2 Tournaments in an Event

- Registration is **one switch for the whole Event**, on the Event dashboard, opened by an Event Admin. The Event must be Published.
- While it's open, Players can register for any of the Event's **Published Tournaments still in Draft**. A Tournament drops out of registration on its own while its check-in is open (§6.1), and for good once it starts; the others stay open.
- A Tournament in an Event has no registration toggle of its own.

### 3.3 No approval, and one cap

- Registering creates the Participant at once. An Admin can remove it like any other Participant (UI core §5.4).
- **Participants per Tournament are uncapped** (§1).
- **Maximum Tournaments per Player** is an optional setting of an Event: a whole number of at least 1, empty meaning no limit (the default). An Event Admin sets it when creating the Event and in the Event dashboard's Registration section, next to the registration switch ([events spec](events.md) §2.1, §6.3). It limits how many of that Event's Tournaments one Player can be entered in, for example 3 of 11, to keep scheduling workable. It doesn't apply to standalone Tournaments.
- **What counts:** every entry the Player holds in the Event's Tournaments, including entries an Admin added for that same Player (UI core §5.4). This includes Tournaments that have started or Completed: the limit exists to stop a Player holding up too many brackets at once, so a place is only freed by dropping (while the Tournament is in Draft) or by the Tournament being deleted.
- **The server enforces it**, not only the page. A Player can't end up entered in more Tournaments of the Event than the maximum, and two requests arriving at once can't both get past it. The refused request says why.
- **Dropping an entry frees a place.** Deleting a Tournament lowers the Player's count, and nobody is ever removed because of that.
- **Staff can go over it.** An Admin can add a Participant by hand even when that Player is at or over the limit. The Add Participant screen shows a warning naming how many of the Event's Tournaments that Player is already in. Because an Admin-typed Player is separate from a User's own Player (§2), the warning only counts entries of the Player actually being added.
- **Lowering the limit removes nobody.** A Player who's already over it keeps every entry but can't add more until they drop below it. When the Admin saves, the page tells them how many Players are over the new limit.
- **The limit and check-in:** it counts entries, not checked-in entries.

## 4. Registering

### 4.1 Standalone Tournament

- The public Tournament page shows a **Register** button while registration is open, and "Registration closed" otherwise (nothing at all once Stage 1 has started).
- Registering asks for an **Entry Name**, defaulting to the Player's name, and creates a Participant for the User's Player.
- The new Participant gets the **next Seed after the current last one**, so it joins at the bottom. The Admin seeds as usual (UI core §5.6). The Projected Bracket updates.
- If the User's Player is already a Participant, the button becomes **Entered** with a link to manage the entry (§5).
- Standalone Tournaments have **no Registration**. Registering creates a Participant, nothing more.

### 4.2 Event

- The Event page's **Register** section (events spec §6.2) has **one row per Tournament** of the Event (§5). **Enter** on a row asks for an Entry Name (§5.3) and creates the Participant for that Tournament. There's no ticking several Tournaments and submitting them together: each Enter is its own action.
- The first Enter creates the Player's **Registration** for the Event, and later ones add to it (events spec §5.1). Each new Participant joins at the bottom of the Seeds, as in §4.1.
- When the Event has a maximum Tournaments per Player (§3.3), the section says so ("Enter up to 3 Tournaments") and shows how many are used ("2 of 3 used"). At the limit, the rows that could otherwise be entered stay visible, with Enter unavailable and the reason in text. Dropping a Tournament frees a place.
- Coming back to the section later shows every row again, entered ones included, whether or not registration is still open.

## 5. Managing entries

### 5.1 Where

- **The Event page** manages every entry the Player has in that Event, in its Register section (§4.2).
- **The Tournament page**, standalone or inside an Event, manages that Tournament's entry (§4.1).
- **The home "Entered" section** (§7) stays the overview across Events and standalone Tournaments, and keeps its own actions.
- The three places show the same **entry row** and behave the same. The Event and Tournament pages never link to `/#entered`: the actions are on the page itself.

### 5.2 The entry row

- A Tournament appears as **one row**, with the Tournament's name and status and, once entered, the Entry Name.
- The row's actions are **Enter**, **Rename**, **Drop** and **Check in**, each acting on that one Tournament. There's no batch.
- **An entered row never disappears**, whatever the state of registration or of the Tournament.
- A row whose action isn't available **says why in text** ("Registration closed", "Check-in is open, registration is closed", "Started", "You've reached the limit of 3 Tournaments"), rather than hiding the action silently.
- **A started Tournament is read-only**: the row shows the entry and its result so far, with no actions. After Stage 1 starts, only an Organizer's DQ from the Tournament applies (Tournament core §4.2).

State of a row, by the Tournament's state and whether the Player is entered:

| Tournament state                                   | Not entered                                                       | Entered                                                                                                         |
| -------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Registration open** (Draft)                      | **Enter**, unless at the limit (§3.3), when it says why.          | **Rename**, **Drop**. No Check in, because check-in isn't open.                                                 |
| **Registration closed** (Draft, check-in not open) | No actions. Says "Registration closed".                           | **Rename**, **Drop**. The Drop confirmation says they can't re-enter (§5.4).                                    |
| **Check-in open** (Draft)                          | No actions. Says registration is closed because check-in is open. | **Check in** (or "Checked in" once done), **Rename**, **Drop**. The Drop confirmation says they can't re-enter. |
| **Started** (Stage 1 started or later)             | No actions. Says "Started".                                       | Read-only: Entry Name and result, no actions.                                                                   |

An Unpublished Tournament, or one in an Unpublished Event, has registration closed (§3.1, §3.2), so it follows the "Registration closed" row.

### 5.3 Entry Name

- An **Entry Name** is **one per Tournament**.
- When a Player enters, the field is **pre-filled** with their last Entry Name in that Event, or with the Player's name if they have no entry in it yet. They can change it before entering.
- **Rename** changes that one Tournament's Entry Name, until the Tournament starts.
- **Use this name for all my entries** is a single operation per Event. It sets one Entry Name on every one of the Player's entries in that Event that is still in Draft, in one atomic step: either the whole operation applies or none of it does. It **never touches started Tournaments**, and it reports how many entries it changed and how many it skipped ("Changed 3, skipped 1 that has started"). It's offered on the Event page and on the Event's group header in the home "Entered" section (§7), not per Tournament.

### 5.4 Dropping

- A Player can **drop** a Tournament until it starts (Tournament core §4.2). Dropping removes that Participant only, and the Seeds below it move up one so there's no gap (as when an Admin removes a Participant, §6.3 included). In an Event, a Registration with no Tournaments left is removed (events spec §5.2).
- Dropping works even after registration has closed, as long as the Tournament is still in Draft.
- **Drop is always confirmed inline** on the row, never done by one press. The confirmation says plainly when the Player **can't re-enter**: while registration is closed, and while check-in is open (§6.1), because registration is closed then too. When they can re-enter, it says nothing of the kind.
- **Rename and Drop stay available after a Player has checked in**, until the Tournament starts. Dropping removes the entry and its check-in together.

## 6. Check-in

Check-in is how a Tournament confirms who's actually there before it starts.

### 6.1 Turning it on, opening and closing

- **Check-in** is a per-Tournament option on the setup dashboard, **off by default**. In an Event, each Tournament has its own, which starts as the Event's check-in default when the Tournament is created there ([events spec](events.md) §2.1). It starts closed either way.
- With it on, an Admin **opens** and **closes** check-in by hand, while the Tournament is in **Draft**.
- **Opening check-in closes registration**, so nobody registers into a check-in that's under way and is then removed as a no-show (§6.3). A standalone Tournament's registration closes and can't be opened again while check-in is open. A Tournament in an Event drops out of the Event's registration while its check-in is open.
- Starting Stage 1 ends check-in.

### 6.2 Checking in

- **Players check themselves in** while check-in is open: from the Tournament page, from the Event page (§5), and from the "Entered" section of My Tournaments (§7).
- **Organizers check anyone in**, from the Participants screen, for example at the venue desk. A Participant whose Player has no User can only be checked in this way.
- An Organizer can undo a check-in.
- The Participants screen shows each Participant's check-in state and a count, "18 of 24 checked in".

### 6.3 No-shows

- Closing check-in **removes nobody**.
- Once it's closed, the Participants screen offers **Remove N not checked in**, which asks for confirmation and then removes those Participants (each one as if an Admin removed it, so Registrations are kept in step). The Admin then seeds as usual.
- **Starting Stage 1** with check-in still open, or with Participants not checked in, shows a **warning** with the count. It never blocks the start.

## 7. Where Players see their entries

- **My Tournaments** gets an **Entered** section: every Participant of the User's Player in a Tournament that hasn't Completed, grouped by Event where there is one. Each row is the entry row of §5.2, showing the Tournament, its status and the Entry Name, with **Check in** (while check-in is open), **Rename** and **Drop** (while the Tournament is in Draft), under the same rules and confirmations as on the Event and Tournament pages.
- An Event's group header offers **Use this name for all my entries** (§5.3).
- This section is the cross-Event overview. The Event and Tournament pages manage entries themselves and don't send the Player here.
- Completed Tournaments drop off the section.

## 8. Live updates

- Registering, dropping and check-in send the same live-update events as an Admin adding or removing a Participant, so the Participants screen, the Projected Bracket and the Event page's Players list update without a reload.
- Entry rows refresh from those same events, so a row changes when its Tournament's registration or check-in opens or closes, or when it starts, without a reload.
- **The server decides.** A row shows no result until the server has answered: there's no optimistic UI. An action the server refuses (the limit is reached, registration just closed, the Tournament just started) shows its reason **beside that row**, and the row then refreshes to the true state.

## 9. What needs adding

- **Player:** the link to a User is already there. Enforce **at most one Player per User**.
- **Tournament:** whether registration is open (standalone only), whether check-in is on, and whether it's open.
- **Event:** whether registration is open, and the optional **maximum Tournaments per Player** (a whole number of at least 1, empty for no limit), with a migration that is safe on existing Events, which get no limit.
- **Participant:** checked in, when, and by whom.
- **Operations:** open and close registration (Tournament and Event), register (standalone and Event), change Entry Name and drop (as the Player), use one name for all of a Player's Draft entries in an Event (one atomic operation), set the maximum Tournaments per Player, turn check-in on and off, open and close it, check in (as the Player and as an Organizer), undo a check-in, remove those not checked in.
- **Reads:** registration state and the Player's entry rows on the public Tournament and Event pages, the Player's count against the maximum, the Entered section of My Tournaments, check-in state on the Participants screen.
