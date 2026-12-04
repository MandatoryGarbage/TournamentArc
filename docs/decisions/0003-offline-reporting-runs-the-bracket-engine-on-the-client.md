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
- **Persist the queue (IndexedDB) and add a service worker.** Survives reloads and cold starts, but it's a much larger piece. Left as a later ticket.

## Consequences

- The engine has to stay pure and framework-free (as ADR-0001 already requires), because it now ships to the browser.
- Staff screens need a snapshot of the full started Bracket, not just the Match queue, and replace it on every resync.
- Only report a result and DQ in a Match can be queued. Corrections and DQ from the Tournament need the server's preview and stay online-only, and a Stage boundary ends the chain because starting a Stage is a server action.
- A reload or closed tab loses the queue. The "leave this page?" warning is the only protection until persistence exists.
- When a router refresh or Link fetch fails, the Next.js App Router falls back to a full browser navigation, which would lose the queue. So staff screens start no refresh while offline or while reports are waiting (the owed refresh runs on resync), and links in the page are held while offline. A refresh that is already in flight when the connection drops still navigates away. This mostly happens in the first second after a manage page loads. Next's experimental `useOffline` would close the gap, but it also makes every Server Action wait and retry instead of failing with Retry (ui-core §6.8), so it's left to a follow-up issue.
