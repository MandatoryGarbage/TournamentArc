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
