# Spec: Tournament core

- **Status:** Draft
- **Date:** 2026-11-17
- **Vocabulary:** every capitalised term is defined in [`CONTEXT.md`](../../CONTEXT.md).
- **Related:** [ADR-0001 Tech stack](../decisions/0001-tech-stack.md), [ADR-0002 Pools are sections of one Bracket](../decisions/0002-pools-are-sections-of-one-bracket.md)

This spec covers what TournamentArc needs to store and which operations it has to support so that an Admin can set up a Tournament, Organizers can run it, and spectators can follow it live. It describes behaviour and data at the level of concepts. The Prisma schema and engine API are designed from it, not written into it.

## 1. Scope

**In scope:** Single Elimination and Double Elimination Tournaments with one or more Stages. Participants who are individual Players. Admin and Organizer roles. Seeding, Byes, Pools, Cuts, reporting results, corrections, DQs, Placements and live updates.

**Deferred** (the model leaves room for them, but they aren't built):

- Teams as Participants.
- Users registering themselves, and check-in.
- Linking several Entry Names or duplicate Players to one person. Characters. Rankings.
- Detailed permissions beyond Admin and Organizer.
- Stations, and Players reporting their own Matches.
- Recording each Game inside a Match.

**Not supported:** changing Format between Stages, adding Participants after the first Stage starts, adding or editing Stages after the Tournament starts, re-seeding between Stages, forfeits (only DQs), and tie-breaks in Placements.

**Round robin** is specced separately in [Round robin](round-robin.md) (ADR-0007). It allows a round robin first Stage before the Bracket, with Tie-breakers in its Standings; everything here still holds for the Bracket.

## 2. What is stored

Relationships are given as cardinalities. "Derived" means the bracket engine can work it out from other stored data, so it doesn't have to be stored (but may be cached).

### Title

- Name.

### Tournament

- Name, Title, Format (Single or Double Elimination).
- Grand Finals Reset on/off. Only applies to Double Elimination, and is on by default.
- Name Rounds from: Top 8 (the default), Top 16, Top 32 or Off. From which Round on Rounds are named instead of numbered (CONTEXT.md, Round). Display only, so unlike the other settings it can be changed at any time, even after Stage 1 starts.
- Round names: names an Admin gives individual Rounds by hand ("Pools Finals"), keyed by side and Round number, one per Round for the whole Bracket (not per Stage or Pool). A custom name replaces the generated one everywhere, whatever Name Rounds from says. Display only, changeable at any time. Stored with the Format and Bracket size they were written for, and ignored (so effectively cleared) once either changes. Empty means the generated name.
- Status: **Draft** → **Started** → **Completed**. Derived: Started when the first Stage starts, Completed when the last Stage completes. Reset Tournament (4.7) returns it to Draft.
- Reset count: how many times it has been reset. A Queued report entered before a reset carries a lower count.
- Has many Stages (ordered), Participants, and staff roles.

### Staff role

- Tournament, User, role (**Admin** or **Organizer**).
- One User holds at most one role per Tournament. A Tournament always has at least one Admin.

### Player

- Name: the name it was created with, used to find it again.
- User: optional link.
- Exists independently of any Tournament.

### Participant

- Tournament, Player, Entry Name.
- Seed: a positive whole number, unique within the Tournament. Required before the first Stage starts.
- DQ from the Tournament: whether it applies, when, and by whom.
- Unique by (Tournament, Player).

### Stage

- Tournament, position (1, 2, 3…), name (for example "Pools", "Top 32").
- Cut: how many Participants it sends on. Every Stage except the last has one. The last Stage has none and plays to Grand Finals.
- Number of Pools: a power of two. The last Stage always has 1.
- Default First To, plus **First To overrides**: (Top N, First To) pairs. An override applies to every Match of this Stage in which both Participants are sure to finish in the top N Placements, even if they lose it and everything after it. For example, Top 3 in Double Elimination is Winners Finals, Losers Finals, Grand Finals and the Reset. Where several overrides cover a Match, the smallest N wins. The Admin enters each override once; the engine works out which Rounds it covers.
- Status: **Draft** → **Started** → **Completed**, with when it started and who started it.
- Which Rounds of the Bracket belong to this Stage. Derived from the Cuts.

### Pool

- Stage, number (1…n), optional label.
- Which Participants and Bracket slots belong to it. Derived from the Seeds and the Stage layout.
- Complete. Derived: true once all its Qualifiers (or, in the last Stage, the Tournament winner) are known.

### Match

- Pool.
- **Position in the Bracket:** side (Winners Bracket, Losers Bracket or Grand Finals), Round number and position within the Round. This is the Match's identity within the Tournament.
- Participant A and Participant B. Each is empty until an earlier Match supplies it.
- Status: **Pending**, **Ready**, **In Progress** or **Completed**.
- First To. Worked out from the Stage default and overrides when the Match is created.
- Result:
  - The winner.
  - The outcome: **Played** (with a Score for each side) or **DQ** (which Participant was DQ'd, and no Score).
  - Who reported it and when.
- A version number for optimistic locking (ADR-0001).
- Matches against a Bye are never created (a Bye is not a Match). The Participant goes straight into the next Match.
- Grand Finals Reset is its own Match. It's only created when the Losers Bracket Participant wins Grand Finals and Reset is on.

### Placement

- Participant and Placement number.
- Derived from Match results (section 4.6). It may be stored once the Tournament completes, so ranking queries don't have to recompute it.

### The engine and the database

The **bracket engine** (`packages/bracket-engine`) is a pure function of (Format, number of Participants, Seeds, Stage definitions). It produces:

- the Bracket layout: where every Match sits, where Byes go, which slot each Match's winner and loser moves to, which Pool every slot belongs to, and which Rounds belong to which Stage;
- whether a set of Stage definitions is valid;
- how a result moves Participants through the Bracket;
- which later Matches a correction affects;
- Placements.

The **database** stores what can't be derived: configuration, Participants, Seeds, the Matches that exist, and their results. It doesn't store which slot a Match feeds into: the layout is fixed once the Tournament starts, so the engine always derives it. A stored copy can be added later if queries need one.

## 3. Operations

Each operation runs in a single Postgres transaction and publishes its events after committing (ADR-0001's live-update flow). "Admin" means Admins only. "Organizer" means Organizers and Admins.

**Staff-only operations don't reveal which Tournaments exist.** Every Admin or Organizer operation (reads and writes) fails with a `ForbiddenError` for a User who isn't Staff of the Tournament and for a Tournament id that doesn't exist, so the two can't be told apart. `ForbiddenError` also covers an Organizer attempting an Admin-only action. `NotFoundError` is for things the User may know about: a public read of a Published Tournament, or a Match, Participant or Stage inside a Tournament they are Staff of. The rule lives in `requireStaffRole` (`server/operation.ts`), which `lockTournament` and the staff-only reads use. The `manage` pages are separate: they 404 at page level for non-staff.

### 3.1 Setup (Tournament in Draft)

| Operation                     | Who      | Rules                                                                                                                                                                  |
| ----------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Create Tournament**         | any User | Sets name, Title, Format and Reset. The creator becomes an Admin.                                                                                                      |
| **Edit Tournament settings**  | Admin    | Only while the Tournament is in Draft.                                                                                                                                 |
| **Add / remove staff**        | Admin    | Can't remove the last Admin. Allowed at any time, including while the Tournament runs.                                                                                 |
| **Add Participant**           | Admin    | Either picks an existing Player or types a name, which creates a new Player. Sets the Entry Name. Rejected if that Player is already a Participant in this Tournament. |
| **Edit / remove Participant** | Admin    | Only while the Tournament is in Draft.                                                                                                                                 |
| **Define Stages**             | Admin    | Sets the ordered list of Stages: name, Cut, number of Pools, First To and overrides. Has to pass the checks in 4.1.                                                    |
| **Set Seeds**                 | Admin    | Gives the full Seed order. A "shuffle" helper produces a random order. Moving someone to another Pool is done by changing Seeds.                                       |
| **Preview Bracket**           | Admin    | Shows the engine's layout for the current Participants, Seeds and Stages, including Pool membership and Byes. Read-only.                                               |

### 3.2 Running the Tournament

| Operation                             | Who       | Rules                                                                                                                                                                                |
| ------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Start Stage**                       | Admin     | See 4.2. For Stage 1, this also starts the Tournament and locks every Participant, Seed and Stage definition. An Organizer can also start a Stage by recording a result in it (4.2). |
| **Call Match** / **Uncall Match**     | Organizer | Moves a Ready Match to In Progress, or back.                                                                                                                                         |
| **Report result**                     | Organizer | See 4.3.                                                                                                                                                                             |
| **Correct result**                    | Organizer | See 4.4. If the winner changes, the Organizer first sees every later result that will be cleared.                                                                                    |
| **DQ in a Match**                     | Organizer | See 4.5. Undoing it is a correction (4.4).                                                                                                                                           |
| **DQ from the Tournament** / **Undo** | Organizer | See 4.5.                                                                                                                                                                             |

### 3.3 Reads

- **Tournament page** (public, live): Stages, Pools, the Bracket with every Match's status and result, and Placements once known.
- **Pool page** (public, live): one Pool's section of the Bracket.
- **Match queue** (Organizer): Ready and In Progress Matches, which can be filtered by Pool.
- **Correction preview** (Organizer): the later Matches a winner-changing correction would clear.
- **Placements**: per Tournament, and per Player across Tournaments (the base for future rankings).

### 3.4 Live-update events

Each event is published to the Tournament's room after its transaction commits:

- `match.updated`: participants, status or result changed. A correction emits one for every affected Match.
- `pool.completed`
- `stage.started`
- `stage.completed`
- `tournament.completed`
- `pool.reopened`, `stage.reopened`, `tournament.reopened`: a correction (or an undone DQ from the Tournament) made a completed Pool, Stage or Tournament incomplete again, so it is Started once more. Each carries the same identifiers as its `*.completed` counterpart; `*.completed` is unchanged.
- `participant.updated`: DQ from the Tournament applied or undone.
- `tournament.updated`: Name Rounds from or the Round names changed after Stage 1 started.
- `tournament.reset`: an Admin reset the Tournament to Draft (4.7).

## 4. Rules

### 4.1 Checking Stage definitions

These checks run whenever Stages, Participants or Format change while the Tournament is in Draft, and again at Start:

1. There's at least one Stage. The last one has no Cut and exactly 1 Pool.
2. Every other Stage has a Cut that's smaller than the number of Participants entering that Stage. Cuts get strictly smaller from Stage to Stage.
3. The Cut is a point the Bracket naturally passes through:
   - **Single Elimination:** a power of two.
   - **Double Elimination:** W Winners-side + L Losers-side, where W is a power of two and L = W or 2W (for example 16 + 16 = 32, 16 + 32 = 48).
4. The number of Pools is a power of two, and every Pool gets a whole number of Qualifiers on each side. For example, Top 48 across 16 Pools is 1 Winners-side and 2 Losers-side Qualifiers per Pool. No Stage has more Pools than the Stage before it, because the Losers Bracket layout only splits Pools further as the Bracket goes on.
5. Before Pools reach their Cut, every Losers Bracket drop stays inside its own Pool (ADR-0002). The engine lays out the Losers Bracket to make that true.
6. There are at least 2 Participants. A Pool with no more Participants than Qualifiers is **blocked**, because nobody would be cut. A Pool with fewer than twice as many Participants as Qualifiers gets a **warning** that the Admin can accept.

### 4.2 Starting a Stage

- **Requires:** the Stage is in Draft, and the previous Stage is Completed (or this is Stage 1). For Stage 1, every Participant has a Seed and the checks in 4.1 pass.
- **Effect:**
  - The Stage becomes Started.
  - Every Match in its Rounds is created as Pending.
  - Byes are resolved, so Participants facing a Bye move straight on.
  - Every Match with both Participants known becomes Ready.
  - In later Stages, the Participants come from their Qualifier slots in the Bracket. There's no re-seeding.
- **Stage 1 also:** starts the Tournament and locks its Participants, Seeds and Stage definitions.
- **Once started,** no Participant can be added to the Stage or removed from it.
- **By recording a result** (Admin or Organizer): in a Stage that's ready (the requirements above hold, and no Stage warning needs accepting: those are left to an Admin using Start), a Match that would be Ready at the start can be reported, with a Score or a DQ. The User confirms first, naming the winner and what starting does (for Stage 1: locks Participants and Seeds, publishes the Tournament and its Event, closes registration and check-in, and how many haven't checked in if check-in is open). The Stage starts and the result is recorded in one transaction. It's rejected, saving nothing, if the Stage has started since or its setup changed (the Match's Participants or First To), and it's online only: it's never queued offline.

### 4.3 Reporting a result

- **Requires:** the Match is Ready or In Progress, and the version matches.
- **A valid Score:** the winner has exactly First To Games, and the loser has fewer.
- **Effect:**
  - The Match becomes Completed.
  - The winner moves to their next slot.
  - In Double Elimination, the loser drops into the Losers Bracket, or is knocked out if they were already in it.
  - Every Match that now has both Participants becomes Ready.
- **Finishing a Pool, Stage or Tournament:**
  - A Pool completes when its Qualifiers are known, and a Stage completes when all its Pools do.
  - In the last Stage, Grand Finals won by the Winners Bracket Participant completes the Tournament.
  - If the Losers Bracket Participant wins Grand Finals, the Reset Match is created when Reset is on. Otherwise the Tournament completes.
- **Concurrency:** two reports that both feed the same next Match must not overwrite each other. The write to the next Match is version-checked as well.

### 4.4 Correcting a result

- **Score only (same winner):** the Score is updated, and nothing else changes.
- **Winner changes:**
  - Work out every later Match that the original result affected, directly or through other Matches (as winner or as loser).
  - Show that list. On confirmation, clear those Matches' results and the affected Participants, so they go back to Pending or Ready.
  - Then apply the corrected result as a new report.
  - A Completed Pool or Stage whose Qualifiers change goes back to Started.
- **DQs:** an Organizer can undo a DQ or turn it into a played result at their discretion. Since that changes or confirms the winner, it follows the same rules as any other correction.
- **Stage boundary:** if any affected Match is in a later Stage that has already started, a winner-changing correction is rejected. A Score-only correction is still allowed.

### 4.5 DQ

- A DQ is the result of **one Match**, not a status of the Participant. An Organizer completes a Ready or In Progress Match as a DQ loss for one Participant. The opponent wins and no Score is recorded.
- After that it behaves like any other loss. In Double Elimination, a Participant DQ'd in the Winners Bracket drops into the Losers Bracket and **can still play there**. This is the usual case for someone running late. A DQ in the Losers Bracket, or in Single Elimination, knocks them out.
- Results they've already completed stay as they are, and none of their later Matches are DQ'd automatically.
- **DQ from the Tournament** is for a Participant who leaves or is removed. The Participant is marked, their current Match is completed as a DQ loss, and every Match they reach after that completes as a DQ loss as soon as their opponent is known. So their opponents never wait.
- **Who:** anyone who can report a Match (Organizers and Admins) can apply or undo either kind of DQ.
- **Undoing DQ from the Tournament** removes the mark, and their DQ-decided Matches are cleared using the correction rules (4.4), including the Stage boundary.

### 4.6 Placement

- Everyone knocked out in the same Round of the Bracket shares one Placement, across every Pool. The Placement number is 1 plus the number of Participants who finished above that Round.
- In Double Elimination, Participants are knocked out in Losers Bracket Rounds, plus Grand Finals and the Reset. In Single Elimination, every Round knocks Participants out.
- There are never tie-breaks.
- A Participant knocked out by a DQ gets the Placement of that Round, unless they never played a Match (every Match they had was a DQ or a Bye). In that case they get no Placement.
- Results decided by DQ are stored separately from played Scores, so rankings can leave them out.

### 4.7 Reset Tournament

- **Who:** an Admin, from Setup, confirmed by typing the Tournament's name. Standalone Tournaments and ones in an Event alike.
- **Requires:** the Tournament is Started or Completed.
- **Effect**, in one transaction:
  - Every Stage and the Tournament go back to Draft.
  - Every Match (with its Score, DQ and corrections), every DQ from the Tournament and every Placement is deleted. Round robin Standings are worked out from Matches, so they go too.
  - The reset count goes up by one.
- **Kept:** Participants (Entry Names, Seeds, check-in marks), Stages and their settings (First To and its overrides, Round names), staff, description and settings.
- **Left alone:** Published, registration and check-in. A standalone Tournament's registration stays closed; in an Event it follows the Event's switch, so it takes entries again at once if that's open.
- **Live:** publishes `tournament.reset`. Pages refetch, and a Match panel left open on a deleted Match says the Tournament was reset.
- **Queued reports** made before the reset are never sent: each device discards them and says so the next time it reads the Tournament, and the server refuses one that arrives anyway.
- It can't be undone. Resetting a single Stage, or keeping results while changing settings, isn't possible.

## 5. Open questions

None at the moment. New ones go here as the schema and engine are designed.
