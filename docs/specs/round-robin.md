# Spec: Round robin

- **Status:** Draft
- **Date:** 2026-12-13
- **Vocabulary:** every capitalised term is defined in [`CONTEXT.md`](../../CONTEXT.md).
- **Builds on:** [Tournament core](tournament-core.md), [UI core](ui-core.md)
- **Revised by:** [Stage sequences](stage-sequences.md) and [ADR-0008](../decisions/0008-stages-in-any-order.md) (2026-12-15): Stages in any order, an Add Stage button, and "Bracket Seed" generalized to **Entry Seed**. Where they disagree with this spec, they win.
- **Related:** [ADR-0007 Round robin Pools come before the Bracket](../decisions/0007-round-robin-pools-come-before-the-bracket.md) (revises [ADR-0002](../decisions/0002-pools-are-sections-of-one-bracket.md)), [ADR-0003 Offline reporting](../decisions/0003-offline-reporting-runs-the-bracket-engine-on-the-client.md), issue #258

Round robin adds a third Format. In a round robin Pool every Participant plays every other Participant once, and the Pool's Standings decide who finishes where. It comes in two shapes:

1. **Round robin only:** one Stage with one Pool, whose Standings are the Tournament's Placements.
2. **Pools into a Bracket:** a round robin first Stage with one or more Pools, whose Qualifiers enter a Single or Double Elimination Bracket made up of the Stages after it.

Shape 1 ships first and is the must-have part of v0.4.0; shape 2 comes after it. Everything not described here works as in the Tournament core and UI core specs.

## 1. Decisions

The open questions from #258, as settled on 2026-12-13:

| #   | Question                                              | Decision                                                                                                                                                                                                                                                  |
| --- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | How Participants enter Pools                          | The Admin picks any number of Pools (not only powers of two). Participants are **snaked** into them by Seed. Moving someone still means changing their Seed.                                                                                              |
| 2   | Pool size                                             | 3 to 8 Participants. Over 8 is blocked. Over 6 gets a warning that the Pool will be long.                                                                                                                                                                 |
| 3   | Match order                                           | Every Match is Ready when the Stage starts. The engine splits each Pool into Rounds. The Match queue lists the earliest Round first and marks a Match whose Participant is busy in another Match.                                                         |
| 4   | Ranking and ties                                      | Rank by Matches won. Ties are broken **automatically** by an ordered list of **Tie-breakers** that the Admin sets on the Stage: Head-to-head, Game difference, Games won, and Seed (always last). Nothing is ever left for an Organizer to order by hand. |
| 5   | Qualifiers                                            | The same number from every Pool, set by the Admin. The Cut is Pools × Qualifiers per Pool, and needn't be a power of two (the Bracket after it gets Byes).                                                                                                |
| 6   | Where Qualifiers enter                                | Ordered by Finish, then by Seed, and spread so Participants from the same Pool are in opposite halves where possible.                                                                                                                                     |
| 7   | Side in Double Elimination                            | Every Qualifier starts in the Winners Bracket.                                                                                                                                                                                                            |
| 8   | Placements                                            | Shape 1: the Standings are the Placements. Shape 2: non-Qualifiers with the same Finish share a Placement across Pools. A round robin-only Tournament has exactly one Pool, so at most 8 Participants.                                                    |
| 9   | DQ from the Tournament mid-Pool                       | Results already played stand. Every Match still to play completes as a DQ loss.                                                                                                                                                                           |
| 10  | Can a DQ'd Participant qualify                        | No. A Participant DQ'd from the Tournament finishes below everyone in their Pool who wasn't.                                                                                                                                                              |
| 11  | Which Stages can be round robin                       | ~~Only the first.~~ Any Stage, since 2026-12-15 ([Stage sequences](stage-sequences.md)). Consecutive elimination Stages still form one Bracket with Cuts and Pools as today.                                                                              |
| 12  | Corrections                                           | Allowed freely until the next Stage starts. After that, refused if they would change any Finish in the round robin Stage.                                                                                                                                 |
| 13  | First To                                              | One First To for the whole round robin Stage, with no overrides.                                                                                                                                                                                          |
| 14  | Projection                                            | As today: unplayed Matches go to the higher Seed. Projected Standings give the projected Qualifiers and their slots in the Bracket.                                                                                                                       |
| 15  | Snake with uneven Pools                               | Larger Pools first: a partial last row of the snake skips full Pools, so the low-numbered Pools are the larger ones (decided 2026-12-14).                                                                                                                 |
| 16  | Shape 1 Placements before the Pool completes          | None until the Pool completes; the Standings show the order so far (decided 2026-12-14).                                                                                                                                                                  |
| 17  | When shape 2 non-Qualifier Placements appear          | Once every Pool has completed, because the shared Placement depends on every Pool's size and Finishes (decided 2026-12-14).                                                                                                                               |
| 18  | What the Projected Bracket compares in the Bracket    | Bracket Seeds: the lower Bracket Seed wins a projected Match. Round robin Pools still compare Seeds (decided 2026-12-14).                                                                                                                                 |
| 19  | A DQ'd Participant in a qualifying place              | They don't qualify and nobody is promoted. Their Bracket Seed stays empty and plays as a Bye, and the Cut stays Pools × Qualifiers per Pool (decided 2026-12-14).                                                                                         |
| 20  | The progress line of a running round robin Tournament | On Home and the Event page it reads "[Stage name] · [played] of [total] played · [k] on now", for example "Pools · 7 of 21 played · 2 on now". The " · k on now" part is left out while nothing is on now, as a Bracket Round's is (decided 2026-12-14).  |
| 21  | Default Qualifiers per Pool in shape 2                | 2. A new shape 2 round robin Stage starts with it and the Admin can change it (decided 2026-12-14).                                                                                                                                                       |
| 22  | What a Qualifier's marker says                        | "→ Top {Cut}", for example "→ Top 8": the size of the Bracket they enter, not the name of the next Stage. This replaces #270's "→ [next Stage]" (decided 2026-12-14).                                                                                     |

