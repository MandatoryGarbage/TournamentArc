# 0003: Offline reporting runs the bracket engine on the client

- **Status:** Accepted
- **Date:** 2026-12-03

An Organizer whose page is already open can keep reporting results and DQs in a Match after the connection drops. The reports are kept as **Queued reports** in the page's memory and sent in order once the connection returns (ui-core §6.9, issue #72).

In practice one person usually runs a whole Bracket, so reporting one Match has to make the next one reportable. We therefore run `reportResult` from `packages/bracket-engine` in the browser, on a snapshot of the started Bracket, so Queued reports advance the Bracket locally. What that produces is **Provisional**: drawn on that device only, marked "Not sent", and never shown to anyone else.

Replay is sequential and ordered. Each report uses the Match `version` from the previous server response and is sent only if the server's Match still has the same two Participants. An identical server result counts as sent. Any other rejection makes the report a Conflict, holds the reports that depend on it, and waits for the Organizer to choose Correct instead or Discard. Nothing is overwritten silently (ui-core §6.7).

## Alternatives considered

- **Queue only Matches that are Ready on the page.** No local engine and no dependencies between reports, but the Organizer couldn't report past the first Round without a connection.
- **Last write wins on replay.** Simple, and silently overwrites another Organizer's report.
- **Send all queued reports in parallel.** Faster, but a dependent report's `version` isn't known until its upstream report has landed.
- **Persist the queue (IndexedDB) and add a service worker.** Survives reloads and cold starts, but it's a much larger piece. Persistence was added later (see Revisions); the service worker is still left out.

## Consequences

- The engine has to stay pure and framework-free (as ADR-0001 already requires), because it now ships to the browser.
- Staff screens need a snapshot of the full started Bracket, not just the Match queue, and replace it on every resync.
- Only report a result and DQ in a Match can be queued. Corrections and DQ from the Tournament need the server's preview and stay online-only, and a Stage boundary ends the chain because starting a Stage is a server action.
- ~~A reload or closed tab loses the queue.~~ Superseded by the 2026-12-06 revision: the queue is saved in IndexedDB.
- When a router refresh or Link fetch fails, the Next.js App Router falls back to a full browser navigation, which would lose the queue. So staff screens start no refresh while offline or while reports are waiting (the owed refresh runs on resync), and links in the page are held while offline. A refresh that is already in flight when the connection drops still navigates away. This mostly happens in the first second after a manage page loads. Next's experimental `useOffline` would close the gap, but it also makes every Server Action wait and retry instead of failing with Retry (ui-core §6.8), so it's left to a follow-up issue. The 2026-12-06 revision makes this gap harmless instead.

## Revisions

### 2026-12-06: the queue is saved in IndexedDB (issue #134)

The queue no longer lives in the page's memory only. Every change writes the unconfirmed reports and their owner to IndexedDB, one record per Tournament and User, and a `manage` page restores the queue for the signed-in User when it mounts. This closes the in-flight-refresh gap above without `experimental.useOffline`: when Next hard-navigates to the browser's offline page, nothing is lost, and reopening the page when back online restores and sends the queue.

- **Owner check.** A saved queue is loaded only for the User who entered it (the rule from #136). Another User on the same device neither sees nor sends it, and doesn't overwrite it: the key includes the User's id, and the owner is checked again on load. It stays stored until its owner returns.
- **Re-checked on restore.** The queue is projected over the fresh snapshot with the usual rules, so reports that no longer fit become Conflicts. Reports that were mid-send come back as Queued and the lost-response check settles them.
- **Sign-out** with reports not sent asks first and keeps them stored.
- **Cleared** when the queue is empty and when the Tournament is not found. A Tournament page that returns 404 never mounts the provider, so a record for a deleted Tournament can only be cleared when the provider can ask the server; until then it sits unused.
- **Still out of scope:** the service worker, so opening the app with no connection remains unsupported.
- The cost is local data: report contents (Match ids, Scores, Participant ids) stay on the device after a sign-out until the owner sends them or discards them.
