# Multi-session workflow for Wassel for Developers

> **Deployment changed on 3 Dec 2026.** Google Cloud Build deploys `main` to TEST (`https://test.app.wassel.re`), not Vercel, and Vercel was cancelled on 6 Dec 2026. Where this page names Vercel, follow `docs/deployment.md` instead: it wins.

> **Testing and review changed on 14 Dec 2026.** How a change is checked, reviewed and shipped is in [docs/process/reviews-and-testing.md](process/reviews-and-testing.md), the repository's copy of the owner's review rule (`~/Coding/Docs/FEATURE-REVIEW.md`, section 2026-12-14: review depth by risk, one round once the branch check passes, reviewers read its saved results and screenshots and never run suites, polish batched daily, one quick check per release). Where this page differs, that page wins.

Claude and Codex follow the same process. Changes progress through **reserved → active → checked → explicitly authorized release → verified → complete**. Unfinished work uses `handoff` and retains its reservations. Administrative commands may run from the main checkout; source changes always happen in the session's own worktree.

## Project boundaries

| Resource | This project |
| --- | --- |
| Main checkout | `/Users/rayyanabanumay/Coding/Projects/Wassel/wassel-developers` |
| Feature worktrees | `/Users/rayyanabanumay/Coding/Projects/Wassel/app-worktrees/<topic>-<id>` |
| Git remote | `https://github.com/wasselre/wassel-developers.git` |
| Session state and board | `app-sessions/` beside the main checkout; currently `/Users/rayyanabanumay/Coding/Projects/Wassel/app-sessions/sessions.json` and `/Users/rayyanabanumay/Coding/Projects/Wassel/app-sessions/SESSIONS.md` on the Mac |
| Release lock | `app-sessions/.release.lock/owner.json` beside the main checkout; currently `/Users/rayyanabanumay/Coding/Projects/Wassel/app-sessions/.release.lock/owner.json` on the Mac |
| Supabase project | `bcarvwvdwybriatohjoz` (verify against `config/isolation.json`) |
| Deployment | Cloud Build trigger `test-app-main` (`wassel-ksa-shared`, `me-central2`) → Cloud Run `test-app` (`wassel-wd-test`); see `docs/deployment.md` |
| Production app (TEST) | `https://test.app.wassel.re` (`/api/version` shows the live commit) |

These remote bindings are recorded locally, not asserted as a live deployment check. Worktrees share Git refs, hooks/config, and all remote services. They do not isolate the database, storage, credentials, or production. Dependencies, build outputs, local environment files, and ports are separate. Never edit shared Git config/hooks as a session convenience. No source-project secrets, business data, production actions, or deployment machinery belong here.

## Start a session

From the main checkout or an existing worktree of this project:

```bash
node scripts/session.mjs list
node scripts/session.mjs start --agent codex --topic records-filter --claim src/pages/Records/FilterPanel.tsx --port 5184
```

Use `--agent claude` for Claude. Replace the sample claim with actual files/directories you need. The tool fetches `origin/main`, shows 20 commits, rejects overlapping claims/ports, and creates a uniquely named sibling worktree on the fresh remote main. It creates no environment files, installs nothing, pushes nothing, and deploys nothing. The existing marketing session uses port 5183.

In the returned worktree:

```bash
npm ci
node scripts/check-isolation.mjs
npm run dev -- --port 5184 --strictPort
```

Add `npm ci --prefix worker` only when the change touches `worker/`; the checks install it themselves if a worker change needs it.

Use the Node versions in `package.json` (Node 22.12+ within version 22, or Node 24). Provision only the independent project's settings in ignored local files. Check `.vercel/project.json`, if present, against isolation configuration. API-local settings do not authorize new capabilities or production data edits. Workers stay off even though their dependencies/typechecks are installed.

For a pre-existing feature worktree, register it from that worktree:

```bash
node scripts/session.mjs register --claim src/pages/Records/FilterPanel.tsx --port 5184 --note "Existing session; no migrations applied."
```

## Reserve and coordinate work

Read the generated board before editing, and add every new area before touching it:

```bash
node scripts/session.mjs claim --claim src/lib/records/filter.ts --claim database/public/records
node scripts/session.mjs status --note "Filter implemented; build pending; no migrations applied."
```

Claims are literal relative files/folder prefixes, case-insensitive; parent and child claims conflict. No wildcards. Database claims are coordination labels, not real files: claim the specific table/function, and claim broader shared permission areas when changing them. Claim shared integration files such as `src/App.tsx`, `package.json`, lockfiles, and permission helpers separately. Resolve conflicting intent with the owner before editing. Do not message other chats without user authorization; the board can record the dependency for the user to route.

