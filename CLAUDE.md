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
