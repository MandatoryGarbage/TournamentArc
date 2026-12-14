# TournamentArc

A web platform for running bracketed competitions, with live-updating brackets.

## Status

Early development. The monorepo, tooling and CI are in place; features come next.
See [docs/decisions/0001-tech-stack.md](docs/decisions/0001-tech-stack.md) for the stack and why it was chosen.

## Tech stack

Next.js · React · TypeScript · Tailwind CSS · PostgreSQL · Prisma · Better Auth · Socket.IO · Redis ·
Vitest · Playwright · Turborepo · Docker · GitHub Actions

## Repository layout

```
apps/
  web/                Next.js app (UI and server-side logic)
  realtime/           Socket.IO service for live updates
packages/
  bracket-engine/     Pure TypeScript bracket logic, no framework dependencies
  db/                 Prisma schema, migrations and client
  shared/             Shared types and Zod schemas
docs/decisions/       Architecture decision records
```

## Getting started

Requirements: Node.js 26+, pnpm 12, and Docker.

```bash
pnpm install
cp .env.example .env
pnpm db:up        # start Postgres, Redis and the S3 server for uploaded images (and create its bucket)
pnpm --filter @tournamentarc/db db:migrate   # create the tables
pnpm --filter @tournamentarc/db db:generate  # generate the Prisma client (rerun after schema changes)
pnpm db:seed      # add the fixed list of Titles
pnpm dev          # web on http://localhost:3000, realtime on http://localhost:4000
```

### Live updates

The Tournament, Stage and Pool pages update live. The browser connects to the realtime service at
`REALTIME_URL` (default `http://localhost:4000`), which relays what the web app publishes
to Redis. The web app reads `REALTIME_URL` when it serves a page, not when it is built, so one build
can point at any realtime service. The realtime service's `WEB_ORIGIN` must be the web app's origin (CORS).

### Demo data

To look at the app by hand before you can set up a Tournament in it, fill your local database with
demo Tournaments:

```bash
pnpm db:seed:demo                # or: pnpm db:seed:demo --user <User id>
```

It adds the Titles, then builds four Tournaments through the same server operations the app uses:

- **Demo: Pools to Top 8** (`/t/demo-pools-to-top-8`): Double Elimination, 24 Participants, a "Pools"
  Stage with 4 Pools and a Cut to "Top 8", Started, with some Matches Completed (one by DQ), one In
  Progress and the rest Ready or Pending.
- **Demo: Single Elimination** (`/t/demo-single-elimination`): 13 Participants, so there are Byes,
  Started and partly played.
- **Demo: Published Draft** (`/t/demo-published-draft`): Participants and Seeds set, so the Projected
  Bracket shows.
- **Demo: Unpublished Draft** (`/t/demo-unpublished-draft`): only its staff can see it.

The User who signed in most recently (or the one given with `--user`) becomes Admin of all four, and
a placeholder "Demo Organizer" User their Organizer. If nobody has signed in yet, a placeholder "Demo
Admin" is used instead: sign in once with Discord (see below), then run it again. It's safe to rerun:
it first deletes every Tournament whose slug starts with `demo-`, then creates them again. It refuses
to run when `NODE_ENV` is `production`.

## End-to-end tests

Playwright drives a real Chromium against the app. Prerequisites: `pnpm install`, `pnpm db:up` (Postgres and
Redis), the root `.env`, and a one-time `pnpm --filter @tournamentarc/web exec playwright install chromium`.

```bash
pnpm --filter @tournamentarc/web test:e2e                # headless
pnpm --filter @tournamentarc/web exec playwright test --ui   # or --headed, --debug
```

It starts its own web app (`next dev` on :3100, built into `apps/web/.next-e2e`) and realtime service
(:4100), so it runs alongside `pnpm dev`. It reuses servers already on those ports unless `CI` is set. It uses
the `<DATABASE_URL's database>_e2e` database (or `E2E_DATABASE_URL`, whose name must end in `_e2e`), migrated
and emptied before each run, never your development data. Tests are in `apps/web/e2e`: `fixtures.ts` creates a
started Tournament through the real server operations and signs Users in by writing a Session row and cookie
(no Discord), and `env.ts` holds the ports. It isn't part of `pnpm test`. Reports and traces land in
`apps/web/test-results` and `playwright-report`.

## Sign-in with Discord

