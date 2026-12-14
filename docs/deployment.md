# Deploying to Railway (staging)

What was actually done for the first trial deploy (issue #141, plan in ADR-0004). Production, the GHCR
promote workflow (#140), the invite allowlist (#142), Sentry (#143) and off-site backups (#144) are not
covered yet.

## What exists

Railway project `tournamentarc`, environment `staging`, these services, and one Storage Bucket, `images` (see "Image storage and the purge job"):

| Service      | Source                                                          | Notes                                      |
| ------------ | --------------------------------------------------------------- | ------------------------------------------ |
| web          | `apps/web/Dockerfile`, built by Railway from GitHub `main`      | pre-deploy migration, health `/api/health` |
| purge-images | `apps/web/Dockerfile`, built by Railway from GitHub `main`      | cron, daily at 03:17 UTC                   |
| realtime     | `apps/realtime/Dockerfile`, built by Railway from GitHub `main` | health `/health`                           |
| Postgres     | Railway template (postgres-ssl:18)                              | volume, private network only               |
| Redis        | Railway template (redis:8.2)                                    | volume, private network only               |

The build context is the repo root for both Dockerfiles.

## Steps

1. Install the CLI (`npm i -g @railway/cli`) and `railway login` (done by the owner).
2. Create the project and environment. A new project starts with a `production` environment, which was
   deleted because only staging is in scope:

   ```bash
   railway init --name tournamentarc
   railway environment new staging
   railway environment link staging
   railway environment delete production -y
   railway add --database postgres
   railway add --database redis
   railway add --service web
   railway add --service realtime
   railway domain -s web
   railway domain -s realtime
   ```

3. Service settings come from `.railway/railway.ts`, applied with the Railway CLI. The file holds the Dockerfile
   path (`RAILWAY_DOCKERFILE_PATH`), health checks, the web pre-deploy command, replicas, domains, the databases and
   their volumes, and the non-secret variables, with `${{...}}` references for `DATABASE_URL` and `REDIS_URL`. It
   renders the addresses from the environment's name: `staging.tournament-arc.games` and
   `live.staging.tournament-arc.games` on staging, `tournament-arc.games` and `live.tournament-arc.games` on
   production (ADR-0004, "Addresses"). Variables are managed, so a variable that isn't in the file is deleted by the
   next apply. Secrets are `preserve()`, which keeps whatever is set in Railway.

   ```bash
   railway link -p tournamentarc -e <staging|production>
   railway config plan --show-values   # preview; changes nothing
   railway config apply                # shows the plan again and asks before applying
   ```

   The first apply on a new environment (`railway environment new production`) creates the services, databases,
   volumes and domains. Set by the owner in the dashboard (never by an agent): `BETTER_AUTH_SECRET`
   (`openssl rand -base64 32`), `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` and `BETA_ALLOWED_DISCORD_IDS`. The
   Discord application's redirect URL is `https://<web domain>/api/auth/callback/discord`.

   The CLI treats a service with no `source` as "remove its source", so the file sets staging's (GitHub `main`,
   **Wait for CI** on) and gives none in production, where `promote.yml` sets the image. Check the plan never shows
   a `source.*` change before applying.

   On Windows, the `railway` package that evaluates the file starts `railway --version` itself, with no shell, so
   it can't run the npm `.cmd` shim and fails with "requires Railway CLI 5.42.1 or newer" whatever the version.
   It runs `$_` if set, so point that at the real executable first:

   ```powershell
   $env:_ = "$env:APPDATA\npm\node_modules\@railway\cli\bin\railway.exe"
   ```

   Avoid `railway variable list --kv`: it prints resolved secrets, database passwords included.

4. Check the health checks and pre-deploy command in the dashboard after the first apply. A failing pre-deploy command
   stops the deployment, and Railway waits for the health check before switching traffic.

   `predeploy.mjs` (source: `packages/db/src/predeploy.ts`, built into the web image) runs `prisma migrate deploy`,
   then `seedTitles`, which skips Titles that already exist. It exits non-zero if either step fails, so Railway stops
   the deploy, and a second run changes nothing.

5. The first deploys were `railway up -s web -d` and `railway up -s realtime -d` from the repo root. Staging now deploys from GitHub (see "Releasing, rolling back and migrations").

## Custom domain (staging)

The domain `tournament-arc.games` was bought through Railway (Railway-managed DNS). Staging uses
`staging.tournament-arc.games` (web) and `live.staging.tournament-arc.games` (realtime).

1. `railway domain staging.tournament-arc.games -s web` and
   `railway domain live.staging.tournament-arc.games -s realtime`. Railway created the CNAME and the
   `_railway-verify` TXT records itself, so creating them by hand fails as a duplicate.
2. Wait for the `.games` registry to publish a new domain (it did within about 15 minutes) and for public resolvers
   to drop their cached "doesn't exist" answer. A machine's own DNS cache can lag longer. Pinning the address checks it
   early: `curl --resolve staging.tournament-arc.games:443:<ip> https://staging.tournament-arc.games/api/health`.
3. In the Discord application, add `https://staging.tournament-arc.games/api/auth/callback/discord` as a redirect
   URL. Keep the old one until the switch is checked.
4. Set `BETTER_AUTH_URL=https://staging.tournament-arc.games` and
   `REALTIME_URL=https://live.staging.tournament-arc.games` on web, and
   `WEB_ORIGIN=https://staging.tournament-arc.games` on realtime. Setting a variable redeploys the service.

Checked afterwards in the browser: the page loads, sign-in returns to the new domain, and a Match reported in the staff queue
updates a second, never-reloaded tab live.

## Things that turned out differently from the plan

- **No `railway.toml`.** Railway rejects setting a config file path: "Config as Code (railway.json /
  railway.toml) is deprecated. Use Infrastructure as Code (.railway/railway.ts) instead." The settings live in
  `.railway/railway.ts`. Before that file existed they were set through the GraphQL API (`serviceInstanceUpdate`),
  because the CLI's `environment edit --service-config` reported "No changes to apply".
