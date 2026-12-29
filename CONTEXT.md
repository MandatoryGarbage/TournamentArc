# TournamentArc

A platform where organizers run elimination and round robin tournaments, split into stages, while players and spectators follow along live.

## Language

### Structure

**Tournament**:
A single competitive event for one Title, run by one or more Admins, with one or more Stages played in order, each with its Format. All Stages are defined before the Tournament starts (when its first Stage starts). After that, no Stage can be added or changed, unless an Admin **resets** the Tournament: from Started or Completed it returns to Draft, keeping its Participants, Seeds, Stages, settings and staff, and deleting every Match, result, DQ and Placement. Whether it's Published, registration and check-in are left as they were (in an Event, registration follows the Event's switch). Queued reports made before a reset are discarded, and a reset can't be undone. A Tournament is either **Unpublished** (only its staff can see it) or **Published** (anyone can see it). An Admin publishes it, and starting the first Stage publishes it automatically. An Admin can **unpublish** it from any state: it's hidden from the public and registration closes, and publishing it again restores it as it was. Unpublishing only hides: staff keep reporting and correcting results in an Unpublished Tournament that's in progress. An Admin can also **delete** a Tournament from any state, without unpublishing it first: it's then treated as not existing everywhere, its staff included, but its slug stays reserved.
A Tournament can have an optional **start time**: a date and time stored as a UTC instant plus the venue's time zone (its Event's, in an Event), shown in the venue's time zone with the viewer's own beside it. It can be changed while in Draft, and once the Tournament starts, when it actually started is what's shown. A Tournament in an Event has to start within the Event's dates. A Tournament either stands alone or is one of the Tournaments in an Event. It can have an optional Markdown **description** (format notes, rules, venue and stream info), shown on its page and editable by an Admin at any status; it is shown formatted, never as HTML. An Admin can put images in it (up to 20), uploaded to our own server and shown from there; an image from anywhere else is never shown. An Event's description works the same way.
_Avoid_: Event (an Event holds Tournaments), competition, public/private (say Published/Unpublished), bracket (the scene often says "bracket" for a Tournament, but here Bracket means its structure)

