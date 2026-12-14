# Wassel for Developers — Claude entry point

@AGENTS.md

Read `AGENTS.md`, `README.md`, `docs/session-process.md`, [how we test, review and ship](docs/process/reviews-and-testing.md) and the [owner's UI rules](docs/owner-ui-rules.md) before changing this repository. `AGENTS.md` applies equally to Claude and Codex. Domain boundaries are defined in `config/isolation.json` and the foundation sections of `README.md`.

For any user-facing change, also read the full [required Wassel design standard](docs/design-standard.md) and follow the design section near the start of `AGENTS.md`. Use the existing shared standard components and required design checks. These instructions apply to future sessions as well as the current rollout; passing automated checks does not replace the full standard or independent deployed review.

This is an independent project with fresh history. The inherited source project's agent instructions, production endpoints, credentials, worktrees, deployment locks, and session board are not this project's workflow. Use this project's own session board (`app-sessions/` beside the main checkout) and resources only.

One session owns one feature worktree. Start or register through `node scripts/session.mjs`; claim files before editing; use a reserved port with Vite `--strictPort`. Check with `node scripts/verify.mjs`. Pushes and deployments require an explicit user request; then ship code-only changes with `node scripts/ship.mjs` (rebase, checks, push, production wait in one command). See the runbook for locked migration releases, handoffs, recovery, and cleanup.