The JSON registry is authoritative; the Markdown board is its human-readable view. Note/status updates retain previous notes so completing a session does not erase release evidence. Updates serialize through atomic directory creation and an atomic JSON replacement. If `.board.lock` is held, retry later. Never remove a lock merely because it is old. An interrupted update can leave the Markdown view stale; an owner-verified recovery followed by a status update regenerates it. Keep notes free of secrets.

The imported marketing reservations came from the workspace instructions and current Git status. Its owner must confirm which migrations were already applied; this process has not inspected the live migration history.

To narrow a broad reservation after coordination, first claim the exact area you still own, then release only the original claim:

```bash
node scripts/session.mjs claim --claim database/public/files/triggers/instagram_guard
node scripts/session.mjs unclaim --claim database/public/files --note "Upload-trigger owner may reserve its separate trigger."
```

`unclaim` matches an exact claim owned by the calling session, preserves its status and port, and records the release on the board. It cannot release another session's claim or implicitly remove child reservations. Retain at least one claim until using the normal handoff/completion process. Worktrees with an older helper can invoke the updated helper by absolute path from their own worktree.

## Commit, synchronize, and check

Review before staging and stage exact paths:

```bash
git status --short
git diff --check
git diff
git add src/pages/Records/FilterPanel.tsx src/lib/records/filter.ts
git diff --cached
git commit -m "Add records filter"
git fetch origin main
git log origin/main --oneline -20
```

With a clean worktree, run the rebase as its own command:

```bash
git rebase origin/main
```

Then inspect `git status` and the diff against `origin/main`. Resolve mechanical conflicts while preserving the latest shared behavior. For conflicting product or permission logic, record the blocking files and ask the user to decide. Do not guess with blanket `--ours`/`--theirs`. Use `git rebase --abort` if a safe decision cannot be made; preserve the original committed work.

Run the project checks:

```bash
node scripts/verify.mjs
```

Fast mode runs its checks in parallel and only what the diff against `origin/main` can break: whitespace, the isolation/service-client guards, one incremental typecheck of `src`, `api` and `middleware.ts` (reruns recheck only changed files), and the tests related to changed files. Session-tool tests, the worker typecheck and dependency audits run only when their files changed. It does not run `vite build`: GitHub builds every commit a ship or release checks, Cloud Build builds every push to `main` (other branches do not deploy), and a failed build leaves the previous version live. `node scripts/verify.mjs --full` (or, optionally on Windows, `scripts/verify-session.ps1 -Full`) runs everything CI runs, including the Vite build, with the screen checks the diff reaches (`--all-screens` for all 62); use it for dependency upgrades, build-config changes, and a locked release with `--local`. GitHub runs every check of a ship or release on its exact commit, the screen checks for the screens it edits, and all of them once a day (`docs/deployment.md`). Relevant UI changes also need browser verification at the reserved port; schema changes need local migration/permission verification. A passing build does not prove production deployment or database state.

## Published branch rebases without force-push

