# Spec: Self-registration and check-in

- **Status:** Accepted
- **Date:** 2026-12-07
- **Vocabulary:** every capitalised term is defined in [`CONTEXT.md`](../../CONTEXT.md).
- **Builds on:** [Tournament core](tournament-core.md), [UI core](ui-core.md), [Events](events.md) (this spec fills in the "Registration and check-in" item that spec defers, and its §5), [ADR-0005 Open beta](../decisions/0005-open-beta.md)
- **Release:** v0.2.0, the open beta. Built after Events.

Until now, every Participant was added by an Admin typing a name. This spec lets Players enter Tournaments and Events themselves, and lets a Tournament confirm who actually turned up before it starts. It works for standalone Tournaments and for Tournaments in an Event.

## 1. Scope

**In scope:** linking a User to their own Player, opening and closing registration, registering, changing and dropping entries, check-in, and where Players see their entries.

**Deferred:**

| Item                              | Notes                                                                                                                                |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Caps and waitlists**            | No limit on how many Participants can register. If caps come later, a waitlist comes with them.                                      |
| **Claiming a Player**             | A User taking over a Player an Admin typed in earlier, with its history. Until then a duplicate is removed by the Admin (#263).      |
| **Scheduled opening and closing** | Builds on Tournament start times (#75), which exist now. Until it is built, registration and check-in are opened and closed by hand. |
| **Approval**                      | Registering never waits for an Admin.                                                                                                |
| **Event-wide check-in**           | Check-in is per Tournament, because an Event's Tournaments start at different times.                                                 |
| **Entry fees**                    | As in the events spec. They will limit when a Player can drop out.                                                                   |
| **Adding Participants in bulk**   | #69. Separate from self-registration.                                                                                                |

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

### 3.3 No approval, no cap

- Registering creates the Participant at once. An Admin can remove it like any other Participant (UI core §5.4).
- There's no limit on numbers (§1).

## 4. Registering

### 4.1 Standalone Tournament

- The public Tournament page shows a **Register** button while registration is open, and "Registration closed" otherwise (nothing at all once Stage 1 has started).
- Registering asks for an **Entry Name**, defaulting to the Player's name, and creates a Participant for the User's Player.
- The new Participant gets the **next Seed after the current last one**, so it joins at the bottom. The Admin seeds as usual (UI core §5.6). The Projected Bracket updates.
- If the User's Player is already a Participant, the button becomes **Entered** with a link to manage the entry (§5).
- Standalone Tournaments have **no Registration**. Registering creates a Participant, nothing more.

### 4.2 Event

- The Event page's **Register** section (events spec §6.2) lists the Tournaments open for registration. The Player ticks the ones they want and gives each an Entry Name, defaulting to the Player's name.
- This creates the Player's **Registration** for the Event, or adds to it, with one Participant per ticked Tournament (events spec §5.1). Each new Participant joins at the bottom of the Seeds, as in §4.1.
- Coming back to the section later shows what they've entered, and lets them add more Tournaments while registration is open.

## 5. Changing and dropping an entry

- A Player can change their **Entry Name** or **drop** a Tournament until it starts (Tournament core §4.2). Dropping removes that Participant only. In an Event, a Registration with no Tournaments left is removed (events spec §5.2).
- These work even after registration has closed, as long as the Tournament is still in Draft.
- After Stage 1 starts, only an Organizer's DQ from the Tournament applies.

## 6. Check-in

Check-in is how a Tournament confirms who's actually there before it starts.

### 6.1 Turning it on, opening and closing

- **Check-in** is a per-Tournament option on the setup dashboard, **off by default**. In an Event, each Tournament has its own, which starts as the Event's check-in default when the Tournament is created there ([events spec](events.md) §2.1). It starts closed either way.
- With it on, an Admin **opens** and **closes** check-in by hand, while the Tournament is in **Draft**.
- **Opening check-in closes registration**, so nobody registers into a check-in that's under way and is then removed as a no-show (§6.3). A standalone Tournament's registration closes and can't be opened again while check-in is open. A Tournament in an Event drops out of the Event's registration while its check-in is open.
- Starting Stage 1 ends check-in.

### 6.2 Checking in

- **Players check themselves in** while check-in is open: from the Tournament page and from the "Entered" section of My Tournaments (§7).
- **Organizers check anyone in**, from the Participants screen, for example at the venue desk. A Participant whose Player has no User can only be checked in this way.
- An Organizer can undo a check-in.
- The Participants screen shows each Participant's check-in state and a count, "18 of 24 checked in".

### 6.3 No-shows

- Closing check-in **removes nobody**.
- Once it's closed, the Participants screen offers **Remove N not checked in**, which asks for confirmation and then removes those Participants (each one as if an Admin removed it, so Registrations are kept in step). The Admin then seeds as usual.
- **Starting Stage 1** with check-in still open, or with Participants not checked in, shows a **warning** with the count. It never blocks the start.

## 7. Where Players see their entries

- **My Tournaments** gets an **Entered** section: every Participant of the User's Player in a Tournament that hasn't Completed, grouped by Event where there is one. Each row shows the Tournament, its status and the Entry Name, with **Check in** (while check-in is open), **Edit Entry Name** and **Drop** (while the Tournament is in Draft).
- Completed Tournaments drop off the section.

## 8. Live updates

- Registering, dropping and check-in send the same live-update events as an Admin adding or removing a Participant, so the Participants screen, the Projected Bracket and the Event page's Players list update without a reload.

## 9. What needs adding

- **Player:** the link to a User is already there. Enforce **at most one Player per User**.
- **Tournament:** whether registration is open (standalone only), whether check-in is on, and whether it's open.
- **Event:** whether registration is open.
- **Participant:** checked in, when, and by whom.
- **Operations:** open and close registration (Tournament and Event), register (standalone and Event), change Entry Name and drop (as the Player), turn check-in on and off, open and close it, check in (as the Player and as an Organizer), undo a check-in, remove those not checked in.
- **Reads:** registration state on the public Tournament and Event pages, the Entered section of My Tournaments, check-in state on the Participants screen.
