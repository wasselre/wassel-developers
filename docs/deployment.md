# How deployment works (since 3 Dec 2026: Google Cloud, Dammam)

**Read this before any push, deploy or release.** Wassel no longer runs on Vercel or hosted Supabase. Both subscriptions
were cancelled on 6 Dec 2026, as was Fly.io. Anything in this repository that still says "Vercel deploys main" (for
example `vercel.json`, older docs) describes the old setup. This page wins.

## Where everything runs

All of it is in Google Cloud, region `me-central2` (Dammam), on the billing account of CNTXT (Google's Saudi partner).

| What | Address | Google project | Runs on |
|---|---|---|---|
| Test company app (test.app) | https://test.app.wassel.re | `wassel-wd-test` | Cloud Run service `test-app` |
| Test company database, sign-in, files | https://test-data.app.wassel.re | `wassel-wd-test` | Supabase's self-run stack on server `wd-test-supabase` |
| HQ (Wassel's control room) | https://hq.wassel.re | `wassel-wd-control` | Cloud Run service `hq` |
| Control database | https://control-data.app.wassel.re | `wassel-wd-control` | Supabase's self-run stack on server `wd-control-supabase` |
| Website | https://wassel.re | `wassel-web` | Cloud Run service `website` (repo `wassel-website`) |
| Connect relay (Google Ads and other sign-ins) | https://connect.wassel.re | `wassel-web` | Cloud Run service `connect-relay` |
| Builds, app images, DNS, archive | none | `wassel-ksa-shared` | Cloud Build, Artifact Registry `apps`, Cloud DNS, bucket `wassel-ksa-archive` |

There are no customer companies on Google yet. The test company is the only company. **Before the first customer:** the
release path for customers (the `release` branch, `scripts/fleet/rollout.mjs`, `docs/fleet/releases.md`) still uses the
old hosted Supabase, Vercel and Fly tokens and GitHub Actions. It has to be rebuilt for Google first: one build per
customer that follows `release`, with the same deploy gate, and `rollout.mjs` applying migrations over the IAP tunnel.

The server files live in the `wassel-re/wassel-infra` repository (Terraform), not here.

## Code: a push to `main` deploys by itself (Cloud Build)

Google **Cloud Build** watches this repository through its GitHub app. A push to `main` starts the matching trigger in
`wassel-ksa-shared`. Each build runs as `deployer@wassel-ksa-shared`.

| Trigger | Starts when `main` changes in | Build file | Deploys |
|---|---|---|---|
| `test-app-main` | any file | `cloudbuild/app.yaml` | `test-app` (test.app) |
| `hq-main` | `control/app/**`, `server/**` (hq, app, build, health), `cloudbuild/hq.*`, the HQ build scripts and bindings, `package*.json` | `cloudbuild/hq.yaml` | `hq` (HQ) |
| `connect-relay-main` | `infra/connect-relay/**`, `server/relay.ts` and the shared server files, `cloudbuild/relay.*`, `package*.json` | `cloudbuild/relay.yaml` | `connect-relay` |
| `website-live` (repo `wassel-website`) | branch `codex/jobs-public-20261117`, **then waits for an approval** in Cloud Build | `cloud-run/cloudbuild.yaml` | `website` |

What one build does (`cloudbuild/app.yaml`):

1. Reads the company's public keys from Secret Manager (nobody types them).
2. Builds one image for that company only.
3. Tests the image inside the build: every route loads, the server starts, and `server/smoke.mjs` checks `/api/version`.
4. Pushes the image to Artifact Registry in Dammam.
5. Deploys a new Cloud Run revision.

**A failed build changes nothing:** the previous version stays live. A build takes about 3–5 minutes and costs about $0.12.
Dammam has no free build minutes.

**What you see on a GitHub commit:**

- `test-app-main`, `hq-main`, `connect-relay-main (wassel-ksa-shared)`: these are Google's builds.
  - Green: built and live.
  - Red: the build failed, so nothing changed.
  - Grey "neutral" ("Changed files did not match file filter"): that app wasn't touched, so it wasn't rebuilt. This is normal.
- `Vercel – …` statuses: leftovers from the cancelled Vercel setup, safe to ignore. They stop once the Vercel GitHub app is removed from the `wasselre` account.
- GitHub Actions (`checks`, `rendered`, workflow `.github/workflows/ci.yml`): switched off on 6 Dec 2026 (the account's Actions billing), on again since 7 Dec.
  - `checks` runs on every push to main and every pull request.
  - `rendered` runs only the screen checks for the screens the change edits (owner decision, 7 Dec 2026, "Which screen checks run" below; all of them on every push cost about 43,000 GitHub minutes in November). `scripts/ci/github-screens.mjs` chooses them by the same rule as `verify.mjs` and the cloud checks, and its first step prints which file chose which check. It installs no browser when none are chosen.
  - All 62 run once a day at 12 am Riyadh (21:00 UTC, on main), when started by hand (Actions → Independent foundation → Run workflow), after a forced push, and when the diff cannot be read. The nightly run is an extra check: nothing waits for it, and a failure there is reported, it never holds main or a release. It skips `checks`.

**HQ redeploys on shared files.** `hq-main` also starts when `package.json`, `package-lock.json` or the shared
`server/` files change. So a dependency update for the app restarts and rebuilds hq.wassel.re too, even with no HQ
code change. Ask before changing `package*.json`, `server/**` or `control/app/**`, and check https://hq.wassel.re after
such a push.

Other branches and pull requests do not deploy. GitHub Actions checks them (above) but deploys nothing; the checks a
ship relies on run on the computer, or in Cloud Build when asked (next section).

### Checks in Cloud Build (6 Dec 2026): opt-in for now

The checks can run in Google Cloud instead of on the computer. **For now that is an option, `--cloud`; the default is
still the checks on the computer, as before 6 Dec.** The two switches are in `scripts/ci/switches.mjs`:
`CLOUD_CHECKS_BY_DEFAULT` (ship and release-test check in the cloud unless given `--local`) is `false` until the full
checks pass on main in the cloud, and is switched on by a commit to main only after the coordinating session has been
told. `SHARED_LOCK` (every `session.mjs lock` is also the shared lock on GitHub, and ship refuses while it is held) is
on since 6 Dec 2026 (below).

Plain pushes to `claude/` and `codex/` branches run nothing in the cloud (cost). Three things do, all in wassel-ksa-shared,
me-central2, as the service account `checks` (writes its build logs, nothing else: no secret, no deploy, no database):

| What | Branch | Triggers (GitHub check names end in `(wassel-ksa-shared)`) | Scope |
| --- | --- | --- | --- |
| `node scripts/ship.mjs --cloud` | `ship/<agent>-<sha>-<random>` | `wassel-developers-ship-checks`, `wassel-developers-ship-screens` | the diff's checks |
| `node scripts/fleet/release-test.mjs --cloud` | `fullcheck/<agent>-<sha>-<random>` | `wassel-developers-checks`, `wassel-developers-screens` | full, with the screen checks its diff edits |
| Nightly, 02:00 Riyadh (paused; every screen check now runs nightly on GitHub instead) | `main` | the same two full triggers, started by Cloud Scheduler | full, every screen check |

- **The diff's checks** (`_SCOPE=diff`) are what `node scripts/verify.mjs` runs for the commit's diff against main,
  with only the screen checks for the screens that diff edits (`verify.mjs --screens`; "Which screen checks run"
  below). **The full checks** (`_SCOPE=full`) are every check of `node scripts/verify.mjs --full` but the screen
  checks; on a release's `fullcheck/` branch the screen checks are again only those its diff against main edits, and
  on main or in a hand run every one. Both run on the repo's made-up project (`.env.example`, never a real company's
  values). A diff's pass has its own check names and never counts for a release.
- **Which screen checks run (owner decision, 7 Dec 2026).** In the owner's words: "It should only review screens where
  the code was edited. If there is a button which is used across different screens, it doesn't mean it needs to review
  all of the screens. Just one time is enough. Even if there is a database change ... It should follow the same rule:
  only the screen it touches." And: "12 am is just an additional full check." This decides only which checks run; no
  check's own assertions change. It holds for `verify.mjs`, `ship.mjs --cloud`, `release-test.mjs --cloud` and GitHub
  (`scripts/product/screen-map.mjs`, `chooseScreenChecks`). Each changed file is checked once:
  - a file one check loads runs that check; a file several checks load runs once, on one of them (one this change
    already runs, else the most specific);
  - shared code runs once, on its area's check: the standard controls and design tokens on `standard-controls.mjs`
    (it renders the shared menu and the list's filter row), the shell, router, access helpers and the build and package
    settings on `shell.mjs` (the real header, sidebar and every workspace's sections), the screen runners and the map on
    `standard-controls.mjs`. The design-standard preview check (`check-design-rendered.mjs`) still runs when the
    standard controls change;
  - a migration runs, once each, the checks whose code names a public table, view or function it creates, alters,
    drops or writes rows to; a migration none of whose names a check's code names runs its workspace's check (from its
    file name, then the names it touches; `WORKSPACES`), or `home.mjs`. The screen checks run on built-in sample data,
    never a database, so this shows the screens still draw; the migration itself is checked by the database tests,
    the chain check and the test company's apply;
  - a page or module in `src/` no check loads runs its workspace's check, or `home.mjs`; server code no check loads,
    tests, `docs/`, top-level Markdown, `cloudbuild/`, `.github/`, `worker/`, `runner/`, `control/` and `infra/` run
    none.
  All 62 run only with `verify.mjs --full` on a computer, when there is no diff to read, when the map cannot be built,
  and once a day on GitHub. Every run prints which file chose which check, and why. Over the 20 pushes to main before
  7 Dec 09:00 Riyadh it chooses 22 check runs in all (3 pushes none, 13 one, 3 two, 1 three), where the earlier rule
  chose 196 (all 62 for 2 of them, 5 to 7 for most) and GitHub ran 1,240.
- **Two machines:** `cloudbuild/checks.yaml` runs verify.mjs with every check but the screen checks, and part 1 of the
  screen checks five at a time; `cloudbuild/screens.yaml` runs part 2 seven at a time (`scripts/ci/screens.mjs
  --shard`: every file in `scripts/product/rendered/` once, split by measured time; legal.mjs as its phone and computer
  widths at once, property.mjs as its four width and language parts). Each job's Vite starts from a copy of a cache
  built once for the configuration its check serves with (the app's `vite.config.ts`, or the one
  `src/dev/screens/…/vite.config.mjs` the check names: Vite keys its cache on the configuration, so a screen
  configuration with a plugin or alias of its own needs its own). Nothing is skipped, retried or loosened; each build's `result` step fails it and prints why. Both
  checks must pass. Machines: `E2_HIGHCPU_32` in Dammam, image `mcr.microsoft.com/playwright:v1.63.0-noble` (matches the
  repo's playwright-core). History beyond the one-commit checkout comes with a read-only token Cloud Build gives its own
  identity (`scripts/ci/git-credential.mjs`).
- **The nightly run** shows whether main passes in the cloud (the condition for switching `CLOUD_CHECKS_BY_DEFAULT`
  on). Cloud Scheduler jobs `nightly-wassel-developers-checks` and `-screens` start the two full triggers on main as
  `nightly-checks`, which may only start builds and act as `checks`. They stay paused until these build files are on
  main. See the results with `gcloud builds list --region=me-central2 --project=wassel-ksa-shared
  --filter='substitutions.BRANCH_NAME=main AND substitutions._SCOPE=full'`.
- **One exact commit:** ship and release-test push the commit to a branch of their own, wait for the checks Cloud Build
  reports on that commit (a check of the same name from anything else never counts), and push exactly that commit to
  main only after both passed. A result on another commit never counts. Meanwhile they run the light local checks
  (verify.mjs without `design rendered` and `design screens`). A result on a commit is reused; for one that depended on
  the date or on timing, fix the cause, or pass `--recheck` (with `--cloud`) to run it again. The newest run counts.
- **Main gained only documentation (7 Dec 2026):** when main moves during the checks, the rebased commit is a new
  commit and is normally checked again. It reuses the passing result instead when every commit main gained since the
  checked commit's base changes only `docs/**/*.md` or top-level `*.md` files (plain files; no merge commit, link or
  move to another path) and its tree differs from the checked commit's only in such files. Two documents a test reads
  never count (`docs/cloud-run.md`, `docs/onboarding.md`, in `READ_BY_CHECKS`, `scripts/ci/docsOnly.mjs`). No cloud-only
  check reads the others; the two guards that do (the isolation audit, the Control deploy-line scan) are light local
  checks, which run on the rebased commit before it is pushed. The board note names the commit whose result was reused.
  A test fails when a test or script starts reading a document by name without being listed.
- **Queued behind other checks (7 Dec 2026):** two check builds run at a time in the region (64 build CPUs), so a build
  may wait in Google Cloud's queue. GitHub shows it "queued", with a start time that is when it was queued. The wait
  (`waitForCheck`, `scripts/ci/github.mjs`) counts its time limit (50 min for checks, 15 min for the test company's
  apply) only from when the build is seen running. A queue is waited for: past 2 hours it is reported, again every 30
  min. The check builds and the apply may queue 3 hours before Google Cloud expires them (`queueTtl` in
  `cloudbuild/checks.yaml`, `screens.yaml`, `chain-test.yaml`; Google's default is 1 hour), and the wait stops at 200
  min of queue, when the build can no longer be waiting. A time limit on a build GitHub shows stops only the wait, not
  the build: it finishes and its result lands on the commit. Running the same command again uses that result when the
  commit is unchanged (main has not moved, or gained only documentation). Local checks failing, Ctrl-C, or no build
  appearing in time still cancel the branch's builds. A process killed outright leaves its builds queued (up to 3
  hours) and then run unread, about $1.40 per machine: cancel them with `gcloud builds cancel`.
- **Reading a failure:** the GitHub check links to the build; `gcloud builds list --region=me-central2
  --project=wassel-ksa-shared` and `gcloud logging read 'resource.type="build" AND resource.labels.build_id="<id>"'
  --project=wassel-ksa-shared --order=asc --format='value(textPayload)'` show its log.
- **Linux is not the Mac:** some screen checks pass on a Mac and fail on the cloud's Linux, where system symbols such
  as ⇅ fall back to other fonts with other widths (a 41 px tap target where the Mac draws 44) and keyboard keys such as
  End behave as they do on Windows and Android. These are real failures for those users; fix the screen, never the
  check.

**Run ship and release-test in the background and wait for them; never interrupt them.** With `--cloud` they take 5 to
30 minutes, and an agent's foreground command is cut off at 10. A stopped run deletes its temporary branch, gives back
a lock it took before anything was applied, and is resumed by running the same command again from the same worktree.

The infrastructure is in wassel-re/wassel-infra (`ksa-base/release-builds.tf`).

#### Measured (6 Dec 2026)

- **Time:** run 4 (commit `5c9c1987`, builds `654d9a5a` and `7124142f`), full scope: about a minute queued, 27 s setup,
  verify.mjs without the screen checks about 4 minutes, screen checks part 1 11.8 minutes beside it (machine 1: 13.3
  minutes in all). Part 2 took 26.7 minutes because `legal.mjs` alone took 26.7 (1603 s; it passed); every other check
  took under 6. legal.mjs now runs as two jobs, which puts each machine's longest job at about 14 minutes. A diff that
  doesn't reach the screen checks takes about 6 minutes.
- **Cost:** an `E2_HIGHCPU_32` build minute costs about $0.10 in me-central2. A full run (two machines, about 14 minutes
  each) costs about $2.8; a ship's diff about $0.7 without the screen checks and about $2.8 with them; the nightly run
  about $85 a month; the test company's apply or lock build (default machine, about a minute) about $0.01. While the
  cloud checks are opt-in the cost is what people ask for plus the nightly run. With them on by default, at last
  week's pace (about 30 ships a day, 40% reaching the screen checks, a few releases a day, some ships checked twice
  after a collision), about $1,500 to $2,300 a month. Running only the screen checks a diff reaches, instead of all of
  them, would cut most of the rest.
- **With the screen map (7 Dec 2026):** at the week to 6 Dec's 85 pushes to main (49 reaching no screen check, 11
  some, 13 all, 12 locked releases) and the measured job times (a full run about 51 build minutes, both machines),
  about $930 a month before reruns: code-only ships about $510 (about $630 if every screen-reaching ship ran all the
  screen checks), locked releases' full checks about $260, the nightly run about $150. property.mjs's four parts
  (about 23 minutes each) make any run that reaches a property screen as long as a full one; splitting it further is
  the next saving.

### Shipping code (no migrations)

`node scripts/ship.mjs` rebases, runs the checks, pushes that commit to main and waits for production to serve it. By
default the checks run on the computer (verify.mjs), as before 6 Dec. With `--cloud` it starts the diff's checks in
Cloud Build on that exact commit instead and runs the light local checks meanwhile (above). When main moves during the
checks, the rebased commit is checked again. Give it the test company's address:

```sh
APP_ORIGIN=https://test.app.wassel.re node scripts/ship.mjs
```

The board note says which checks ran; say it in the pull request too. `--local` chooses the computer's checks once the
cloud is the default.

If production doesn't show your commit within 15 minutes, look at the build (not Vercel):

```sh
gcloud builds list --region=me-central2 --project=wassel-ksa-shared --limit=5
gcloud builds log <BUILD_ID> --region=me-central2 --project=wassel-ksa-shared
```

`curl https://test.app.wassel.re/api/version` shows the live commit. For HQ, it's `https://hq.wassel.re/version.json`.

## Database changes (migrations): never automatic. Apply first, then push

A push to `main` never touches a database. Migrations are applied **before** the code that needs them reaches `main`.

### The test company: from Google Cloud, in about a minute (6 Dec 2026)

```sh
node scripts/fleet/release-test.mjs --note "<what>" [--cloud]
```

One command does the whole locked release (`docs/session-process.md`): rebase, the full checks (on the computer, or with
`--cloud` in Cloud Build on the exact commit with the light local checks meanwhile), the shared lock, the apply, the push
to `main` right after, the wait for test.app, board notes, unlock. The checks run before the lock is taken (a commit
main gained meanwhile is checked again under the lock), so the lock is held about 5 to 15 minutes: the apply and the
deploy. The apply happens in Google Cloud, so no Google sign-in is needed on the computer. It always takes the shared
lock, and stops while this computer's lock is held by another session. If it stops, run it again from the same
worktree: it carries on with the lock it holds. `--clear-abandoned <lock commit>` removes a lock whose holder is gone,
after asking them (`docs/session-process.md`).

- **The shared lock** is a branch on GitHub, `db-release/test` (`scripts/fleet/lib/releaseLock.mjs`). Taking it pushes
  a new branch; while it exists Git refuses anyone else's (not a fast-forward), so one holder at a time across every
  computer and the cloud. Its commit message carries the holder, note, time and the SHA-256 of the token, nothing secret.
  `node scripts/session.mjs lock` and `unlock` take and release it (with this computer's copy in `.release.lock`);
  `list` shows the holder.
- **The apply:** moving the lock to apply pushes a commit whose files are exactly the release commit's. That push starts
  trigger `test-chain-apply`, which runs `cloudbuild/chain-test.yaml` as the service account `chain-test`: it opens
  Google's tunnel (IAP) to port 5432 of `wd-test-supabase` beside the build, gets the database password from Secret
  Manager (`wd-test-postgres-password`) as an environment variable, and runs `scripts/fleet/cloud-chain.mjs`. That checks
  the lock commit's files against the release commit, runs `apply-chain.mjs --check`, then applies the pending files,
  each in its own transaction, recorded in the ledger under the release commit, exactly as from a computer. The result
  shows on the lock commit as the GitHub check `test-chain-apply (wassel-ksa-shared)`. A lock commit that only holds
  the lock applies nothing; `--check-only` runs the check and writes nothing.
- **Least privilege:** `chain-test` can read that one secret, open the tunnel to that one instance on port 5432 only
  (IAM condition), and read the instance's description for the tunnel; nothing else. It cannot deploy: the code still
  reaches test.app only through `test-app-main` and its chain-check gate (below). Customer companies are never touched;
  they follow `release` through `scripts/fleet/rollout.mjs`.
- **Who can apply: any session with push access, to the test company only.** The owner decided on 6 Dec 2026, in his words: "Whoever you think, any session can update it. Any session, just get it over with: fix it, make it work". Anyone who can push to
  wassel-developers can push a lock commit, and its build runs that commit's `cloudbuild/chain-test.yaml` with the test
  company's database password. GitHub write access is the boundary, as it already is for main, which deploys TEST;
  cloud-chain's checks catch mistakes, not intent. The account reaches wd-test only, never a customer: customer
  companies follow `release` through `scripts/fleet/rollout.mjs`.
- **Why a Git branch:** every computer and Cloud Build already reach GitHub with their own access, and a refused push
  is atomic, so no new service or credential is needed; and the move to apply is the very push that starts the cloud
  apply, on exactly that commit's files.

The infrastructure is in wassel-re/wassel-infra (`ksa-base/release-builds.tf`, `stacks/wd-test/release-chain.tf`).

### By hand (Control, or when Google Cloud can't apply)

1. Take the release lock (`node scripts/session.mjs lock --note <what>`), as AGENTS.md says.
2. From a clean checkout of the exact commit, apply the chain to the stack:
   - Test company: `scripts/fleet/apply-chain.mjs`.
   - Control: `scripts/fleet/control-chain.mjs`.

   Both reach the stack's database through Google's private tunnel (`scripts/fleet/lib/directDb.mjs`, `gcloud compute ssh
   --tunnel-through-iap`). This needs a Google login with access to that project.
3. Check the result: the chain's ledger, plus a real call on test.app.
4. Merge or push to `main`, so Cloud Build deploys the code.
5. Release the lock.

**The deploy gate (6 Dec 2026).** The build checks the order for you. Its `chain-check` step runs after the image is
built, tested and pushed to the registry, and before the deploy. It sends every file name in `supabase/migrations` to the company's database
(`public.app_chain_missing`, through the public data address with the public key). If any is missing from the chain
ledger (`fleet.applied`), the build stops with the list and nothing is deployed. The same happens if the database
can't be asked. Then apply the listed migrations with `apply-chain.mjs` and rerun the build (this builds whatever `main` is now,
not the exact failed build):

```sh
gcloud builds triggers run test-app-main --branch=main --region=me-central2 --project=wassel-ksa-shared
```

The reverse slip is still yours to avoid: a migration applied to TEST whose code never reaches `main` makes the next
`apply-chain` stop. Apply right before the push, never long before.

**One release at a time.** The release lock is shared (6 Dec 2026, `SHARED_LOCK` in `scripts/ci/switches.mjs`): every
`node scripts/session.mjs lock` takes this computer's folder and `db-release/test` on GitHub, which every computer and
the cloud apply see, and `ship.mjs` refuses while either is held. A lock taken by an older copy of `session.mjs` exists
only on that computer, so pull main before releasing.

The old hosted refs (`rcuyn…`, `kaosx…`, `dcxgq…`) are deleted. The fleet tools refuse them (`DELETED_HOSTED` in
`scripts/fleet/lib/supabase.mjs`). Never point a tool at `*.supabase.co`.

**Edge Functions** aren't deployed by Cloud Build either. They're copied onto the stack with
`scripts/fleet/stack-functions.mjs` (`--control` for Control), never with `supabase functions deploy`. See `docs/cloud-run.md`.

## Server and settings changes

- **Cloud Run settings and secrets** (environment variables, keys): in Google Cloud (Cloud Run → service → Edit) or
  in the trigger's substitutions. Secret values live in Secret Manager in the company's project. Never put a value in
  the repo.
- **Servers, front doors, firewalls, DNS:** Terraform in `wassel-re/wassel-infra` (`stacks/wd-test`, `stacks/wd-control`,
  `stacks/web`, `dns`). Run `scripts/tf.sh <dir> plan` first; an apply needs the owner's yes.

## Rolling back

Code: send traffic back to the previous revision. It takes seconds and doesn't need a rebuild:

```sh
gcloud run revisions list --service=test-app --region=me-central2 --project=wassel-wd-test --limit=5
gcloud run services update-traffic test-app --to-revisions=<previous-revision>=100 --region=me-central2 --project=wassel-wd-test
```

Then revert the commit on `main`. **Pinned traffic stays pinned:** later builds create revisions but don't go live until
you run `gcloud run services update-traffic test-app --to-latest --region=me-central2 --project=wassel-wd-test`.

Migrations: there is no automatic undo. Write a new, backward-compatible migration. The stacks have backups (pgBackRest
change log, nightly dump, 4-hourly disk snapshots) for real accidents. Restoring one needs the owner's yes.

## What changed from Vercel, in one table

| | Before (until Dec 2026) | Now |
|---|---|---|
| Who builds and deploys | Vercel, on every push to `main` | Cloud Build triggers in `wassel-ksa-shared`, on every push to `main` |
| Where the app runs | Vercel functions, Mumbai (`bom1`) | Cloud Run, Dammam |
| Database | Hosted Supabase, Mumbai | Supabase's self-run stack on our own server, Dammam |
| Settings | Vercel project environment | Cloud Run service settings + Secret Manager |
| Logs | Vercel dashboard | Google Cloud Logging (Cloud Run → service → Logs) |
| Rollback | Vercel "Promote" | `gcloud run services update-traffic` |
| Preview deployments | Every branch | None; test locally, then `main` goes to the test company |