- **The pre-deploy command runs without a shell.** `["sh","-c","cd … && …"]` was rejected as invalid
  input, and `cd … && …` as one string made the first deploy fail with no logs. The image therefore
  has to be runnable as one plain command, so `node /app/migrate/predeploy.mjs` chains the migration and the
  seed itself.
- **Setting `RAILWAY_DOCKERFILE_PATH` is what selects the Dockerfile.** The API's `Builder` enum has no
  `DOCKERFILE` value, and the service config still reads `RAILPACK` afterwards.
- **Volume backups need a Pro workspace.** On the trial plan, `volumeInstanceBackupScheduleUpdate` fails with
  "only available for Pro workspaces". The off-site `pg_dump` in ADR-0004 (#144) was meant to cover that, but it
  isn't deployed, so **there are no database backups yet** (see "Off-site database backups").
- **Migrations don't seed, the pre-deploy script does.** A fresh database had no Titles, so creating a Tournament
  offered none, and on the first staging deploy they were inserted by hand in the dashboard's Postgres Data tab
  (ids `seed_<md5 of the name>`). `predeploy.mjs` now seeds them on every deploy.

## Verified on staging

Home page, Discord sign-in, creating a Tournament (after seeding Titles), adding four Participants, saving a
Stage and Seeds, Publish and Start Stage 1, then reporting a Match in the staff queue. A second tab on the
public bracket, never reloaded, updated to the result live through the staging realtime service, so
`REALTIME_URL` read at run time works across two Railway domains.

On the trial plan, a few minutes of light use showed web at about 140 MB memory and under 0.05 vCPU.

## Checking a deploy

```bash
curl https://<web domain>/api/health        # {"ok":true}
curl https://<realtime domain>/health       # {"ok":true}
railway logs -s web -d <deployment id>      # shows the pre-deploy migration output
```

## Error tracking and uptime monitoring (#143)

### Sentry

Web (server, edge and browser) and realtime report errors to Sentry when `SENTRY_DSN` is set. Set
these on **both** services in each Railway environment (the DSN is not a secret; the browser receives it):

```bash
railway variable set -s web 'SENTRY_DSN=<dsn>' 'SENTRY_ENVIRONMENT=staging'
railway variable set -s realtime 'SENTRY_DSN=<dsn>' 'SENTRY_ENVIRONMENT=staging'
```

Use `production` for `SENTRY_ENVIRONMENT` in the production environment. The release is the commit SHA:
Railway sets `RAILWAY_GIT_COMMIT_SHA` itself for deploys built from a commit, and `SENTRY_RELEASE`
overrides it (the deploy workflow can set it when it promotes an image). Nothing is baked into the
image, so the promoted image reports as `production` once that environment's variables say so.
Without `SENTRY_DSN` Sentry is off completely.

Source maps are not uploaded yet, so browser stack traces are minified; that needs the deploy
workflow (#140) and a Sentry auth token in CI.

### Uptime monitor

An outside monitor catches what Railway's own health checks can't (the whole project down, a broken
domain or certificate). Use any service that checks HTTP from outside and alerts by email or Discord
(UptimeRobot, Better Stack and Uptime Kuma all work). Create two monitors per environment:

| Monitor      | URL                                                        | Interval                 | Expect                   |
| ------------ | ---------------------------------------------------------- | ------------------------ | ------------------------ |
| web          | `https://<web domain>/api/health`                          | 1 minute                 | HTTP 200 (`{"ok":true}`) |
| purge-images | `apps/web/Dockerfile`, built by Railway from GitHub `main` | cron, daily at 03:17 UTC |
| realtime     | `https://<realtime domain>/health`                         | 1 minute                 | HTTP 200 (`{"ok":true}`) |

Both return 503 when their database (Postgres for web, Redis for realtime) is unreachable, so a plain
HTTP-status check is enough. Alert after two failed checks in a row to avoid noise from a redeploy, and
send alerts by email or to a Discord channel's webhook. For production, the domains are the ones from
the production environment. Creating the monitor account is part of provisioning (#141).

## Releasing, rolling back and migrations (#140)

Staging and production are deployed differently (ADR-0004, "Staging deploys from GitHub").

- **Staging** is built and deployed by Railway itself, from `main`. The `web` and `realtime` services in the
  `staging` environment are connected to this repo with **Wait for CI** on, so Railway starts a deployment only
  after every GitHub check on the commit has passed. No workflow touches staging. Railway switches traffic only
  once the pre-deploy migration and the health checks (`/api/health`, `/health`) pass, and it posts the result on
  the commit as the statuses `tournamentarc - web` and `tournamentarc - realtime` (for example "Skipped - CI check
  suite failed").

  Wait for CI counts **every** GitHub Actions check it finds on the commit, not just CI's `check`. `deploy.yml`'s
  jobs only appear on the commit once CI has finished, and Railway usually deploys before then (on `80c8196` it
  deployed while the `build` jobs were still queued). So a failed image build does **not** keep staging back.
  A check that has already failed on the commit does: `2bba663` was skipped with "CI check suite failed" because
  of an old failed Deploy job. So no workflow should wait for Railway's staging deploy on the same commit:
  whether Railway sees that job is a race, and if it does, the two wait for each other.

- **Production** never deploys by itself. `deploy.yml`'s `build` job builds `apps/web` and `apps/realtime` once per
  commit and pushes `ghcr.io/mandatorygarbage/tournamentarc-web:<sha>` and `…-realtime:<sha>` using the run's
  `GITHUB_TOKEN`. `.github/workflows/promote.yml` is run by hand (Actions → Promote to production → Run workflow)
  with the full commit sha. It waits for approval on the `production` GitHub environment, then releases those
  images with `.github/actions/railway-release` and smoke-checks production. The production services must have no
  repo connected, so nothing else deploys them.

Production therefore runs the GHCR image of a commit, while staging ran Railway's own build of the same commit
from the same Dockerfiles. They match unless something differs at build time.

`railway-release` is not working yet: its `railway environment edit --service-config <service> source.image …`
answers "No changes to apply" without changing anything (the same thing happened when staging was first set up,
see "Things that turned out differently"), so it has to set the image another way before production can be
promoted.

The web service's pre-deploy command runs the migrations before the new release takes traffic, in both
environments.

### Setup the workflows need

| Where                                | What                                                                                                          |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| GitHub environment `production`      | Secret `RAILWAY_TOKEN_PRODUCTION`, and **required reviewers** so a run waits for approval                     |
| GitHub environment `production`      | Variables `PRODUCTION_WEB_URL` and `PRODUCTION_REALTIME_URL` (optional) to override the addresses in ADR-0004 |
| Railway staging `web` and `realtime` | Source: this GitHub repo, branch `main`, root directory the repo root, **Wait for CI** on                     |
| Railway production services          | Source set to an image, no repo connected (see below)                                                         |

If the token secret is missing, the promote job finishes green after a notice and deploys nothing.

GHCR packages start private. Railway has to pull them in production, so either give the services registry
credentials (a GitHub token with `read:packages`; Railway documents private images as a Pro-plan feature) or make
the two packages public. The images hold no secrets: everything environment-specific is read at run time.

### Releasing

Merge to `main`. Railway deploys staging once every check on the commit is green; the commit's
`tournamentarc - web` and `tournamentarc - realtime` statuses on GitHub say how it went. Look at the staging site
if the change needs eyes, then run `Promote to production` with that commit's sha (the `Deploy` run's title shows
it). Approve the run when the environment asks.

### Rolling back

Run `Promote to production` again with an earlier sha. The images are kept in GHCR, so this redeploys exactly
what ran before. Migrations don't roll back, which is why the rule below matters: the old release has to work
against the newer schema.

On staging, redeploy an earlier deployment from the service's Deployments tab in Railway.

### Writing migrations (expand, then contract)

The old release keeps serving while the pre-deploy migration runs, and a rollback runs old code against the
new schema. So every migration must be compatible with the release before it:

1. **Expand:** add the new column, table or index (nullable or with a default). Ship it.
2. **Switch:** change the code to use it, and backfill if needed. Ship it.
3. **Contract:** drop the old column or table in a later release, once nothing deployed reads it.

A rename is those three steps. Never drop or rename something the previous release still uses in the same
release that stops using it.

## Image storage and the purge job (#235)

Uploaded images (ADR-0006) live in a Railway **Storage Bucket**, one per environment: private, S3-compatible,
reachable only over the public network, **with no backups or versioning**. Losing it loses every uploaded
image, though the app keeps working. `.railway/railway.ts` declares it as `images` (region `iad`) and gives
the `web` service its variables by reference:

| Variable                             | Value in `.railway/railway.ts`      |
| ------------------------------------ | ----------------------------------- |
| `ENDPOINT`, `BUCKET`, `REGION`       | referenced from the `images` bucket |
| `ACCESS_KEY_ID`, `SECRET_ACCESS_KEY` | referenced from the `images` bucket |

`apps/web/src/server/storage.ts` reads those five names. Locally and in CI the same variables point at the
RustFS server from `docker-compose.yml` (`pnpm db:up`, bucket `tournamentarc`); see `.env.example`. Images are
served by the web service at `/img/<id>/<size>`, so the bucket's address never reaches a page. If a hosted
bucket turns out to need path-style addressing, set `FORCE_PATH_STYLE=true` on `web` (a bucket on a local
address gets it without being asked).

### Setup (owner, once per environment)

1. `railway config plan --show-values`, then `railway config apply`. It creates the bucket `images` and the
   `purge-images` service, and adds the five variables to `web` and `purge-images`.
2. In the Railway dashboard check that `web` has `ENDPOINT`, `BUCKET`, `ACCESS_KEY_ID`, `SECRET_ACCESS_KEY` and
   `REGION` (they show as references to the bucket).
3. On staging the apply gives `purge-images` the same GitHub source as `web`; it builds from
   `apps/web/Dockerfile`. In production set its source to the same GHCR image by SHA as `web`, and move it by hand
   together with `web`: `promote.yml` only moves `web` and `realtime`.
4. After the next deploy of `web`, check an upload end to end: upload an avatar and open it.

### The purge job

`purge-images` is a Railway **cron service** on the web image: `node /app/migrate/purge-images.mjs` at 03:17 UTC
every day (`deploy.cronSchedule`, never restarted). Before that it marks description images removed when no saved, undeleted Event or Tournament description has referred to them for 7 days (`Image.lastReferencedAt`, refreshed by each run; an image never seen referenced counts from its upload). Then it deletes the bucket objects of every Image removed (replaced,
removed or taken down) **more than 7 days ago**, then the row. One that fails is logged and left for the next
run, and the run exits 1. Bucket lifecycle rules aren't used: their deletions can't be undone and they don't
know what the database references. To run it by hand against a local setup: `pnpm --filter @tournamentarc/web purge-images`.

### Images and the Docker image

`sharp` is native. Next's standalone build traces the binary for the platform it is built on
(`@img/sharp-linux-x64`, for the `node:26-slim` base), so the image must be built on the platform it runs on, as
Railway and CI do. Check a new image by running it and fetching an image (`curl -I http://localhost:3000/img/<id>/<size>` with the
bucket's variables set), or by loading the binary directly: in the image, `/app/apps/web/.next/node_modules` has a
`sharp-<hash>` link, and `node -e "require('./sharp-<hash>')"` from that directory loads it. Against a local S3
server reached by a name other than `localhost` (such as `host.docker.internal`), set `FORCE_PATH_STYLE=true`.

## Off-site database backups (#144)

> **Not running.** No `backup` service exists in either Railway environment and no backup bucket has been set
> up, so **there are no database backups today**. The job below is built and was tested locally (see "Tried
> locally"), but has never run against Railway. Until it does, take a dump by hand before anything risky. The
> restore trial planned before the beta opened (ADR-0004) didn't happen either.

Railway's volume backups need a Pro workspace, so ADR-0004 planned a nightly `pg_dump` to object storage as
the backup until the workspace is upgraded. `ops/backup/` holds the job: a small
Alpine image (`ops/backup/Dockerfile`, build context `ops/backup`) with `pg_dump` 18, the AWS CLI and
`backup.sh`. Each run:

1. `pg_dump --format=custom` of `DATABASE_URL` to a temp file, then `pg_restore --list` on it, so an unreadable
   dump is never uploaded.
2. Uploads it as `<BACKUP_S3_PREFIX>/tournamentarc-<UTC time>.dump`, for example
   `tournamentarc/tournamentarc-2026-12-06T03-00-00Z.dump`.
3. **Prunes in the job:** deletes dumps in that prefix whose name is older than `BACKUP_RETENTION_DAYS` (14). It
   works with any provider and needs no lifecycle rule. Don't also set a shorter lifecycle rule on the bucket.
4. On any failure it prints the error, sends one event to Sentry if `SENTRY_DSN` is set (a plain POST to the DSN's
   store endpoint, no SDK), and exits 1, which Railway shows as a failed run.

| Variable                                           | Notes                                                                      |
| -------------------------------------------------- | -------------------------------------------------------------------------- |
| `DATABASE_URL`                                     | `${{Postgres.DATABASE_URL}}` (private network)                             |
| `BACKUP_S3_ENDPOINT`                               | the provider's S3 API URL, such as `https://<id>.r2.cloudflarestorage.com` |
| `BACKUP_S3_BUCKET`                                 | bucket name                                                                |
| `BACKUP_S3_ACCESS_KEY_ID`, `..._SECRET_ACCESS_KEY` | a key limited to that bucket                                               |
| `BACKUP_S3_PREFIX`                                 | optional, default `tournamentarc`                                          |
| `BACKUP_S3_REGION`                                 | optional, default `auto` (set it for providers that need one)              |
| `BACKUP_RETENTION_DAYS`                            | optional, default `14`                                                     |
| `SENTRY_DSN`                                       | optional; failures are reported when set                                   |

### Railway cron service (production only)

A fifth service in the production environment, `backup`, with these settings:

- Source: `ops/backup/Dockerfile`, build context `ops/backup` (`RAILWAY_DOCKERFILE_PATH=ops/backup/Dockerfile`
  if the service builds from the repo root).
- Cron schedule: `0 3 * * *` (daily, 03:00 UTC). Railway cron runs the container to completion and expects it to
  exit, which it does. Don't set a start command: the image's entrypoint is the job.
- No health check, no domain, restart policy `NEVER` (a failed run is reported by Sentry, and tomorrow's run
  retries).
- Staging doesn't need it, except for the restore trial below.

Railway cron times are UTC and a run can start a few minutes late, which is why the names carry the actual time.

### Restore runbook

Restoring replaces data, so restore into an **empty database**, never over a live one. For a real loss, create
a new Postgres service (or empty database), restore into it, check it, and then point `web`'s `DATABASE_URL` at
it. The dump holds the whole schema, including `_prisma_migrations`, so no `prisma migrate` is needed; the next
deploy's pre-deploy migration just finds nothing to do.

1. **Find the dump.** List the bucket and pick the newest name (or the last one before the damage):

   ```bash
   AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=… AWS_DEFAULT_REGION=auto \
     aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 ls s3://$BACKUP_S3_BUCKET/tournamentarc/
   ```

2. **Download it** (same credentials and endpoint):

   ```bash
   aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 cp \
     s3://$BACKUP_S3_BUCKET/tournamentarc/tournamentarc-<time>.dump ./restore.dump
   ```

3. **Restore into the empty database.** Use a `pg_restore` of version 18 or newer. Railway's Postgres is private,
   so run it from a Railway shell or a one-off service on the same project, or through a temporary TCP proxy on
   the new database (delete the proxy afterwards):

   ```bash
   pg_restore --no-owner --exit-on-error --dbname "$RESTORE_DATABASE_URL" ./restore.dump
   ```

   `--no-owner` makes every object belong to the connecting user, whatever role took the dump.

4. **Check it:** `psql "$RESTORE_DATABASE_URL" -c 'select count(*) from "Tournament"'` matches what you expect,
   then point a web instance at the restored database and open a few Tournaments.
5. **Switch over** by changing `DATABASE_URL` on `web` (and the `backup` service) to the restored database, which
   redeploys them. Keep the old database until the new one has run for a day.

Before the beta opens, run steps 1 to 4 once with a dump taken from staging, restoring into an empty database
on staging, and write the date and result here.

### Tried locally (no accounts)

The job and runbook were checked with throwaway containers: Postgres 18 seeded with `pnpm db:seed:demo`, an
S3-compatible server (RustFS; MinIO's images are no longer published), and the `ops/backup` image. A run wrote
a dump to the bucket, a run older than 14 days was pruned, and failures (unreachable database, wrong
credentials) exited 1 and posted to a stand-in Sentry endpoint. The dump was restored into an empty Postgres
with the commands above and the web app on it showed the same Tournaments. Not yet checked against Railway,
real object storage or Sentry.

## Deleting a User's account (#186)

During the beta an account is deleted by hand, on request (ADR-0005, "Accounts and data"). Brackets can't lose
people, so the User's Player **stays but is unlinked**. Everything else about the person goes.

### What happens to what

| Data                                                                  | Result                                                                                   |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| The User (name, email and avatar from Discord)                        | Deleted                                                                                  |
| Their Sessions, and their Account (the link to their Discord id)      | Deleted                                                                                  |
| Their uploaded avatar (`Image`)                                       | Marked removed: `/img` 404s at once, the purge job deletes the file and row 7 days later |
| Their Tournament and Event roles (Admin, Organizer, Event Admin, ...) | Deleted                                                                                  |
| Their Player, with its Participants, Registrations and Matches        | **Kept**, with the Player's link to the User cleared                                     |
| Staff Invites they created, used or revoked (Tournament and Event)    | Kept, with the User cleared                                                              |
| Stages they started, Matches they reported, Participants they DQ'd    | Kept, with the User cleared                                                              |
| Short-lived sign-in values (`Verification`) keyed by their email      | Deleted                                                                                  |

That is already what the database's foreign keys do (cascade, or set to null). The script does it in one
transaction, so it's all or nothing, and adds a dry run and the Admin check below. The Player keeps the name it
was created with (their Discord display name) and the Entry Names in Brackets stay. Registering again later
from the same Discord account makes a new User with a new Player; the old Player isn't claimed back (claiming
is deferred in the registration spec). Unlinking leaves `userId` null, so it can't clash with "at most one
Player per User" (#182).

**If they are the only Admin of a Tournament, or the only Event Admin of an Event, refuse and ask them to hand
over first.** The script stops and changes nothing. Why: a Tournament with no Admin can't be fixed from inside
the app, because only an Admin can invite another one, so it would stay stuck until someone edits the database;
and "a Tournament always has at least one Admin" is a rule the app keeps everywhere else. Handing over is easy
for them (Setup, then invite an Admin), so asking costs one message. A Tournament in an Event isn't blocked if
another Event Admin exists, and Tournaments or Events that were already deleted are ignored. If they can't or
won't (no answer after a week, or the Tournament is Completed and nobody needs to run it), the site admin
decides: run it with `--leave-without-admin`, and the Tournament carries on with no Admin.

### Steps

1. **The request arrives** through the feedback link (#145). Check it is from the account owner: ask for their
   Discord user id (Discord, Developer Mode, right-click their name, Copy User ID), or have them reply from that
   Discord account. Then find the User:

   ```sql
   SELECT u.id, u.name, u.email FROM "Account" a JOIN "User" u ON u.id = a."userId"
   WHERE a."providerId" = 'discord' AND a."accountId" = '<their Discord id>';
   ```

2. **Backup.** There are no nightly dumps yet (see "Off-site database backups"), so take one by hand first,
   through the TCP proxy from step 3: `pg_dump --format=custom --dbname "<proxy URL>" -f before-delete.dump`.
3. **Reach the database.** On Railway it is on the private network (ADR-0004), so add a temporary TCP proxy to
   the Postgres service in the dashboard (Settings, Networking, TCP Proxy) and build the URL from it. Delete the
   proxy afterwards. Locally, `DATABASE_URL` from `.env` is enough.
4. **Dry run.** It prints what would happen and changes nothing:

   ```bash
   DATABASE_URL="postgresql://<user>:<password>@<proxy host>:<port>/railway" \
     pnpm --filter @tournamentarc/db delete-user <User id or email>
   ```

   Check it's the right person, which Player will be unlinked and which Tournaments it is in, and that no line
   says `BLOCKED`. If one does, stop and send the second reply below.

5. **Do it:** the same command with `--apply`. It prints the same summary and "Done". Running the dry run again
   now says there is no such User.
6. **Check** that a Tournament the Player was in still shows them in its Bracket, then delete the TCP proxy.
7. **Reply** to the person.

### What to reply

Done:

> Your TournamentArc account has been deleted: your sign-in, sessions and any roles you had. Tournaments you
> played in keep their results, so your name stays in those Brackets, but it's no longer connected to an account.
> If you sign in with Discord again later you'll get a new account.

They're the only Admin:

> You're the only Admin of "<Tournament>", so deleting your account would leave it with nobody to run it. Please
> add another Admin first (Setup, then invite an Admin) and tell us when that's done, and we'll delete your
> account. If you'd rather not, say so and we'll delete it and leave the Tournament without an Admin.

### Tried locally

Against a local Postgres with every migration applied: a Completed Tournament of four Players, three Matches
all reported by one Organizer, who was linked to a Player and had a Session and a Discord Account. The dry run
listed all of that and changed nothing. After `--apply` the User, Session, Account and role were gone, the
Player was still in the Tournament with its link cleared, the three Matches were still Completed with no
reporter, and the public Bracket page still showed the Player and the Placements. Not yet run on staging. The
script is covered by integration tests in `apps/web/src/server/delete-user.test.ts`.
