# Deploying to Railway (staging)

What was actually done for the first trial deploy (issue #141, plan in ADR-0004). Production, the GHCR
promote workflow (#140), the invite allowlist (#142), Sentry (#143) and off-site backups (#144) are not
covered yet.

## What exists

Railway project `tournamentarc`, environment `staging`, four services:

| Service  | Source                                   | Notes                                      |
| -------- | ---------------------------------------- | ------------------------------------------ |
| web      | `apps/web/Dockerfile`, `railway up`      | pre-deploy migration, health `/api/health` |
| realtime | `apps/realtime/Dockerfile`, `railway up` | health `/health`                           |
| Postgres | Railway template (postgres-ssl:18)       | volume, private network only               |
| Redis    | Railway template (redis:8.2)             | volume, private network only               |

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

3. Variables. `${{...}}` are Railway references, so passwords never pass through anyone's hands.
   Quote them so the shell doesn't expand them:

   ```bash
   railway variable set -s web --skip-deploys 'RAILWAY_DOCKERFILE_PATH=apps/web/Dockerfile' \
     'NODE_ENV=production' 'DATABASE_URL=${{Postgres.DATABASE_URL}}' 'REDIS_URL=${{Redis.REDIS_URL}}' \
     "BETTER_AUTH_URL=https://<web domain>" "REALTIME_URL=https://<realtime domain>"
   railway variable set -s realtime --skip-deploys 'RAILWAY_DOCKERFILE_PATH=apps/realtime/Dockerfile' \
     'NODE_ENV=production' 'REDIS_URL=${{Redis.REDIS_URL}}' "WEB_ORIGIN=https://<web domain>"
   ```

   Set by the owner in the dashboard (never by an agent): `BETTER_AUTH_SECRET` (`openssl rand -base64 32`),
   `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`. The Discord application's redirect URL is
   `https://<web domain>/api/auth/callback/discord`.

   Avoid `railway variable list --kv`: it prints resolved secrets, database passwords included.

4. Health checks and the pre-deploy command, through the GraphQL API (the CLI's
   `environment edit --service-config` reported "No changes to apply" and changed nothing):

   ```bash
   railway api 'mutation($s:String!,$e:String!,$i:ServiceInstanceUpdateInput!){serviceInstanceUpdate(serviceId:$s,environmentId:$e,input:$i)}' \
     --var s=<web service id> --var e=<environment id> \
     --var 'i={"healthcheckPath":"/api/health","healthcheckTimeout":120,"preDeployCommand":["node /app/migrate/node_modules/prisma/build/index.js migrate deploy --config /app/migrate/prisma.config.ts"]}'
   ```

   Realtime gets `{"healthcheckPath":"/health","healthcheckTimeout":120}`.

5. Deploy each service from the repo root: `railway up -s web -d` and `railway up -s realtime -d`.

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
  railway.toml) is deprecated. Use Infrastructure as Code (.railway/railway.ts) instead." The
  settings above live in Railway, not in the repo, until they are moved to `.railway/railway.ts`.
- **The pre-deploy command runs without a shell.** `["sh","-c","cd … && …"]` was rejected as invalid
  input, and `cd … && …` as one string made the first deploy fail with no logs. The image therefore
  has to be runnable as one plain command: `node /app/migrate/node_modules/prisma/build/index.js
migrate deploy --config /app/migrate/prisma.config.ts`.
- **Setting `RAILWAY_DOCKERFILE_PATH` is what selects the Dockerfile.** The API's `Builder` enum has no
  `DOCKERFILE` value, and the service config still reads `RAILPACK` afterwards.
- **Volume backups need a Pro workspace.** On the trial plan, `volumeInstanceBackupScheduleUpdate` fails with
  "only available for Pro workspaces". The off-site `pg_dump` in ADR-0004 (#144) is therefore the only
  backup for now.
- **Migrations don't seed.** A fresh database has no Titles, so creating a Tournament offers none. Postgres is
  private and `railway ssh` needs a registered SSH key, so the Titles were inserted with one SQL statement in the
  dashboard's Postgres Data tab (ids `seed_<md5 of the name>`). Nothing in the deploy seeds them yet.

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

| Monitor  | URL                                | Interval | Expect                   |
| -------- | ---------------------------------- | -------- | ------------------------ |
| web      | `https://<web domain>/api/health`  | 1 minute | HTTP 200 (`{"ok":true}`) |
| realtime | `https://<realtime domain>/health` | 1 minute | HTTP 200 (`{"ok":true}`) |

Both return 503 when their database (Postgres for web, Redis for realtime) is unreachable, so a plain
HTTP-status check is enough. Alert after two failed checks in a row to avoid noise from a redeploy, and
send alerts by email or to a Discord channel's webhook. For production, the domains are the ones from
the production environment. Creating the monitor account is part of provisioning (#141).