Rebase can change commit identities ([Git documentation](https://git-scm.com/docs/git-rebase)). If the branch was already published and a normal push would no longer fast-forward, preserve that remote branch and create a successor:

```bash
git switch -c codex/records-filter-sync-20261006a
node scripts/session.mjs register --note "Successor to previous published branch after rebase; old remote ref retained."
```

Choose a new unique name and your own agent prefix. Registration transfers reservations and the port from the previous branch in the same worktree and marks the old session entry complete. Update any existing PR to the successor branch or create a replacement as appropriate, without changing another session's refs. Publication still requires explicit user authorization. Never force-push, including `--force-with-lease`.

## Code-only release — only when asked to push/deploy

A change that does not add or edit `supabase/migrations` ships with one command from the session worktree:

```bash
node scripts/ship.mjs
```

It takes no release lock; Git's fast-forward rule serializes pushes. **Run it in the background and wait for it; never interrupt it** (an agent's foreground command is cut off at 10 minutes). If it stops anyway, run it again: a stopped run has pushed nothing to main. In order, it:

1. Requires committed work, a registered `claude/` or `codex/` worktree and no held release lock (a migration release in progress), on this computer or the shared one on GitHub (`db-release/test`).
2. Fetches `origin/main` and rebases onto it. On conflicts it aborts the rebase, leaving the branch as it was; resolve with `git rebase origin/main` as described above and rerun.
3. Refuses changes under `supabase/migrations`, and exits if `origin/main` already contains HEAD.
4. Runs the checks. **On GitHub on that exact commit** (owner decision, 7 Dec 2026: GitHub does all the checks, Google Cloud only applies and deploys): it pushes HEAD to a temporary branch of its own (`check/<claude|codex>-<sha12>-<random>`), and waits for GitHub's workflow "Independent foundation" (`.github/workflows/ci.yml`) on a push of exactly that commit: every check of `verify.mjs --full` but the screen checks, with only the screen checks for the screens the diff edits, then deletes the branch. Since 14 Dec 2026 this takes about 3 to 5 minutes: static checks, the build and the unit tests (in four parts, only those the diff reaches) run side by side; each part of the screen checks builds its pages once; a failed screen check or unit test file runs once more, and one that then passes is logged as unreliable; and pictures of the checked screens with a short evidence summary are saved for reviewers (`docs/deployment.md`, "Checks on GitHub" and "Which screen checks run"; [reviews-and-testing.md](process/reviews-and-testing.md)). Meanwhile it runs the light local checks (verify.mjs without `design rendered` and `design screens`). A result that already exists on the commit is used, and so is a passed result for an earlier commit with exactly the same files. A failure stops the ship and prints each failed job and step with the end of its log; nothing reaches main. A result on any other commit, a pull request's run and the nightly run never count. A run stopped while ship waits (a part past its time limit, or cancelled on GitHub) is a failure: each stopped part's log is shown. While the run is queued or its parts wait for free machines, ship says so every minute, with how long it has waited and the limit. When GitHub refuses to run (billing or its spending limit, or a run that never starts or has no jobs, unless the commit changes `.github/workflows`), ship prints a loud notice and runs every check on this computer instead, as `--local` does. **With `--local`, on this computer:** `scripts/verify.mjs`, every fast check for the diff, unless they already passed on that exact clean HEAD (a stamp that left any check out does not count). It also prints a note when GitHub's nightly run of every screen check is more than 26 hours old or failed; that holds nothing.
5. Pushes exactly the checked commit to main (it stops if HEAD moved in the worktree meanwhile, or if a migration release took the lock). If main moved, it fetches, rebases and retries (three attempts), never forcing; the rebased commit is a new commit, so step 4 runs again for it. After three tries it stops and says main kept moving.
6. Records the push on the board, with which checks ran, then polls production `/api/version` for up to 15 minutes until it serves this commit or a later one that contains it, and records that too. `--no-wait` skips the wait.

A whole ship, from the command to TEST serving the commit, takes about 8 to 9 minutes (14 Dec 2026).

Where the checks run by default is `CLOUD_CHECKS_BY_DEFAULT` in `scripts/ci/switches.mjs`: on since 7 Dec 2026 (GitHub). Rebase onto main before shipping: a worktree with an older `ship.mjs` checks on this computer by default, and its `--cloud` starts Google's old check triggers.

A GitHub result that failed for a reason unrelated to the change (a test that depends on the date or on timing) is reused on that commit. Fix the cause; to run the same checks again on the same commit, use `node scripts/ship.mjs --recheck`. The newest run on the commit counts.

Afterwards, open the changed feature in production once, then mark the session complete. If production does not update, inspect the Cloud Build build for that SHA (`gcloud builds list --region=me-central2 --project=wassel-ksa-shared`); a failed build leaves the previous version live, so fix forward with another commit.

## Migration release (locked) — only when asked to push/deploy

Use this for any change under `supabase/migrations` or any other live database change. One session is the release owner. A release request applies to that task's committed diff; it is not permission to bundle other sessions' WIP. Do not push main for a feature-branch handoff request. If branch protection requires a PR, use the required review/check path rather than bypassing protection; ensure its integration method preserves the linear history policy.

**The test company: one command, with the apply in Google Cloud (since 6 Dec 2026).** Any session with push access may use it, for the test company only (the owner, 6 Dec 2026; `docs/deployment.md`, "Who can apply").

```bash
node scripts/fleet/release-test.mjs --note "Release <what>; migrations <files>" [--local]
```

It takes about 20 to 30 minutes: **run it in the background and wait for it; never interrupt it.** In order, it rebases and runs the full checks (on GitHub on that exact commit on a `check/` branch: every full check, with only the screen checks for the screens the release's diff edits, and the light local checks meanwhile; with `--local`, or by itself after a loud notice when GitHub refuses to run, `verify.mjs --full` on this computer, which runs the same screen checks), then takes the shared release lock (or uses the one this session already holds: from `session.mjs lock --shared yes`, or from an earlier run of this command, whose token it finds in `.release.lock`; `--token <token>` names another). It stops while this computer's lock is held by another session. If main moved meanwhile, it rebases and checks the new commit again under the lock. Then it moves the lock to apply that commit: Google Cloud applies its pending migrations to the test company's database in about a minute (trigger `test-chain-apply`: the chain check first, then each pending file in its own transaction, recorded in the ledger under that commit), and the command waits for the result on GitHub. Right after, it pushes the commit to main, waits for test.app to serve it, records each step on the board and releases the lock. The lock is held for the apply and the deploy only, about 5 to 15 minutes, while every ship, on every computer, waits. No Google sign-in is needed on the computer.

- `--check-only` stops after Google Cloud has checked the chain (nothing written, nothing pushed); `--keep-lock` keeps the lock for more work; `--recheck` runs GitHub's checks again on a commit whose earlier result failed.
- Where the full checks run by default follows `CLOUD_CHECKS_BY_DEFAULT` (`scripts/ci/switches.mjs`, GitHub), as for ship; the apply runs in Google Cloud either way, and the board note says where the checks ran.
- If it stops before the apply (a failed check, a stopped command), it gives back a lock it took. If anything fails after the apply started, the lock stays held and the command says what happened and where to look; fix forward and **run the same command again from the same worktree**: it carries on with that lock, and applied files are never applied twice.
- A lock whose holder is gone (their computer is off): ask the holder first. Then `node scripts/fleet/release-test.mjs --clear-abandoned <lock commit>`, naming the 12-character lock commit `node scripts/session.mjs list` shows, removes it; it refuses while Google Cloud is still working on it and records the removal on the board. The holder's next `unlock` removes their own copy.

Smoke-test the changed feature on test.app afterwards, as step 5 below says.

The manual steps below remain the way for Control (`control-chain.mjs`) and for when Google Cloud cannot apply. The lock is the same shared lock either way.

1. Commit only your intended changes, ensure `git status --short` is empty, then acquire the lock:

   ```bash
   node scripts/session.mjs lock --note "Release records filter; no migrations."
   ```

   Save the returned token. The lock is a branch on GitHub, `db-release/test`, which every computer (Rayyan's Mac, Saad's PC) and Google Cloud see (`SHARED_LOCK`, on since 6 Dec 2026); a copy stays in `.release.lock` beside the main checkout. It records the owner, worktree, note and time, and only the SHA-256 of the token. Another shipping session, on any computer, must wait: `ship.mjs`, `session.mjs lock` and `release-test.mjs` refuse while it is held, and `session.mjs list` shows who holds it.

2. Under the lock, fetch/show recent main, rebase as a separate command, review the final diff, and run the full checks: `node scripts/verify.mjs --full`, or on GitHub by pushing the commit to a `check/<claude|codex>-<sha12>-<random>` branch and waiting for the "Independent foundation" run of that push on it (Actions tab; delete the branch afterwards). Record the resulting full SHA with `git rev-parse HEAD`. If the SHA changes, earlier check/deployment evidence does not cover the new revision.

3. Follow the migration section if needed. Apply additive changes while the old app still works. Never release code requiring a schema that has not been verified. If main moves after schema application, reconcile before repeating; already-applied migrations are not reapplied.

4. Confirm `git merge-base --is-ancestor origin/main HEAD` succeeds and inspect `git status` again, then:

   ```bash
   git push origin HEAD:main
   ```

   A non-fast-forward rejection is a coordination event: fetch/rebase/review/recheck while holding the lock, then retry normally. Never force it. Push authorization covers this main push, which Cloud Build deploys to TEST; it does not enable disabled workers or external integrations.

5. Verify in Cloud Build that the `test-app-main` build for the full intended SHA succeeded, including its `chain-check` step (the deploy gate, `docs/deployment.md`), and that Cloud Run `test-app` serves it. A local build is not proof. Then read the public endpoint and inspect the feature:

   ```powershell
   Invoke-RestMethod 'https://test.app.wassel.re/api/version'
   ```

   Its 12-character SHA must match the verified production commit prefix. `unknown` is not evidence. If a later deployment has superseded yours, fetch its commit and prove your release is its ancestor; also verify its behavior. Production smoke checks include load/sign-in, the changed flow, errors, and relevant authorization boundaries. Use disposable fixtures only when needed and remove them.

6. Record full SHA, deployment identifier/URL, production result, checks, migrations and application time, and any follow-up in the board. After verification, release:

   ```bash
   node scripts/session.mjs unlock --token <returned-owner-token>
   ```

The lock is cooperative: it blocks every computer and the cloud apply that use these tools, but not a person or agent who pushes main or applies migrations without them. Never delete `db-release/test` (or the `.release.lock` folder) without its holder. A lock without its shared part exists only in the folder; `unlock` releases it.

## Database migrations

Use the existing reviewed baseline; never recreate the source project's history. Reserve the database objects before designing the change. Create a timestamped migration using the installed CLI, then claim its generated filename before editing it. Discover supported options through `--help` ([Supabase migration workflow](https://supabase.com/docs/guides/deployment/database-migrations)):

```bash
npx supabase migration new add_record_filter_index
node scripts/session.mjs claim --claim supabase/migrations/<generated-filename>.sql --claim database/public/records
```

Check uniqueness against fresh main and other reservations. Never rewrite a migration already applied anywhere; create a forward migration. Never run a remote reset or blind history repair. Local disposable database testing is allowed; live changes require a reviewed release, independent credentials, target verification, and the release lock.

At release time, inspect the bound project's actual migration history and reconcile it against fresh main and this worktree. Confirm applied versions and corresponding SQL/results, including any previously applied marketing migrations still absent from main. If files/history disagree, stop for reconciliation rather than reapplying or marking success blindly. Apply only the reviewed pending set through the project's supported migration tools, verify history and schema/permission behavior afterward, and record evidence on the board. RLS, grants, caller permissions, private storage, administrator boundaries, and disabled integrations remain part of acceptance.

Prefer additive columns/tables/indexes and compatible function changes. Split destructive cleanup into a later release after all deployed code no longer needs the old schema. A code rollback does not roll back the database; plan a compatible forward correction separately.

## Failure and recovery

On failed or uncertain production/schema verification, retain the release lock, record the state and full SHA, and complete the investigation or hand it off. If no remote action happened, note the failure and release the lock normally. Once a remote action happened, record actual state and a recovery plan before passing ownership to another releaser; do not leave an unexplained stale lock.

For an abandoned lock, inspect `node scripts/session.mjs list` (the shared lock's holder and note), `owner.json`, the owning session, processes, remote main, production deployment, migration history and the last `test-chain-apply` build. Confirm no release is still running and obtain ownership coordination before clearing it with `node scripts/fleet/release-test.mjs --clear-abandoned <lock commit>` (shared lock) or by removing this computer's `.release.lock` (an old local-only lock). Age/PID alone is insufficient, and a restarted process may invalidate a PID inference. If the shared lock is already gone or now someone else's, `session.mjs unlock` with your token removes only this computer's copy.

Rollback normally means a new committed revert of the identified release commits, rebase, checks, authorized main push, and production verification under the same lock process. Avoid reverting later sessions' changes. An urgent Cloud Run rollback (`gcloud run services update-traffic`, `docs/deployment.md`) also requires verifying that the older app is compatible with the current database and recording production's divergence from main. No reset/force-push of main.

## Handoff and cleanup

Commit WIP locally first. On explicit permission to publish the handoff, fetch/check recent main and push the feature branch:

```bash
git push -u origin HEAD
node scripts/session.mjs status --status handoff --note "WIP committed/published; next: filter UI QA. Checks: build passed. Migrations: none. Release lock: none. Port: 5184."
```

Without publication authorization, retain the local committed worktree and write the same handoff note stating it is local only. Handoff retains claims and port; the receiving owner resumes that same worktree and marks it active. Include commit/branch, next steps, exact applied/pending migration versions, tests, required independent settings, and lock state. Do not delete an unfinished session or someone else's server.

After release verification, stop your own server and mark complete. From the main checkout, ensure the worktree is clean and its commits are preserved, then remove only that worktree:

```bash
node scripts/session.mjs status --status complete --note "Released and verified; evidence recorded above; server stopped."
# Run the following from the main checkout, replacing paths/branch with this completed session.
git worktree remove /Users/rayyanabanumay/Coding/Projects/Wassel/app-worktrees/<topic>-<id>
git branch -d codex/<topic>-<id>
```

`status complete` runs in the session worktree before removal. `git branch -d` may refuse depending on its upstream; leave the branch and investigate rather than adding force. Do not delete retained remote handoff branches automatically.

## Adoption

These tracked instructions and helpers are available to new worktrees after this change is integrated into main through an explicitly authorized release. Existing worktrees read the process in this worktree until then; they pick up tracked changes through a clean rebase afterward. The shared board already reserves the process session and the existing marketing session. No existing worktree is rewritten or rebased during installation.
