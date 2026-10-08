# Alkhoyool OS

This is an independent application. Work only on its own resources.
Never read or write the source company database from this repository.
Never copy source credentials, environment files, encrypted bundles, business rows, or storage objects.
Historical migrations are deliberately absent. A reviewed schema baseline is required before database setup.
External actions are disabled. Do not enable integrations, crons, workers, webhooks, or arbitrary HTTP actions without a reviewed capability change.
The target project ref in config/isolation.json must match every Supabase URL before any runtime or deployment.
No automatic first-user administrator adoption. Create Auth and public.users deliberately with the approved administrator address.
Use fresh Git history. Record source provenance in config/provenance.json.

## Shared process for Claude and Codex

Read `README.md`, `config/isolation.json`, and `docs/session-process.md` before working. `CLAUDE.md` points Claude to these same rules. Preserve the independence and disabled-capability rules above.

### Sessions

- One session per feature worktree and `claude/<topic>-<id>` or `codex/<topic>-<id>` branch. Never edit the main checkout, another session's files, or nested worktrees. The main checkout is for Git administration only.
- Start with `node scripts/session.mjs start --agent codex --topic <topic> --claim <path> --port <port>` (or `--agent claude`). It fetches and shows recent `origin/main`, reserves claims and a port, and creates a sibling worktree.
- Run `npm ci` inside your worktree, and `npm ci --prefix worker` only when you change `worker/`. Supply only independently issued Alkhoyool settings; never copy environment files from another project. Dependencies and build outputs belong to each worktree.
- Read `C:/Users/rayan/Claude/alkhoyool-sessions/SESSIONS.md`. Use `scripts/session.mjs claim/status` to update it; do not hand-edit the generated board. Claim files, directories, database areas (`database/<schema>/<object>`), and exact migration filenames before editing. Overlapping reservations must be resolved with the owning session. The board is cooperative: it cannot prevent an editor or Git command from bypassing it.
- Marketing already owns port 5183 and its listed files/migrations. Reserve another port and use `npm run dev -- --port <port> --strictPort`.

### Git and verification

- Before starting and before any push: fetch `origin main`, inspect `git log origin/main --oneline -20`, and check your diff/status.
- Commit explicit paths. Never use force-push, `--no-verify`, `git stash pop`, destructive resets on shared branches, or bulk staging unrelated/line-ending changes. Never hand-edit generated PRDs if introduced later.
- Rebase, never merge. Run `git rebase origin/main` alone, on a clean worktree, and inspect `git status`. Keep shared main behavior and reapply your intent; stop for a user decision when behavior conflicts. Do not blindly choose whole-file ours/theirs.
- Rebasing a published branch may rewrite its history. Preserve its remote ref; create a new uniquely named feature branch and register it to transfer your reservations. Push the new branch normally. No force-push exception is needed.
- Check with `node scripts/verify.mjs` (also `scripts/verify-session.ps1`). It runs in parallel and only what your diff against `origin/main` can break: whitespace, isolation/service-client guards, one incremental typecheck, tests related to changed files, and — when their files changed — session-tool tests, worker typecheck and dependency audits. It skips the local Vite build: Vercel builds every push and a failed build leaves production unchanged. Use `--full` for everything CI runs; required for migration releases and dependency upgrades. Add feature-specific checks when needed.

### Shipping — only on an explicit push/deploy request

- A main push can trigger production, so a request to publish a feature branch for handoff does not authorize a main push.
- **Code-only release (no `supabase/migrations` changes): `node scripts/ship.mjs`.** No release lock. It requires committed work, refuses migrations and a held release lock, fetches and rebases onto `origin/main` (on conflicts it aborts the rebase — resolve with the rebase rule above and rerun), runs the fast checks unless they already passed on that exact HEAD, pushes `HEAD:main`, retries a rejected push after rebasing and rechecking, waits for production `/api/version` to serve your commit or a later one containing it, and records the result on the board. Then open the changed feature in production once and mark the session complete. If production does not update within 15 minutes, inspect the Vercel deployment for that SHA; a failed build leaves the previous version live.
- **Migration release:** take the Alkhoyool release lock with `node scripts/session.mjs lock --note <release-description>` and preserve the owner token; `ship.mjs` refuses to run while it is held. Never take the source project's deployment lock. While holding it: fetch, rebase, inspect, pass `node scripts/verify.mjs --full`, reconcile migration history, apply reviewed backward-compatible migrations to the bound project, and push `git push origin HEAD:main`. Rejected push means fetch/rebase/recheck; never force it. Verify production serves the intended SHA (or a later one containing it) and smoke-test the changed feature, record migration versions/results and deployment evidence on the board, then release with `node scripts/session.mjs unlock --token <owner-token>`. Keep a failed/uncertain release visible and coordinate recovery before allowing another shipment.
- Workers, Fly deployments, integrations, crons, and external actions remain disabled. Activating them requires a separate reviewed capability change and independent resources.

### Handoff and cleanup

- Commit WIP and record next steps, checks, migrations applied/not applied, environment prerequisites, and release-lock state. Push `git push -u origin HEAD` only if the user explicitly authorized that publication.
- Set status `handoff`; claims remain reserved until transferred or explicitly released. For a shipped and verified session, stop only your own server and mark `complete` to release claims/port.
- Remove only your clean worktree after confirming its commits are on main or a retained handoff branch. Delete a local branch only when Git confirms it is safe; never force-delete unintegrated work.