This changes two things #258 had decided or the model assumed:

- **#258 said "no automatic tie-break rules: an Organizer decides by hand".** It's replaced by decision 4. The Admin configures the rules before the Tournament starts, so a Pool completes as soon as its last Match does, and nobody has to step in.
- **"There are never tie-breaks" in Placements** now applies to elimination Placements only. Round robin Placements come from Standings, which always have a full order (ties among non-Qualifiers in shape 2 are shared by Finish; see §7).

## 2. The model

### 2.1 Format is per Stage

The Format belongs to each Stage, not the Tournament. The allowed combinations are:

| Shape | Stage 1             | Stages 2…n                                        |
| ----- | ------------------- | ------------------------------------------------- |
| —     | Single Elimination  | Single Elimination (as today)                     |
| —     | Double Elimination  | Double Elimination (as today)                     |
| 1     | Round robin, 1 Pool | none                                              |
| 2     | Round robin         | all Single Elimination, or all Double Elimination |

So a Tournament still has one **elimination Format** at most, and the Tournament's Format, as shown in its header and on Home, is one of: _Single Elimination_, _Double Elimination_, _Round robin_, _Round robin → Single Elimination_, _Round robin → Double Elimination_.

Grand Finals Reset stays a Tournament setting. It only applies when the elimination Format is Double Elimination.

### 2.2 The Bracket starts after the round robin Stage

