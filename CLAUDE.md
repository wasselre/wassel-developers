# Alkhoyool OS — Claude entry point

Read `AGENTS.md`, `README.md`, and `docs/session-process.md` before changing this repository. `AGENTS.md` applies equally to Claude and Codex. Domain boundaries are defined in `config/isolation.json` and the foundation sections of `README.md`.

This is an independent project with fresh history. The inherited source project's agent instructions, production endpoints, credentials, worktrees, deployment locks, and session board are not this project's workflow. Use the Alkhoyool session board and resources only.

One session owns one feature worktree. Start or register through `node scripts/session.mjs`; claim files before editing; use a reserved port with Vite `--strictPort`. Rebase onto fresh `origin/main` before release. Pushes and deployments require an explicit user request. See the runbook for serialized migrations, production verification, handoffs, recovery, and cleanup.