**Event**:
A collection of Tournaments run together, such as a monthly Event with five or six Tournaments across different Titles (two can share a Title). A Tournament belongs to at most one Event, and many are standalone. A Tournament is in an Event only if it was created there, and it stays in it: Tournaments never move into or out of an Event. Players register for the Event once and choose which of its Tournaments to enter, becoming one Participant in each. An Event can have **Branding**: a banner, a logo and a main and an accent color, all set by an Event Admin and shown only on public pages (the Event page and its Tournaments' pages), never on staff screens; the banner (or else the logo) is also the Event page's image in link previews, and its Tournaments' pages get a generated card in its colors. An Event has a **time zone**, the venue's, which its Tournaments' start times are in. An Event has its own Event Admins and Event Organizers. Each Tournament can still have staff of its own, who only run that Tournament. An Event Admin can set a **maximum Tournaments per Player** on it.
An Event is **Unpublished** while it's being set up and **Published** once it's announced. Its Tournaments can't be seen until it's Published, and Publishing one of its Tournaments, or starting one, publishes the Event too. Publishing the Event publishes all its Tournaments with it, and Unpublishing or deleting it applies to all of them too, whatever their state. A Tournament added to a Published Event later stays Unpublished until its own Admin publishes it. An Event can be deleted from any state, with Tournaments in it. Its status is never set, only worked out from its Tournaments: **Upcoming** until one of them starts, **In Progress** after that, and **Completed** once all of them are Completed.
_Avoid_: Series, weekly, monthly, meet, Event champion (nothing is combined across an Event's Tournaments)

**Event Admin**:
A User who is an Admin of every Tournament in an Event, including ones added later, and who manages the Event itself. An Event Admin can't be narrowed to some of its Tournaments: someone who should run only some of them gets roles in those Tournaments instead.
_Avoid_: Event owner, head TO

**Event Organizer**:
A User who is an Organizer of every Tournament in an Event, such as a floating bracket runner who helps wherever Matches are backing up.
_Avoid_: Floater, event staff

**Title**:
The video game a Tournament is played in. A Tournament is for exactly one Title. The list of Titles starts from a seeded set, and a Site admin can add to it by typing a name no Title matches (near-duplicates are refused). Each Title has a default First To (2, or 3 for games usually played to three), which the Tournament's default Stage starts with.
_Avoid_: Game (a Game is one game inside a Match), videogame

**Format**:
The rules a Stage is played by: **Single Elimination**, **Double Elimination** or **Round robin**. Stages can come in any order (ADR-0008), and consecutive elimination Stages with the same Format are one Bracket. A Tournament's Format is read from its Stages: each Round robin Stage and each Bracket in order, such as "Round robin → Round robin → Double Elimination". The create form and Settings offer five presets (Single Elimination, Double Elimination, Round robin, Round robin → Single or Double Elimination) as starting points.
_Avoid_: Type, mode, style

**Bracket**:
One complete elimination bracket made up of a run of consecutive elimination Stages with the same Format. Stages and Pools are slices of it, not brackets of their own (see ADR-0002). A Tournament has no Bracket, one, or several (ADR-0008): next to each other they have different Formats, such as Single Elimination Pools into a Double Elimination Bracket. A Bracket that starts the Tournament holds every Participant; any other holds the Qualifiers of the Stage before it, placed by their Entry Seed.
_Avoid_: Full bracket, tree, draw

**Projected Bracket**:
The Bracket as it would resolve if the higher Seed won every Match, laid out from the current Participants, Seeds and Stages. Before the first Stage starts it shows Pools, Byes and every Participant's path, and can change until the Tournament starts. Admins see it through Preview Bracket, and everyone can see it once the Tournament is Published. While the Tournament runs, it's projected from the current results: Completed Matches keep their real results and only the Matches still to be decided assume the higher Seed wins. Any Bracket can show it with "Show projected results". A slot in it is _projected_ because it assumes Seeds win, which is different from _provisional_ (it follows Queued reports).
_Avoid_: Draft bracket, tentative bracket

**Stage**:
One phase of a Tournament, with its own Format: a span of Rounds of the Bracket ending at a Cut, or a Round robin Stage made of Round robin Pools. "Pools", "Top 48" and "Top 8" are names an Admin gives a Stage, not separate concepts. A Stage goes from **Draft** (in the first Stage, Seeds can be changed freely) to **Started** (an explicit action that locks its Participants: an Admin presses Start, or an Admin or Organizer records the result of a Match that would be Ready, which asks first and starts the Stage with that result) to **Completed**. The next Stage can only start once every Pool in the previous Stage is complete. An Admin adds Stages of any Format in the Stages editor, which changes the Tournament's Format with them. A new Tournament starts with one Stage named "Bracket" (one Pool, no Cut, so it runs the whole Bracket), with First To taken from its Title's default. An Admin can rename, edit or delete it and add Stages around it. If the Admin changes the Title in Draft, its First To follows the new Title's default, unless the Admin has already changed it by hand.
_Avoid_: Phase, round, bracket

**Pool**:
One section of a Stage, played on its own. In an elimination Stage it's a section of the Stage's part of the Bracket, and Pool sizes can differ because of Byes. A **Round robin Pool** is 3 to 8 Participants who each play every other once; Participants are snaked into the Stage's Pools by Seed (any number of Pools), so sizes differ by at most one. Either way, which Pool a Participant lands in follows from their Seed, so moving someone to another Pool means changing their Seed. A Stage like Top 48 has exactly one Pool. A Pool is complete once its Qualifiers are known: in a Round robin Pool, when its last Match is Completed.
_Avoid_: Group, division, flight

**Cut**:
How many Participants a Stage sends on to the next Stage, such as "the first Cut is Top 32". A Cut has to be a point the Bracket naturally passes through: in Double Elimination, Top 32 is 16 still in the Winners Bracket plus 16 in the Losers Bracket, and Top 48 is 16 plus 32. The Admin sets the Cut and the number of Pools (always a power of two), and the number of Qualifiers per Pool follows from those two. In a Round robin Stage it's the other way round: the Admin sets the number of Pools and the Qualifiers per Pool, which are the same for every Pool, and the Cut is their product.
_Avoid_: Top N (fine as a Stage name), advancement count

**Qualifier**:
A Participant who makes it out of a Pool into the next Stage. In Double Elimination, they leave from either the Winners Bracket or the Losers Bracket and start the next Stage on that same side. Inside a Bracket, their slot in the next Stage is the slot they hold in the Bracket, so it depends on where they qualified from, not on their Seed. A Qualifier from a Round robin Pool is one of its top Finishes. At a hand-over (out of a Round robin Stage, or out of a Bracket into a Round robin Stage or a Bracket of the other Format) Qualifiers enter the next Stage by their Entry Seed, and a Double Elimination Bracket entered that way starts everyone in the Winners Bracket.
_Avoid_: Advancer, survivor

**Seed**:
A Participant's starting rank, which places them in the Bracket and decides who they meet first. Seeding happens once for the whole Tournament: an Admin sets Seeds by hand before the first Stage starts. While in Draft, the seeded Participants are always 1 to N: removing one moves those below up. Stages inside a Bracket are never re-seeded. At a hand-over into or out of a Round robin Stage, Qualifiers get an Entry Seed, which the engine works out and nobody sets. In a Stage after a hand-over, "Seed" means the Entry Seed.
_Avoid_: Rank, rating, placement

**Entry Seed**:
A Qualifier's Seed in the Stage they enter at a hand-over. Out of a Round robin Stage: every 1st Finish ordered by Seed, then every 2nd Finish by Seed, and so on, with Qualifiers of the same Finish swapped so two from the same Pool are apart where possible (opposite halves of a Bracket, different Pools of a Round robin Stage). Out of a Bracket: Winners-side Qualifiers first, then Losers-side, each by Seed. Worked out by the engine when that Stage starts, never set by hand. The Participant's Tournament Seed doesn't change.
_Avoid_: Bracket Seed (its old name, for Round robin into a Bracket), re-seed, bracket position

**Bye**:
An empty slot in the Bracket when there are fewer Participants than slots. The Participant who would face it moves straight on. A Bye is not a Match.
_Avoid_: Walkover, free win

**Round**:
One column of Matches in the Winners Bracket or Losers Bracket. Later Rounds are named by how many Participants are still in the Tournament when they start, counted on a full Bracket: "Winners Semis" (8 left), "Winners Finals", "Losers Top 8", "Losers Quarters" (6 left), "Losers Semis", "Losers Finals"; in Single Elimination "Quarters", "Semis", "Finals". Earlier Rounds are numbered, such as "Round 2" or "Losers Round 3". A Round robin Pool has Rounds too, in which everyone plays at most once, numbered "Round 1", "Round 2"… within the Pool; with an odd number of Participants one sits out each Round, which isn't a Bye. Where naming starts is the Tournament's **Name Rounds from** setting: Top 8 (the default), Top 16, Top 32 or Off (every Round numbered). An Admin can also give any Round a **custom name** ("Pools Finals"), which replaces the generated one everywhere. It belongs to the Round for the whole Bracket, and is cleared when the Format or the Bracket's size changes.
_Avoid_: Game, stage

**Winners Bracket**:
The side of a Double Elimination Bracket for Participants who haven't lost yet.
_Avoid_: Upper bracket, winners side

**Losers Bracket**:
The side of a Double Elimination Bracket for Participants with one loss. A second loss knocks them out.
_Avoid_: Lower bracket, losers side

**Grand Finals**:
The Match between the winner of the Winners Bracket and the winner of the Losers Bracket. Only the last Stage ever reaches it, when it's a Double Elimination Stage.
_Avoid_: Finals, GF

**Grand Finals Reset**:
A second Grand Finals Match, played when the Participant from the Losers Bracket wins the first one. An Admin can turn it on or off for each Tournament. It's on by default.
_Avoid_: Bracket reset, true finals

**Standings**:
The order of a Round robin Pool's Participants: most Matches won first, then the Stage's Tie-breakers among those level, with Participants DQ'd from the Tournament below everyone who wasn't. Shown "so far" while the Pool runs, with each Participant's Matches and Games won and lost. Worked out from confirmed results only, never stored.
_Avoid_: Table, leaderboard, ranking, Placement (a Placement is in the whole Tournament)

**Finish**:
A Participant's position in their Round robin Pool's Standings once its last Match is Completed: 1st, 2nd and so on. A Pool's top Finishes are its Qualifiers.
_Avoid_: Pool placement, rank

**Tie-breaker**:
A rule that orders Participants in a Round robin Pool with the same number of Matches won: **Head-to-head** (Matches won between them), **Game difference**, **Games won** and **Seed**. The Admin picks which of the first three to use and in what order, for each Round robin Stage. Seed is always last, so every tie is decided and an Organizer never orders one by hand. When a Tie-breaker splits a tied group, each part still tied starts again from the first Tie-breaker.
_Avoid_: Tiebreak, tiebreaker rule, seeding

### Matches

**Match queue**:
The Matches an Organizer can act on now: every Ready and In Progress Match in started Stages, earliest Round first, which can be narrowed to one Pool. A Round robin Match whose Participant is playing another Match is marked as such. Pending and Completed Matches aren't in it.
_Avoid_: Call list, schedule, station queue

**Match**:
One contest between two Participants inside a Pool. It ends with a winner and either a Score or a DQ. A Match moves through **Pending** (waiting on an earlier Match for a Participant), **Ready** (both Participants known; every Round robin Match is Ready as soon as its Stage starts), optionally **In Progress** (called to play, set by an Organizer), and **Completed**.
_Avoid_: Set, game, fixture, heat

**Game**:
A single game inside a Match. Only the number of Games won is recorded, not each Game.
_Avoid_: Round (a Round is a different thing in a bracket)

**Score**:
The number of Games each Participant won in a Match, such as 3–1 or 2–0.
_Avoid_: Result (a Score is one part of a result)

**First To**:
How many Games a Participant needs to win a Match. Each Stage has a default (for example, First To 2) that an elimination Stage can raise for its Top N Matches (a Round robin Stage uses its default for every Match) (for example, First To 3 for Top 3: Winners Finals, Losers Finals and Grand Finals). A Match is in the Top N when everyone in it is sure to finish in the top N Placements.
_Avoid_: Best-of (fine in UI copy, but First To is the stored value)

**DQ**:
A Match outcome where an Organizer disqualifies one Participant from that Match: the opponent wins, and no Score is recorded. A DQ only decides that one Match. A Participant DQ'd in the Winners Bracket drops to the Losers Bracket and can still play there. A DQ doesn't count as a played win in rankings, and an Organizer can undo it.
_Avoid_: Forfeit, walkover, no-show, drop

**DQ from the Tournament**:
A Participant is removed from the rest of a Tournament: their current Match and every Match they'd still play end as DQs. In a Round robin Pool, their results already played stand, and they drop below everyone in the Pool who wasn't DQ'd, so they can't qualify. An Organizer can undo it.
_Avoid_: Drop, withdrawal, ban

**Queued report**:
A result or a DQ in a Match that an Organizer entered while the device had no connection and that hasn't been sent yet. Queued reports are kept in order in the page's memory and sent once the connection returns. A report can depend on an earlier one, because its Match only became Ready through that report's winner. If the server rejects a Queued report it becomes a **Conflict**, and the reports that depend on it are held until the Organizer chooses Correct instead or Discard.
_Avoid_: Offline report, pending report, draft report, saved report

**Provisional**:
A result, or a Match slot, drawn on an Organizer's device from Queued reports and not yet confirmed by the server. Only that Organizer sees it. Provisional results advance the Bracket on their device (so the next Match becomes Ready and reportable) as far as the end of the current Stage. Spectators and other Organizers only ever see confirmed state.
_Avoid_: Pending (a Match status), projected (assumes Seeds win), unsaved

**Placement**:
A Participant's finishing position in a Tournament. Everyone knocked out in the same Round of the Bracket shares the same Placement (5th, 7th, 9th, 13th, 17th, 25th, 33rd, 49th…), no matter which Pool they were in. The Bracket has no tie-breaks. Placements are worked from the last Stage back: everyone who reached a later Stage places above everyone who left at an earlier one. In a Round robin last Stage a Participant's Placement is their Finish. Everyone who didn't qualify out of a Round robin Stage shares a Placement with everyone of the same Finish in its other Pools. A Participant knocked out by a DQ gets the Placement of that Round (or Finish), unless they never played a Match, in which case they get no Placement.
_Avoid_: Rank, standing (Standings are within a Round robin Pool), result

### People

**Participant**:
One entry in one Tournament: whatever gets seeded, holds a slot in the Bracket and plays Matches. It has its own Entry Name. For now a Participant is always one Player. Later it can be a team. A Player can be at most one Participant in a given Tournament. Once a Stage starts, its Participants can't change.
_Avoid_: Entrant, competitor, player (when you mean the slot-holder)

**Registration**:
One Player's entry into an Event, holding every Tournament of that Event they've entered. Each of those Tournaments has one Participant for them. A Player has at most one Registration per Event. It belongs to the Player, not to a User. A Player linked to a User manages it through that link. It's created when the Player registers or when an Admin adds them to one of the Event's Tournaments. Tournaments can be added to it or dropped from it until each one starts. A Registration with no Tournaments left is removed. A standalone Tournament has no Registrations: registering for one just creates the Participant. The Event page manages every entry in its Event, one **entry row** per Tournament.
_Avoid_: Sign-up, entry (a Participant is the entry in one Tournament), ticket

**Check-in**:
A Participant confirming they're actually there, before the Tournament starts. It's an option each Tournament can turn on (an Event can set the default its new Tournaments start with, which only applies when a Tournament is created), and an Admin opens and closes it by hand while the Tournament is in Draft. Opening it closes registration for that Tournament. A Player checks themselves in, or an Organizer checks them in. Closing check-in removes nobody: the Admin chooses to remove those who didn't check in.
_Avoid_: Attendance, confirm, roll call

**Entry Name**:
The name a Participant appears under in one Tournament. The same Player can use different Entry Names in different Tournaments (a new tag or character). There's one per Tournament, pre-filled when entering from the Player's last Entry Name in that Event, or else the Player's name. **Use this name for all my entries** sets one Entry Name on a Player's Draft entries in an Event in one atomic operation, reporting how many it changed and skipped.
_Avoid_: Display name, tag, alias, handle

**Entry row**:
One Tournament's line on a Player's entry screens, shown the same on the Event page, the Tournament page and the home "Entered" section. It has **Enter**, **Rename**, **Drop** and **Check in** for that one Tournament, and says in text why an action isn't available. An entered row never disappears, and a started Tournament's row is read-only. Drop is always confirmed, and the confirmation says when the Player can't re-enter.
_Avoid_: Registration (that's the Player's whole entry into an Event), ticket, batch

**Maximum Tournaments per Player**:
An optional Event setting: the most of the Event's Tournaments one Player can be entered in, for example 3 of 11. Empty means no limit. The server enforces it for self-registration, counting every entry the Player holds in the Event, including ones an Admin added for them. An Admin can still add a Participant over it, with a warning. Lowering it removes nobody: Players already over keep their entries and can't add more. There's no cap on Participants per Tournament.
_Avoid_: Cap, quota, entry limit

**Player**:
A real person who competes, the same Player across every Tournament they enter. An Admin can create one just by typing in a name, and it doesn't need to be linked to a User. A User has at most one Player linked to them, created the first time they register for a Tournament or Event. A Player an Admin typed in is never linked to a User afterwards (claiming one is deferred). An Admin can only pick Players an Admin typed in: a User's own Player is left out of Add Participant (search and server), and the User enters by registering. An Admin who adds by hand someone who also has an account creates a separate Player for them.
_Avoid_: Entrant, gamer, user

**User**:
Someone with a TournamentArc account. Anyone with a Discord account can become one (ADR-0005), and any User can create Tournaments and Events, up to a daily limit. A User can be linked to one Player, but a Player doesn't need a User. A User's avatar is the picture they uploaded, or their Discord one if they haven't (or have removed theirs); signing in again never replaces an uploaded one.
_Avoid_: Account, member, player

**Admin**:
A User who controls a Tournament's structure: its Format, Stages, Pools, Seeds and Cuts, and starting each Stage with Start. This is the person the scene calls "the TO". A Tournament can have several Admins, and an Admin can do everything an Organizer can.
_Avoid_: Owner, host, TO

**Site admin**:
A User who runs the site itself, not any one Tournament: the Discord users named in the `SITE_ADMIN_DISCORD_IDS` setting. A site admin can add a Title and Take down any Tournament, Event or Image (from the public pages, or from the Take down page at `/admin/take-down`, where they paste a link), and isn't held to the daily limit on creating them. Being a site admin gives no role in any Tournament.
_Avoid_: Admin (an Admin runs one Tournament), superuser, moderator

**Take down**:
A site admin removing a Tournament, Event or Image, in any state, that breaks the site's rules. They do it from the public Tournament and Event pages or from the Take down page (`/admin/take-down`), where they paste a link or a slug. It works like an Admin deleting a Tournament: treated as not existing everywhere, its staff included, with its slug kept reserved. Taking down an Event takes down its Tournaments too. An Image taken down stops being served at once, and a User whose avatar it was shows their Discord one. It's undone only in the database.
_Avoid_: Ban, moderate, delete (an Admin deletes their own Tournament)

**Organizer**:
A User who runs Matches during a Tournament: calling Matches, reporting and correcting results, and DQing Participants. Recording a result in a Stage that is ready to start also starts it, after a confirmation; an Organizer has no other way to start a Stage. This is the person the scene calls the bracket runner or pool runner. A Tournament can have several Organizers, all reporting at the same time.
_Avoid_: Staff, reporter, bracket runner, TO

**Staff Invite**:
A link an Admin creates to make someone an Admin or Organizer of one Tournament. The first User to sign in through it gets that role, and the link can't be used again. It expires after 7 days, and an Admin can revoke it before then.
_Avoid_: Invitation code, join link