The **Bracket** is the elimination Stages only. In shape 2 it holds the Qualifiers of the round robin Stage (its size is the round robin Stage's Cut), and everything ADR-0002 says about Stages, Pools and Cuts applies within it. A round robin Pool isn't part of the Bracket. A round robin-only Tournament has no Bracket. See ADR-0007.

### 2.3 Round robin Pools

- **Membership:** Participants are snaked into P Pools by Seed: Seeds 1…P go into Pools 1…P, Seeds P+1…2P into Pools P…1, and so on. Pool sizes differ by at most one, and the larger Pools are the low-numbered ones: a partial last row of the snake skips Pools that are already full, so it fills the highest-numbered Pools that still have room. For example, 7 in 2 Pools: Pool 1 = Seeds 1, 4, 5, 7; Pool 2 = Seeds 2, 3, 6. Derived from the Seeds and the number of Pools, never stored on its own (the Matches record it once the Stage starts).
- **Rounds:** each Pool is split into Rounds by the circle method, so everyone plays at most once per Round. A Pool of N has N − 1 Rounds if N is even and N if N is odd. With an odd N, one Participant **sits out** each Round. Sitting out isn't a Bye and isn't a Match. The schedule for each Pool size is fixed and tested, so the same Seeds always produce the same Rounds.
- **Matches:** N × (N − 1) / 2 of them, all created when the Stage starts, all Ready at once. Each has a Pool, a Round within that Pool, a position within the Round and two Participants. Participant A is the higher Seed.
- **Rounds are named** "Round 1", "Round 2"… within the Pool. Name Rounds from and custom Round names apply to the Bracket only.
- **First To:** the Stage's default First To, for every Match. A round robin Stage has no First To overrides.

### 2.4 Standings

A round robin Pool's **Standings** order its Participants. While the Pool runs they're "so far". Once its last Match is Completed, a Participant's place in them is their **Finish** (1st, 2nd…) in that Pool.

For each Participant the Standings show: Matches won and lost, Games won and lost, and Game difference. A DQ counts as a Match won and a Match lost like any other result. It adds no Games to either side.

The order is worked out from confirmed results only:

1. **Participants DQ'd from the Tournament go to the bottom**, below everyone in their Pool who wasn't, and are ordered among themselves by the rules below.
2. **More Matches won ranks higher.**
3. Participants with the same number of Matches won are **tied**, and the Stage's **Tie-breakers** are applied to them in the Admin's order:
   - **Head-to-head:** Matches won in Matches between the tied Participants only.
   - **Game difference:** Games won minus Games lost, over all their Pool Matches.
   - **Games won:** over all their Pool Matches.
   - **Seed:** the higher Seed ranks higher. Always in the list and always last, so every tie is decided.
4. A Tie-breaker that splits a tied group into smaller groups leaves each smaller group that's still tied to start again from the **first** Tie-breaker, with only its own members. (This is what makes Head-to-head work for three-way ties.) A Tie-breaker that splits nothing passes the group on to the next one.

The Admin chooses which of Head-to-head, Game difference and Games won to use, and in what order. Seed is always shown at the end of the list and can't be removed or moved. A new round robin Stage starts with **Head-to-head, Game difference, Games won, Seed**.

Next to any Participant who's level on Matches won with someone, the Standings say which Tie-breaker placed them ("by head-to-head", "by Seed"), so everyone can see why.

### 2.5 Qualifiers (shape 2)

- The Admin sets **Qualifiers per Pool** (at least 1). The Stage's Cut is Pools × Qualifiers per Pool.
- A Pool's Qualifiers are its top Finishes. They're known once its last Match is Completed: there is no other step.
- A Participant DQ'd from the Tournament never qualifies, even when they finish in a qualifying place (§2.4 puts them below everyone who wasn't, so this takes most of a Pool being DQ'd). Nobody is promoted in their place: the Bracket Seed they would have had stays empty and plays as a Bye, so their would-be first opponent moves on. The Cut doesn't change.
- A Pool **completes** when its last Match is Completed. The Stage completes when all its Pools do. In shape 1 that also completes the Tournament.

### 2.6 Entering the Bracket (shape 2)

The Bracket is built from the Qualifiers when the second Stage starts:

1. **Bracket order.** All 1st Finishes, ordered by Seed, then all 2nd Finishes by Seed, and so on. This order is the Qualifiers' Seed in the Bracket (their **Bracket Seed**), and it's placed with the usual Seed order and Byes.
2. **Spread Pools apart.** Within the same Finish, Qualifiers can swap slots so that two Participants from the same Pool are in opposite halves of the Bracket where possible (and, with three or more from a Pool, in different quarters where possible). A swap only ever happens between Qualifiers with the same Finish, so a 1st Finish never ends up in a 2nd Finish's slot. The engine does this deterministically, so the same results always give the same Bracket.
3. **Side.** In Double Elimination every Qualifier starts in the Winners Bracket.

A Participant's Tournament Seed doesn't change. The Bracket Seed is derived, and it's what the Bracket shows next to their Entry Name from Stage 2 on. Seeding still happens once: nobody sets Bracket Seeds by hand. It isn't stored either: the Finishes can't change once the Bracket has started (§4.4, §4.5), so working it out again always gives the same Bracket Seeds.

A Match against a vacant Bracket Seed (§2.5) is a Bye: it's never created, shown or counted, and the Participant who would have played it moves on.

The Stages of the Bracket are checked as today (core §4.1), with the round robin Stage's Cut as the number of Participants entering it.

## 3. Setup

### 3.1 Creating a Tournament

The create form's Format choice offers all five from §2.1. Choosing a round robin one creates a first Stage named "Pools" (round robin, 1 Pool, First To from the Title's default, default Tie-breakers), plus, for shape 2, a Stage named "Bracket" with the chosen elimination Format and no Cut. A shape 2 round robin Stage starts with 2 Qualifiers per Pool (decision 21). Changing the Format in Draft rebuilds the Stages the same way, after a confirmation if the Admin had edited them.

