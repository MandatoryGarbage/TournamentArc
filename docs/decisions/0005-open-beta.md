# 0005: Open beta

- **Status:** Accepted
- **Date:** 2026-12-07
- **Revises:** [ADR-0004 Closed-beta deployment](0004-closed-beta-deployment.md) (invite-only sign-up, and how releases reach staging)

The closed beta runs on staging (ADR-0004), with sign-up limited to an allowlist of Discord ids. It's tagged
`v0.1.0`. The next release, **v0.2.0**, adds Events ([events spec](../specs/events.md)) and self-registration
with check-in ([registration spec](../specs/registration.md)), and turns the closed beta into an **open beta**.
Self-registration is pointless while only allowlisted Discord ids can become Users, so the two go together.

There is still only one environment. Production was never provisioned, and staging is where the beta lives,
closed now and open after v0.2.0. Railway deploys `main` to it on every merge that passes CI.

## Decision

**Sign-up opens fully.** Anyone with a Discord account can become a User, and any User can create Tournaments
and Events. Discord stays the only way to sign in. At cutover `BETA_ALLOWED_DISCORD_IDS` is unset. The code
that reads it stays, as a kill switch: setting it again closes sign-up to new Users if the open beta is abused.

**Moderation is small.**

- A site admin can **Take down** any Tournament or Event, in any state. It's a soft delete that works like an
  Admin deleting a Tournament: treated as not existing everywhere, slug kept reserved. Taking down
  an Event takes down its Tournaments. A site admin does it from the Take down control on the public Tournament and Event pages, or, for one that's Unpublished, from the **Take down page** (`/admin/take-down`), where they paste a link or a slug. It's undone only in the database, and the Users involved aren't told.
- Each User can create **100 Tournaments and Events combined in any rolling 24 hours**. Site admins are exempt.
  Hitting the limit says when they can create again.
- Banning Users is left until it's needed.

**Accounts and data.** Account deletion is done by hand, on request through the feedback link. A deleted
User's Player stays, because Brackets can't lose people, but it's unlinked. The privacy and terms pages (#145)
must be live before sign-up opens.

**`noindex` stays until 1.0.** Bracket links shared on Discord are how people find Tournaments, and unfinished
pages stay out of search results.

**A release branch holds the next release.** `main` stays what the live beta runs. v0.2.0 is built on
`release/0.1`:

- Feature pull requests target `release/0.1` and are squash-merged, as on `main`.
- Beta hotfixes go to `main` first, and `main` is then merged into `release/0.1`, so the two never drift far.
- CI runs on pushes to `release/**` as well as `main`. The repository's plan has no branch protection, for
  either branch, so the rules above are kept by habit.
- At cutover, `release/0.1` merges into `main` with a merge commit, keeping each feature's history, and the
  merge commit is tagged `v0.2.0`. Railway then deploys it like any other commit on `main`.

**The cutover is rehearsed on real data.** Without a second environment, the first time v0.2.0's migrations
meet real data would be the cutover itself. So before merging, last night's off-site backup is restored into a
local database, every migration on `release/0.1` is run against it, and the app is used on top of it in the
browser. The steps are tracked in the open-beta tracking issue.

## Alternatives considered

- **Keep the allowlist for creating Tournaments, open it only for Players.** It keeps control over who runs
  Tournaments, but the open beta is meant to let anyone run one. Moderation and the creation limit cover abuse,
  and the allowlist can come back as the kill switch.
- **Feature flags on `main`, no release branch.** No long-lived branch, and the features could be tried on
  staging by site admins before launch. It was turned down in favour of keeping `main` exactly what the beta
  runs, with unfinished work kept off it entirely.
- **A second Railway environment deploying `release/0.1`.** It would give a real place to try the release
  before cutover, at the cost of another database, Redis, Discord application and set of secrets to keep in
  step. The rehearsal on a restored backup covers the riskiest part, the migrations.
- **A `staging` branch that Railway deploys, with `main` for integration.** The same arrangement as the release
  branch with the names swapped, plus a Railway change and a rewrite of ADR-0004.
- **Lifting `noindex` for the open beta.** Discoverability doesn't need search engines yet, and indexed beta
  pages would outlive the beta.

## Consequences

- `release/0.1` and `main` diverge for weeks. Every hotfix needs the merge forward, and the cutover merge is
  large. Migrations still follow ADR-0004's expand-then-contract rule, because the cutover deploys them while
  the previous release is serving.
- Nothing in v0.2.0 runs on a real deployment until the cutover. Browser testing happens locally, against
  seeded data and, before cutover, against the restored backup.
- Strangers can create content on the site. Site admins are the only moderators, and they have to watch for it.
- ADR-0004's "Sign-up is invite-only" applies until the cutover, and the promotion to production it describes
  stays unbuilt until a production environment exists.
