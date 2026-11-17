# 0001: Tech stack

- **Status:** Accepted
- **Date:** 2026-11-17

## Context

TournamentArc is a web platform for running bracketed competitions. It needs:

- **Relational data.** Tournaments, participants, rounds and matches, where the result of one match feeds the next.
- **Live updates.** Spectators see the bracket change as soon as a score is reported.
- **Fast, shareable public pages.** Bracket links get shared on Discord and social media.
- **Accounts and roles.** Organizers, players and spectators, with Discord sign-in.
- **Correct bracket logic.** Seeding, byes, double elimination, round robin and Swiss.

The project is also a portfolio piece for full-stack job applications. Choices favor mainstream, in-demand
technology, and the hard parts are built in-house instead of handed to a backend-as-a-service.

## Decision

| Concern                | Choice                                                                          |
| ---------------------- | ------------------------------------------------------------------------------- |
| Language               | TypeScript (strict) everywhere                                                  |
| Web app                | Next.js (App Router) + React                                                    |
| UI                     | Tailwind CSS + shadcn/ui                                                        |
| Validation             | Zod, with schemas shared between client, server and realtime service            |
| Database               | PostgreSQL                                                                      |
| ORM                    | Prisma                                                                          |
| Auth                   | Better Auth (self-hosted, Discord/Google sign-in, organizations plugin)         |
| Live updates           | Separate Node Socket.IO service, fed by Redis pub/sub                           |
| Unit / component tests | Vitest + React Testing Library                                                  |
| End-to-end tests       | Playwright                                                                      |
| Repo                   | pnpm workspaces + Turborepo monorepo                                            |
| Local dev              | Docker Compose (Postgres, Redis)                                                |
| CI                     | GitHub Actions                                                                  |
| Hosting                | Railway or Fly.io first; later AWS (ECS Fargate, RDS, ALB) defined with AWS CDK |

### Repository layout

```
apps/web                 Next.js app (UI and server-side logic)
apps/realtime            Socket.IO service for live updates
packages/bracket-engine  Pure TypeScript bracket logic, no framework dependencies
packages/db              Prisma schema, migrations and client
packages/shared          Shared types and Zod schemas (events, payloads)
```

### Live-update flow

1. A score is reported through the web app.
2. The server validates it and updates the bracket in a single Postgres transaction.
3. The server publishes an event (e.g. `match.updated`) to Redis.
4. The realtime service, subscribed to Redis, pushes the event to clients in that tournament's room.

## Alternatives considered

- **React + Supabase.** Fastest to build, but auth, the API and realtime would be handled by the platform,
  which hides the backend work this project is meant to show. Business rules would also be split across
  database policies and functions.
- **React + Spring Boot.** Common in enterprise roles, but would mean learning React and catching up on
  modern Spring at the same time. Node is the stronger existing skill.
- **Django, Rails + Hotwire, Phoenix LiveView.** Productive, and LiveView is an excellent fit for realtime,
  but each is less aligned with the target job market or would add a new language.
- **Drizzle instead of Prisma.** Closer to SQL and has built-in row locking. Prisma is already familiar and
  more common in job postings, which keeps learning time on React. Concurrent score reports are handled with
  optimistic locking (a `version` column) or a targeted raw `SELECT ... FOR UPDATE`.
- **Server-Sent Events or Postgres LISTEN/NOTIFY instead of Socket.IO + Redis.** Simpler, but Socket.IO with
  a Redis adapter scales horizontally and is the more widely used pattern.
- **Vercel hosting.** Easiest for Next.js, but cannot host the websocket service.

## Consequences

- Bracket logic lives in `packages/bracket-engine` with no framework or database dependencies, so it can be
  tested exhaustively and survives any change to the rest of the stack.
- The realtime service is a second deployable, which adds operational work in exchange for a cleaner scaling story.
- This decision can be revisited. Any change gets a new decision record that supersedes this one.