### 3.2 Defining Stages

For a round robin Stage the editor shows: name, number of Pools, Qualifiers per Pool (shape 2 only), default First To and Tie-breakers. It has no Cut field (the Cut is shown, worked out from the other two) and no First To overrides. As the Admin edits, it also shows the Pool sizes and the number of Matches and Rounds in the largest Pool.

### 3.3 Checks

These run alongside core §4.1, whenever Stages, Participants or Format change in Draft, and again at Start:

1. Only Stage 1 can be round robin. A round robin-only Tournament has exactly one Stage, with 1 Pool.
2. Every Pool has at least 3 Participants (**blocked** otherwise) and at most 8 (**blocked**). A Pool with more than 6 gets a **warning** that it will be long.
3. Shape 2: Qualifiers per Pool is at least 1. A Pool with no more Participants than Qualifiers is **blocked**, and a Pool with fewer than twice as many gets a **warning** (as core §4.1.6). The Cut is at least 2.
4. Shape 2: the Bracket Stages pass core §4.1 with the Cut as their Participant count.
5. The Tie-breaker list holds each of Head-to-head, Game difference and Games won at most once, and ends with Seed.

### 3.4 Seeds

The Seeds list shows each Participant's round robin Pool next to them, as it does today for the first Stage's Pools, and it updates as Seeds change.

## 4. Running

### 4.1 Starting the round robin Stage

Starting Stage 1 creates every Match in every Pool as Ready. It locks the Participants, Seeds, Stages and Tie-breakers, as starting Stage 1 does now.

### 4.2 The Match queue

- Round robin Matches are in the Match queue from the start, **earliest Round first**, and then by Pool. The Pool filter works as today.
- A Ready Match where either Participant is playing an In Progress Match is marked **"[Entry Name] is playing"**. It can still be called or reported. The mark only helps the Organizer pick the next Match.
- Calling works as today.

### 4.3 Reporting

As core §4.3, except that nobody moves on: the Match becomes Completed, the Standings change, and the Pool completes when it was its last Match. A valid Score is the same as today.

### 4.4 DQ

- **DQ in a Match:** the Match completes as a DQ loss. The Participant keeps playing their other Matches.
- **DQ from the Tournament:** results already played stand. Every Match of theirs that isn't Completed completes at once as a DQ loss, so their opponents never wait. They drop to the bottom of their Pool's Standings (§2.4) and can't be a Qualifier, even if that is still a qualifying place: the Bracket Seed they would have had stays empty and plays as a Bye (§2.5). If they get to the Bracket some other way (they were DQ'd after the Bracket started), the rules there are today's.
- **Undoing DQ from the Tournament** clears their DQ-decided Matches back to Ready, which reopens a completed Pool. It's refused once the next Stage has started (§4.5).
- **DQ from the Tournament after the Bracket has started** applies in the Bracket only: the Pools' Standings and Finishes stay as they were, since they put the Qualifiers in the Bracket. A Participant who didn't qualify is only marked. Undoing it follows the Bracket's rules (core §4.5).

