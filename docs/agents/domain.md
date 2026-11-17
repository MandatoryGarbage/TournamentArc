# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

**Layout: single-context.** One `CONTEXT.md` at the repo root covers the whole tournament domain, even though the repo is a pnpm monorepo. ADRs live in **`docs/decisions/`**, not the skills' default `docs/adr/`.

## Before exploring, read these

- **`CONTEXT.md`** at the repo root: the domain glossary.
- **`docs/decisions/`**: read ADRs that touch the area you're about to work in.

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront. The `/domain-modeling` skill (reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates them lazily when terms or decisions actually get resolved.

## Where ADRs go (overrides the skill default)

Wherever a skill says `docs/adr/`, use `docs/decisions/` instead. Number ADRs sequentially as `NNNN-slug.md`: scan `docs/decisions/` for the highest existing number and increment by one. `0001-tech-stack.md` already exists, so the next ADR is `0002-...`. Never create a `docs/adr/` directory.

## File structure

```
/
├── CONTEXT.md
├── docs/
│   ├── decisions/
│   │   └── 0001-tech-stack.md
│   └── agents/
├── apps/
│   ├── web/
│   └── realtime/
└── packages/
    ├── bracket-engine/
    ├── db/
    └── shared/
```

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in `CONTEXT.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal: either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0001 (tech stack), but worth reopening because…_
