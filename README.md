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
pnpm db:up        # start Postgres and Redis
pnpm --filter @tournamentarc/db db:migrate   # create the tables
pnpm db:seed      # add the fixed list of Titles
pnpm dev          # web on http://localhost:3000, realtime on http://localhost:4000
```

## Scripts

| Command          | What it does                                    |
| ---------------- | ----------------------------------------------- |
| `pnpm dev`       | Run all apps in watch mode                      |
| `pnpm build`     | Production build                                |
| `pnpm test`      | Unit and integration tests (needs `pnpm db:up`) |
| `pnpm typecheck` | Type-check every package                        |
| `pnpm lint`      | ESLint across the repo                          |
| `pnpm format`    | Format with Prettier                            |
| `pnpm db:up`     | Start Postgres and Redis (Docker Compose)       |
| `pnpm db:down`   | Stop them                                       |
| `pnpm db:seed`   | Add the fixed list of Titles (safe to rerun)    |