### 4.5 Corrections

- A round robin result has nothing that depends on it inside the Pool, so a correction never clears another Match.
- **Before the next Stage starts:** any correction is allowed (winner or Score). The confirmation shows the Pool's Standings before and after when any position changes, and says which Qualifiers change. Nothing else needs confirming.
- **Once the next Stage has started:** a correction that would change any Finish in the round robin Stage is refused, and the panel says why. One that changes no Finish (a Score in a Match that moves nobody) is allowed.
- A round robin-only Tournament that's Completed stays Completed after a correction. Its Placements follow the new Standings.

### 4.6 Offline reporting (ADR-0003)

Reports in round robin Matches are queued and sent as today. They never chain, because every Match is Ready from the start. Queued results are drawn as Provisional in the Match queue, the match grid and the Match panel. The Standings, Finishes and Qualifiers are worked out from **confirmed** results only, the same rule that keeps Qualifier slots and Placements off Queued reports today.

### 4.7 Live-update events

The existing events cover round robin. `match.updated` carries the changed Match, and clients work the Standings out from the Pool's Matches. `pool.completed` and `pool.reopened` fire when the last Match of a Pool completes and when an undone DQ reopens it. A correction that changes a Pool's Qualifiers before the next Stage starts emits only `match.updated`, since the Pool stays complete.

## 5. Placements

- **Shape 1:** a Participant's Placement is their Finish: 1st, 2nd, 3rd… with no shared Placements.
- **Shape 2, Qualifiers:** their Placement comes from the Bracket, as today (core §4.6).
- **Shape 2, everyone else:** everyone with the same Finish shares a Placement across Pools. Its number is 1 + the Cut + the number of non-Qualifiers with a better Finish. For example 4 Pools of 4, top 2 into Top 8: every 3rd Finish shares 9th and every 4th Finish shares 13th. With Pools of different sizes, only the larger Pools have the last Finish. These Placements appear once every Pool has completed, not Pool by Pool, since the number depends on every Pool. A Participant DQ'd from the Tournament in a qualifying place is a non-Qualifier here, with the Placement of their Finish, and counts in the number of non-Qualifiers with a better Finish like anyone else.
- **DQ:** a Participant DQ'd from the Tournament gets the Placement of their Finish, unless they never played a Match (every Match they had was a DQ), in which case they get none.
- **Shape 1** has no Placements until the Pool completes: while it runs, the Standings show the order so far. **Shape 2 Qualifiers** still fill in "so far" while the Bracket runs, as today.

## 6. Projection

The Projected Bracket and **Show projected results** keep their rule: every Match not yet decided goes to the higher Seed.

- On a round robin Pool, unplayed Matches are projected as wins for the higher Seed, with no Score, and the Standings can be shown projected, marked as such. Projected Matches add no Games, so projected Standings are ordered by Matches won and then by the Tie-breakers.
- In shape 2 the projected Standings give projected Qualifiers, which go into projected Bracket slots by §2.6, and the Bracket projects on from there as today, with the lower Bracket Seed winning each Match. A Bracket Seed left empty by a DQ'd Participant (§2.5) is a Bye, so there is no projected Match against it.
- **Before Stage 1 starts** the Projected Bracket shows the round robin Pools with their Participants and the projected Bracket after them. A round robin-only Tournament shows its Pool and schedule.

## 7. Pages

### 7.1 Public Stage and Pool pages