Signing in uses Discord through [Better Auth](https://www.better-auth.com). Everything else works
without it, so you only need this to create a Tournament or act as staff.

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and choose
   **New Application**. Any name works (it's what Discord shows on its "Authorize" screen).
2. On the **OAuth2** page, under **Redirects**, add `http://localhost:3000/api/auth/callback/discord`.
   For a deployed app, add the same path on its address too (`https://your-domain/api/auth/callback/discord`).
3. Still on **OAuth2**, copy the **Client ID**, then **Reset Secret** and copy the **Client Secret**.
4. In `.env`, set `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET`, and set `BETTER_AUTH_SECRET` to a
   random value (`openssl rand -base64 32`). `BETTER_AUTH_URL` is where the app is served,
   `http://localhost:3000` locally.
5. Restart `pnpm dev` and open `http://localhost:3000/sign-in`.

6. Optional: to let yourself add Titles by typing while creating a Tournament, set
   `SITE_ADMIN_DISCORD_IDS` in `.env` to a comma-separated list of Discord user ids (Discord:
   Settings > Advanced > Developer Mode, then right-click a user > Copy User ID).

Tests never talk to Discord, so they don't need any of this.

### Closed beta

Two optional settings in `.env` (see ADR-0004) keep a deployment invite-only and out of search engines:

- `BETA_ALLOWED_DISCORD_IDS`: comma-separated Discord user IDs (turn on Developer Mode in Discord, then
  right-click a person and **Copy User ID**). While it's set, signing in with Discord creates a User only
  for those IDs; anyone else lands on a closed-beta page and no User is created. Existing Users keep
  signing in even if removed from the list, and opening a Staff Invite doesn't get around it. Unset (the
  default), anyone can sign up.
- `BETA_NOINDEX`: sends an `X-Robots-Tag: noindex` header on every page and serves a `robots.txt` that disallows crawling. On by
  default when `NODE_ENV=production`; set `true` or `false` to override.

Both are read at run time, so changing them needs a restart but no rebuild.

## Error tracking (Sentry)

Both apps report server and browser errors to Sentry (ADR-0004), but only when `SENTRY_DSN` is set.
Leave it empty, as it is in local development, tests and CI, and Sentry is off completely: nothing
is initialised, loaded in the browser, or sent.

- `SENTRY_DSN`: the project's DSN, set on both web and realtime.
- `SENTRY_ENVIRONMENT`: `staging` or `production`.
- `SENTRY_RELEASE`: the commit SHA. When unset, `RAILWAY_GIT_COMMIT_SHA` and then `GIT_COMMIT_SHA` are used.

All three are read when the app starts, not when it is built. The web app hands the browser the same
values the way it hands over `REALTIME_URL`, so one image serves every environment. No request
bodies, cookies, headers or IP addresses are sent. Uploading source maps is not set up yet, so
browser stack traces are minified. Outside uptime monitoring is described in `docs/deployment.md`.

## Testing on a phone

A phone on the same Wi-Fi can open the dev server at your PC's LAN address, which `pnpm dev` prints
as **Network** (for example `http://192.168.1.67:3000`).

1. In `.env`, set `DEV_ALLOWED_ORIGINS` to that address: `DEV_ALLOWED_ORIGINS=http://192.168.1.67:3000`.
   Several can be listed, comma-separated. This lets Next serve its dev scripts to the phone, has
   signing in return to that address instead of `localhost`, and lets the phone connect for live
   updates. Leave `BETTER_AUTH_URL` and `REALTIME_URL` on `localhost`: live updates use
   the page's own host when the page isn't on `localhost`.
2. In the Discord Developer Portal, on the app's **OAuth2** page, add the matching redirect:
   `http://192.168.1.67:3000/api/auth/callback/discord`. Discord refuses to send the phone back
   anywhere it doesn't list.
3. Restart `pnpm dev`, and open the address on the phone. If it doesn't load, allow Node.js through
   the PC's firewall for private networks.

The LAN address can change when your router hands out a new one; update both places if it does.
`localhost` keeps working alongside it.

## Running the production images

Each deployable app has a Dockerfile; build from the repo root:

```bash
docker build -f apps/web/Dockerfile -t tournamentarc-web .
docker build -f apps/realtime/Dockerfile -t tournamentarc-realtime .
```

The images read everything from environment variables (no `.env` file, nothing baked in), so one build
serves any environment. With `pnpm db:up` running (the addresses below are for Docker Desktop; on Linux use
`--network host` and `localhost`):

```bash
docker run --rm -e DATABASE_URL=postgresql://tournamentarc:tournamentarc@host.docker.internal:5432/tournamentarc   tournamentarc-web sh -c "cd /app/migrate && node_modules/.bin/prisma migrate deploy"   # apply migrations
docker run -p 4000:4000 -e REDIS_URL=redis://host.docker.internal:6379 -e WEB_ORIGIN=http://localhost:3000   tournamentarc-realtime
docker run -p 3000:3000 -e DATABASE_URL=postgresql://tournamentarc:tournamentarc@host.docker.internal:5432/tournamentarc   -e REDIS_URL=redis://host.docker.internal:6379 -e BETTER_AUTH_URL=http://localhost:3000   -e BETTER_AUTH_SECRET=<openssl rand -base64 32> -e REALTIME_URL=http://localhost:4000 -e ENDPOINT=http://host.docker.internal:9000 -e FORCE_PATH_STYLE=true -e BUCKET=tournamentarc -e ACCESS_KEY_ID=tournamentarc -e SECRET_ACCESS_KEY=tournamentarc-secret -e REGION=us-east-1 tournamentarc-web
```

- **web** listens on `PORT` (default 3000). `GET /api/health` is 200 while Postgres answers, 503 otherwise.
- **realtime** listens on `PORT`, then `REALTIME_PORT`, then 4000. `GET /health` is 200 while Redis
  answers, 503 otherwise.
- The web image carries Prisma's CLI in `/app/migrate`, for running migrations before a release.

## Scripts

| Command             | What it does                                    |
| ------------------- | ----------------------------------------------- |
| `pnpm dev`          | Run all apps in watch mode                      |
| `pnpm build`        | Production build                                |
| `pnpm test`         | Unit and integration tests (needs `pnpm db:up`) |
| `pnpm typecheck`    | Type-check every package                        |
| `pnpm lint`         | ESLint across the repo                          |
| `pnpm format`       | Format with Prettier                            |
| `pnpm db:up`        | Start Postgres, Redis and S3 (Docker Compose)   |
| `pnpm db:down`      | Stop them                                       |
| `pnpm db:seed`      | Add the fixed list of Titles (safe to rerun)    |
| `pnpm db:seed:demo` | Replace the demo Tournaments (development only) |
