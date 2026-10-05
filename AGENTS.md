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
- Run `npm ci` and `npm ci --prefix worker` inside your worktree. Supply only independently issued Alkhoyool settings; never copy environment files from another project. Dependencies and build outputs belong to each worktree.
- Read `C:/Users/rayan/Claude/alkhoyool-sessions/SESSIONS.md`. Use `scripts/session.mjs claim/status` to update it; do not hand-edit the generated board. Claim files, directories, database areas (`database/<schema>/<object>`), and exact migration filenames before editing. Overlapping reservations must be resolved with the owning session. The board is cooperative: it cannot prevent an editor or Git command from bypassing it.
- Marketing already owns port 5183 and its listed files/migrations. Reserve another port and use `npm run dev -- --port <port> --strictPort`.

### Git and verification

- Before starting and before any push: fetch `origin main`, inspect `git log origin/main --oneline -20`, and check your diff/status.
- Commit explicit paths. Never use force-push, `--no-verify`, `git stash pop`, destructive resets on shared branches, or bulk staging unrelated/line-ending changes. Never hand-edit generated PRDs if introduced later.
- Rebase, never merge. Run `git rebase origin/main` alone, on a clean worktree, and inspect `git status`. Keep shared main behavior and reapply your intent; stop for a user decision when behavior conflicts. Do not blindly choose whole-file ours/theirs.
- Rebasing a published branch may rewrite its history. Preserve its remote ref; create a new uniquely named feature branch and register it to transfer your reservations. Push the new branch normally. No force-push exception is needed.
- Run `powershell -NoProfile -File scripts/verify-session.ps1` before shipping. It stops on failed Git whitespace checks, isolation/service-client audits, build, tests, worker typecheck, or dependency audits. Add feature-specific checks when needed.

### Shipping — only on an explicit push/deploy request

- A main push can trigger production, so a request to publish a feature branch for handoff does not authorize a main push.
- Take the Alkhoyool release lock with `node scripts/session.mjs lock --note <release-description>`. Preserve the returned owner token. Never take the source project's deployment lock.
- While holding the lock: fetch, rebase, inspect, pass verification, reconcile migration history, apply reviewed backward-compatible migrations to the bound project, and push `git push origin HEAD:main`. Rejected push means fetch/rebase/recheck; never force it.
- Verify the Alkhoyool production deployment is READY for the intended full SHA and has the production alias. Smoke-test the bound app, including `/api/version` and the changed feature. A later SHA is acceptable only if it contains your commit and its production behavior is checked.
- Record migration versions/results and deployment evidence on the board; then release with `node scripts/session.mjs unlock --token <owner-token>`. Keep a failed/uncertain release visible and coordinate recovery before allowing another shipment.
- Workers, Fly deployments, integrations, crons, and external actions remain disabled. Activating them requires a separate reviewed capability change and independent resources.

### Handoff and cleanup

- Commit WIP and record next steps, checks, migrations applied/not applied, environment prerequisites, and release-lock state. Push `git push -u origin HEAD` only if the user explicitly authorized that publication.
- Set status `handoff`; claims remain reserved until transferred or explicitly released. For a shipped and verified session, stop only your own server and mark `complete` to release claims/port.
- Remove only your clean worktree after confirming its commits are on main or a retained handoff branch. Delete a local branch only when Git confirms it is safe; never force-delete unintegrated work.