- A round robin Stage with several Pools shows a **grid of Pools**, as today: each with its progress (Matches played of total), its top Standings so far and its Qualifiers once known.
- A round robin **Pool page** (and a one-Pool Stage page) shows:
  - **Standings:** position, Entry Name, Seed, Matches W–L, Games W–L and Game difference, and the Tie-breaker note (§2.4). Qualifiers are marked "→ Top {Cut}" (row 22), for example "→ Top 8", and DQ'd Participants are tagged. "So far" until the Pool completes.
  - **Match grid:** a table with every Participant as both a row and a column. Each cell is their Match, from the row's side: the Score (or "DQ"), "on now" while In Progress, and empty while Ready. Tapping a cell opens the Match panel for staff, as on the Bracket.
  - **By Round:** the same Matches listed Round by Round, the alternative view on a phone. The choice between the grid and By Round is remembered on the device, like the Bracket's views (ui-core §7.3).
  - **Show projected results** (§6) fills the grid's empty cells and the Standings with projections in the usual projected style: an empty cell becomes an italic, muted "W" or "L" in a dashed box, never a Score. It's off on every load and never remembered.
  - The grid is the default view on every device. A decided Match shows from the row's side as the Score; a DQ shows "DQ" for the DQ'd Participant and "W by DQ" for the other. The Tie-breaker note is left out until a Match in the Pool is Completed, since nobody is placed by a Tie-breaker before that. In shape 2, a Qualifier is marked once the Pool completes (or in the projection).
- Live updates work as on Bracket pages (ui-core §8): a changed cell flashes, and the Standings reorder without a reload.

### 7.2 Staff screens

`/manage/bracket` shows the round robin Pools with the same Standings, grid and By Round views, plus staff controls, and the Bracket's Stages after them. Placements and the Tournament page header use the Format names from §2.1.

### 7.3 Link preview cards

A round robin Stage or Pool page's card shows the Pool's top Standings (up to four rows: position, Entry Name, Matches W–L) instead of a mini Bracket. Before the Stage starts it gets the Draft card, and a Stage with several Pools gets the one-line summary, as today. Tournament cards follow their existing rules, with Placements from §5.

## 8. Data

What's new or changes, at the level of concepts (the schema is designed from it):

- **Stage:** gains its **Format** (Round robin, Single or Double Elimination), **Qualifiers per Pool** for round robin, and its ordered **Tie-breakers**. A round robin Stage's Cut is derived from Pools × Qualifiers per Pool (or stored with that check).
- **Tournament:** its Format is derived from its Stages. The stored column is **expanded then contracted**: first the Stage's Format is added and backfilled from the Tournament's, and the code reads it; a later migration drops the Tournament's column. Both migrations are safe for existing Tournaments, which keep working as before.
- **Match:** round robin Matches need an identity that doesn't clash with Bracket positions or across Pools: (Pool, Round, position within the Round). Today's (Tournament, side, Round, position) stays the identity for Bracket Matches.
- **Placement:** unchanged, still derived and optionally stored at completion.

## 9. Engine (`packages/bracket-engine`)

The engine stays pure and framework-free, because offline reporting runs it on the client (ADR-0003). It gains:

- the round robin Pool split (snake) and schedule (Rounds and pairings) for a Pool size;
- Standings with Tie-breakers, including the reason each tie was decided;
- Qualifiers and Bracket Seeds (§2.6), including the Pool spreading;
- checks for round robin Stages (§3.3) next to `checkStages`;
- reporting, DQ from the Tournament and corrections for round robin Matches, including "would this change a Finish?" (§4.5);
- Placements for both shapes (§5) and projection (§6).

The elimination layout, Cuts and Pools in the Bracket stay as they are, called with the Cut as the Participant count and the Bracket Seeds as the Seeds.

## 10. Out of scope

- ~~Round robin anywhere but Stage 1; round robin Pools after a Bracket; more than one round robin Stage.~~ Now in scope: see [Stage sequences](stage-sequences.md).
- Double round robin (everyone plays everyone twice).
- Qualifiers starting in the Losers Bracket; different numbers of Qualifiers from different Pools; a total Cut filled across Pools.
- Organizers ordering ties by hand; other Tie-breakers (such as strength of schedule).
- Assigning Participants to Pools other than by Seed (#76, next release).
- Swiss (#259).
