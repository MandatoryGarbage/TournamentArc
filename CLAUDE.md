# TournamentArc

## Agent skills

### Issue tracker

Issues live in GitHub Issues on `MandatoryGarbage/TournamentArc`, managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage labels, each equal to its role name: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `CONTEXT.md` at the repo root, ADRs in `docs/decisions/` (not `docs/adr/`). See `docs/agents/domain.md`.

## Definition of done

Any change that affects the UI is tested in the browser before it counts as done: run the app, exercise the change in the built-in browser, and report what you saw. Passing in the browser is a condition for done, alongside passing tests and CI. Say so explicitly if a change could not be tested there, and why.

## Windows environment

- Python is not installed. Script edits to JSON, issue bodies and text with Node (`node -e` or a `.mjs` file in the scratchpad).
- Pass multi-line text to `gh` through a file (`--body-file`) rather than inline strings: PowerShell and Git Bash quote differently, and `sed` replacements expand `&`.

## Dev servers

- Web runs on 3000 (health `/api/health`), realtime on 4000 (health `/health`). Port 3000 is often held by a stale server from an earlier session: check what owns it before starting, and ask before stopping a process you didn't start.
- Start servers that must outlive the turn in a Terminal tab (`run_in_terminal`) or a `.claude/launch.json` config.
- Report a server as running only after a `curl -sf` on its health endpoint in the same turn, and give the git SHA it serves.
- Each worktree under browser test gets its own block: web on 30xx, realtime on the matching 40xx with `WEB_ORIGIN` set to that web address (realtime rejects other origins), its own database `tournamentarc_<issue>` and its own Redis index.

## PRs and merging

- Before pushing, run `pnpm format:check` and `pnpm lint` repo-wide. Failures under `.claude/` are local leftovers and can be ignored.
- "Merge once CI passes" means: wait on `gh pr checks <n> --watch --fail-fast` (in the background), then squash-merge only if every check is green.
- After merging, close the linked issues and report the merge commit SHA.
- Before calling a ticket already shipped, prove it with `git log origin/main --grep "#<n>"` or `gh pr list --state merged --search "<n>"`.

## Subagent orchestration

- Builders run on Sonnet in harness-made worktrees: the Agent tool's `isolation: "worktree"`, then `git checkout -B <branch> origin/<release branch>` inside it. A PreToolUse guard hook blocks Edit/Write in worktrees made with `git worktree add`; move the builder to an isolation worktree rather than writing through Bash.
- The manager reviews each PR, browser-tests it and merges in sequence, rebasing later PRs when Prisma migrations conflict.
- Keep a wave of at most three builders, so a usage-limit stop costs one wave. Before launching, post a status comment on the release tracking issue (ticket, branch, worktree, PR, CI, browser-tested, merged) and update it at every change, so a fresh session can resume from it.

## Deployment

Read `docs/deployment.md` before proposing any deploy or branching change. In short:

- Staging is built by Railway from GitHub `main` with **Wait for CI** on: a commit with any failed check is skipped.
- Production is designed (manual `promote.yml` of GHCR images) but can't be promoted yet. Plan releases around staging alone.
- A release runs: feature PRs into `release/x.y` → merge to `main` → tag `vX.Y.Z` → confirm the staging deploy and both health checks.
