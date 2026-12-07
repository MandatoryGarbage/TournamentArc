# 0004: Closed-beta deployment

- **Status:** Accepted. Sign-up and releases revised by [ADR-0005](0005-open-beta.md) from v0.2.0
- **Date:** 2026-12-04, revised 2026-12-05 after the first staging deploy

ADR-0001 left hosting as "Railway or Fly.io first; later AWS". This record picks a host and sets out how
TournamentArc gets built, released, backed up and watched for a closed beta. A closed beta here means a small
group of invited Users who run real Tournaments, while anyone can still open their Published pages.

Staging has run on Railway since 2026-12-05 (`docs/deployment.md` has the steps that were actually taken). The
decisions below are revised to match what that deploy showed.

## Decision

**Host: Railway.** One Railway project, `tournamentarc`, holds four services: `web` (Next.js), `realtime`
(Socket.IO), Postgres and Redis. Postgres and Redis are reachable only on the project's private network. The
project has two environments, **staging** and **production**, each with its own database, Redis, secrets and
Discord application.

**Addresses.** The domain is `tournament-arc.games`, bought through Railway, which also runs its DNS. Staging is
`staging.tournament-arc.games` with realtime at `live.staging.tournament-arc.games`. Production is the bare
domain, `tournament-arc.games`, with realtime at `live.tournament-arc.games`. Production doesn't get a `beta.`
name, because bracket links shared during the beta should keep working after it ends. `BETTER_AUTH_URL`,
`WEB_ORIGIN` and `REALTIME_URL` are set from these addresses.

**Images are built once and promoted.** GitHub Actions builds one Docker image per app (`apps/web`,
`apps/realtime`) on every push to `main` and pushes them to GitHub Container Registry, tagged with the commit.
Staging deploys those images automatically. Production deploys the same images, already checked on staging,
when someone runs a manual workflow. Nothing is rebuilt for production. Until that workflow exists (#140),
staging is deployed with `railway up`, which builds the same Dockerfiles on Railway.

**Staging deploys from GitHub (changed 2026-12-06).** Staging no longer deploys the GHCR images. Railway builds
and deploys it from `main` itself, with Wait for CI on, so a commit deploys only after its checks pass. No
workflow waits for that deployment: Wait for CI counts every check on the commit, so such a job and Railway would
wait for each other. Railway's health checks gate the switch, and its commit statuses report the result. A
commit that reaches `main` has already passed CI on its pull request, so it counts as deployable, and this needs
no image switching and no registry access on staging. Production is unchanged: it never deploys by itself, only through the manual workflow and
the GHCR images, and its services have no repo connected. The cost is that production runs a different build
of the commit than staging did, from the same Dockerfiles. Those only differ if something changes at build
time, which nothing does today, since environment-specific settings are read when the app runs.

For one image to serve both environments, the browser gets the realtime address when the page runs, not when
it's built: the web app reads `REALTIME_URL` on the server and passes it down to the page. This worked on staging
across two different hostnames.

**Service settings live in Railway, written down in the repo.** Railway no longer accepts `railway.toml` or
`railway.json` and wants infrastructure defined in `.railway/railway.ts` instead. For now, the health checks, the
pre-deploy command and `RAILWAY_DOCKERFILE_PATH` are set in each service's Railway settings, and
`docs/deployment.md` records every value. Moving them into `.railway/railway.ts` is a follow-up, and a must before
production, so that the two environments can't drift apart.

**The pre-deploy step migrates and seeds.** Before a new release takes traffic, the web service runs one
command: `prisma migrate deploy`, then the idempotent Titles seed. Railway runs the pre-deploy command without a
shell, so the image ships a single script that does both, not a `cd … && …` chain. The old release keeps serving
while it runs, so a migration has to work with the code already deployed: add first, remove in a later release
(expand, then contract). Migrations only go forward. Rolling back means redeploying the previous image, which
works because the schema is still compatible with it.

**Sign-up is invite-only.** Sign-in with Discord only creates a User whose Discord account is on the beta
allowlist. Existing Users keep signing in. Published Tournaments stay public, because sharing bracket links
on Discord is part of what the beta tests. Every page sends `noindex` until the beta ends.

**Backups: off-site dumps now, Railway's own later.** Railway's volume backups need a Pro workspace, so for now
the only backup is a scheduled job on the private network that takes a nightly `pg_dump` to object storage with
another provider, keeping 14 days. That job (#144) has to run in production before the first tester signs in.
When the workspace moves to Pro, volume backups are turned on as well, and the off-site dump stays. Before the
beta opens, one dump is restored into staging to prove the restore works.

**Watching it.** Both services expose a health check (`/api/health` and `/health`) that also checks Postgres
or Redis, and Railway waits for it before switching traffic to a new release. An outside uptime monitor checks
production every minute. Server and browser errors from both apps go to Sentry. Logs stay in Railway.

## Alternatives considered

- **Fly.io.** Its Managed Postgres includes high availability, automated backups and point-in-time restore,
  which beats a Postgres container on a volume. But Redis would come from a separate provider (Upstash) or a
  self-run Machine, and with one developer, having every service in one project with private networking
  counts for more. The Dockerfiles keep moving to Fly a matter of configuration, not code.
- **AWS now (ECS Fargate, RDS, CDK).** This is ADR-0001's long-term target, and it's still worth doing for the
  portfolio. For a beta it means weeks of infrastructure before the first tester signs in. It stays the next
  step after the beta.
- **Railway building from the repo with Railpack.** Less setup, but each environment builds its own
  artifact, the build isn't portable, and production would run something that was never on staging.
- **Keeping `NEXT_PUBLIC_REALTIME_URL` and building one image per environment.** It's a smaller change, but
  then what staging checked isn't what production runs.
- **Gating the whole site during the beta.** It hides unfinished work, but testers couldn't share bracket
  links with their communities, and that sharing is the main flow being tested.
- **Seeding Titles by hand or in a data migration.** Staging's Titles were inserted by hand in Railway's data
  tab, which nobody should have to repeat. A data migration would freeze the list in SQL, while the seed already
  exists, skips Titles that are there, and stays the one place the starting list lives.

## Consequences

- Every migration from now on has to be safe against the release before it. A column rename becomes three
  steps: add the new column, switch the code over, drop the old one.
- Railway's private network means the database is never on the internet. Ad-hoc queries go through Railway's
  data tab or `railway ssh` (which needs a registered SSH key), not a public port.
- Until `.railway/railway.ts` exists, a service setting changed in the dashboard isn't in version control.
  Change one, and `docs/deployment.md` changes with it.
- On the trial plan there are no volume backups. Production waits for either the off-site dump or a Pro
  workspace, preferably both.
- Railway has no uptime guarantee on its standard plans, and neither does Fly.io. A short outage during
  the beta is acceptable, and the uptime monitor makes sure we hear about it first.
- Two Discord applications (staging and production) and two sets of secrets have to be kept in step by hand.
- A new domain takes a while to resolve everywhere. On staging the `.games` registry took about 15 minutes, and
  cached "doesn't exist" answers lasted longer. Set up production's domain days before launch, not on the day.

## Work

Tracked in issue #146 (Closed beta launch): images and health checks (#138), the realtime address at run time
(#139), the deploy workflow (#140), provisioning (#141), invite-only sign-up (#142), error tracking and uptime
(#143), off-site backups (#144), privacy, terms and feedback (#145), the pre-deploy seed (#148) and
`.railway/railway.ts` (#149). Two security bugs, #136 and #137, are fixed before the first tester signs in.
