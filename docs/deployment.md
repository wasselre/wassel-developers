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
| `test-app-main` | any file except documentation, tests, `control/**`, `.github/**`, the HQ and relay build files and `scripts/product/**`, `scripts/jobs/**`, `scripts/hq-dev/**` | `cloudbuild/app.yaml` | `test-app` (test.app) |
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
- GitHub Actions (workflow "Independent foundation", `.github/workflows/ci.yml`: jobs `checks`, `choose`, `preview` and `screens N/M`): switched off on 6 Dec 2026 (the account's Actions billing), on again since 7 Dec. Since 7 Dec it also runs every check of a ship or locked release ("Checks on GitHub" below).
  - `checks` runs on every push to a `check/` branch and on every pull request, and on a push to main unless that work is already done ("Work already done" below).
  - `screens N/M` run only the screen checks for the screens the change edits ("Which screen checks run" below), in parts on separate machines. `choose` prints which file chose which check. No part runs when none is chosen.
  - Each job has its own time limit (`checks` 45 minutes, `choose` 15, `preview` 30, each part 90, `nightly-report` 5), so a hung job stops there instead of at GitHub's six hours.
  - `preview` and `screens N/M` run in `mcr.microsoft.com/playwright:v<playwright-core>-noble`, the browser image Cloud Build ran the screen checks in (`PLAYWRIGHT_IMAGE` in `ci.yml`; the version follows `package-lock.json`, and a test fails when they differ). GitHub's bare machine has other fonts: on 7 Dec it cut off English text and drew a filter under 44 px where this image and the Mac drew them whole (run 47767844187). The image runs with `docker run` after the runner's unused toolchains are deleted: the browser keeps its shared memory in files under `/tmp`, and as a job container (which starts before any step) it filled the disk and every page failed with `net::ERR_INSUFFICIENT_RESOURCES` (run 47769573633).
  - The browser keeps its shared memory in files under `/tmp`: about 2 MB of disk for each response it holds, up to about 30 GB for one check (chats, client page, property, owner money). GitHub's machine has one 72 GB disk. So `scripts/ci/free-disk.sh` removes every preinstalled tool these two jobs do not use, and after each check `scripts/ci/screens.mjs` stops whatever that check left running, which could hold 10–20 GB into the next check. Each check's line gives its free disk before, lowest and after. A check that takes 4 GB or more also says where it went, and the job ends with the runner's lowest reading (`scripts/ci/disk-use.mjs`). On 7 Dec, before this fix, the disk ran out in 2 of 62 checks (run 47822624498).
  - All 62 run once a day at 12:17 am Riyadh (21:17 UTC, on main; minute 17 because GitHub delays or drops scheduled runs at the top of the hour), when started by hand (Actions → Independent foundation → Run workflow), after a forced push, and when the diff cannot be read. The nightly run is an extra check: nothing waits for it, and a failure there is reported (one GitHub issue, below), it never holds main or a release. It skips `checks`, and skips everything when main has not changed since the last nightly run that passed every screen check (at most a week apart).
- GitHub Actions (workflow "Nightly database tests", `.github/workflows/database-nightly.yml`): the database tests that no unit test and no other workflow starts (`scripts/ci/database-tests.mjs` finds them), every night at 1:41 am Riyadh, also when main has not changed, and when started by hand. One machine, at most 30 minutes, no secret. A failure opens the issue "Nightly database tests failed" and holds no release; the next passing night closes it.

**HQ redeploys on shared files.** `hq-main` also starts when `package.json`, `package-lock.json` or the shared
`server/` files change. So a dependency update for the app restarts and rebuilds hq.wassel.re too, even with no HQ
code change. Ask before changing `package*.json`, `server/**` or `control/app/**`, and check https://hq.wassel.re after
such a push.

Other branches and pull requests do not deploy. GitHub Actions checks them (above) but deploys nothing; the checks a
ship relies on run on GitHub (next section), or on the computer with `--local`.

### Checks on GitHub (owner decision, 7 Dec 2026): the default

**The owner's decision, 7 Dec 2026: GitHub does all the checks; Google Cloud only applies the test company's
migrations (trigger `test-chain-apply`) and deploys (`test-app-main`, `hq-main`, `connect-relay-main`). Every change
still goes live as soon as it is checked: "It should always be live. Whenever any work is done, it should always go to
the main. We shouldn't have to wait until 12 am. 12 am is just an additional full check."**

`node scripts/ship.mjs` and `node scripts/fleet/release-test.mjs` wait for GitHub's checks on the exact commit before
they push main or apply. `--local` runs the checks on the computer instead (ship: `verify.mjs`; a locked release:
`verify.mjs --full`); both tools do that by themselves, after a loud notice, when GitHub refuses to run the jobs
(billing or the account's spending limit). The two switches are in `scripts/ci/switches.mjs`: `CLOUD_CHECKS_BY_DEFAULT`
(GitHub unless given `--local`) is on since the owner's "GitHub does all the checks" (7 Dec 2026); `SHARED_LOCK` (every
`session.mjs lock` is also the shared lock on GitHub, and ship refuses while it is held) is on since 6 Dec 2026
(below). `--cloud` still names GitHub explicitly.

| What | Branch it pushes | What runs | Then |
| --- | --- | --- | --- |
| `node scripts/ship.mjs` | `check/<agent>-<sha12>-<random>` | ci.yml on that exact commit | pushes that commit to main |
| `node scripts/fleet/release-test.mjs` | the same | the same | takes the shared lock, Google Cloud applies, pushes to main |
| A push to main | — | ci.yml on main: nothing more when that commit already passed on its `check/` branch, or when it changes only documentation onto a commit that passed; otherwise the same checks | Google Cloud deploys it at once; nothing waits for GitHub |
| Nightly, 12:17 am Riyadh | — | ci.yml on main, every screen check, unless main is unchanged since the last full pass (at most a week) | an extra check; never holds main; one issue when it fails |

- **What a `check/` branch runs:** every check of `node scripts/verify.mjs --full` but the screen checks (job
  `checks`: the guards, the neutral check, the typecheck and build, every test, the database tests, the worker's
  typecheck and the dependency audits), and of the screen checks only those for the screens the commit's diff against
  main edits (jobs `preview` and `screens N/M`). All on the repo's made-up project, never a real company's values.
  Plain pushes to `claude/` and `codex/` branches run nothing.
- **Which screen checks run (owner decision, 7 Dec 2026).** In the owner's words: "It should only review screens where
  the code was edited. If there is a button which is used across different screens, it doesn't mean it needs to review
  all of the screens. Just one time is enough. Even if there is a database change ... It should follow the same rule:
  only the screen it touches." And: "12 am is just an additional full check." This decides only which checks run; no
  check's own assertions change. It holds for `verify.mjs` and every GitHub run (`scripts/product/screen-map.mjs`,
  `chooseScreenChecks`; `scripts/ci/github-screens.mjs`). Each changed file is checked once:
  - a file one check loads runs that check; a file several checks load runs once, on one of them (one this change
    already runs, else the most specific);
  - shared code runs once. A shared file that screen checks load (a standard control, a picker, the task page, a
    layout helper, `vite.config.ts`) runs on one of the checks that load it, so the check that runs really draws it.
    Its area's check stands in only when that check loads it or no check does: the build and package settings on
    `shell.mjs` (the real header, sidebar and every workspace's sections), the screen runners, the map and GitHub's
    workflow (`.github/workflows/ci.yml`) on `standard-controls.mjs` (the shared menu and the list's filter row). A test
    keeps every area file that checks load on one of its loaders. The design-standard preview check
    (`check-design-rendered.mjs`) still runs when the standard controls or the design tokens (`src/index.css`,
    `tailwind.config`, `postcss.config`) change;
  - **the owner's one exception, 8 Dec 2026** ("ok" to: changes to the layout frame files plus TaskPage, the page header
    and the board run the 15 representative workspace checks plus home and shell; buttons, chips and tokens keep the
    check-once rule; no mapping gets narrower). A change to the layout frame (`LAYOUT_FRAME` in
    `scripts/product/screen-map.mjs`: `src/components/layout/`, which draws the header, the side menu, the section bar
    and the board, the content area each workspace's pages get; the page header `PageTop` with `PageTopRow.css` and
    `Frame.css`; `TaskPage`) keeps the one check its own rule picks and also runs every workspace's representative
    (`WORKSPACES`), `home.mjs` and `shell.mjs`: 17 checks, in 5 parts of about 15 minutes. Every page sits in that frame,
    and once-only missed it: the frame change of 7 Dec (`WorkspaceFrame`, `shell.css`) ran only `shell.mjs` and broke
    `chats.mjs`. What it costs is in the table below;
  - a migration runs, once each, the checks whose code names a public table, view or function it creates, alters,
    drops or writes rows to; a migration none of whose names a check's code names runs its workspace's check (from its
    file name, then the names it touches; `WORKSPACES`), or `home.mjs`. The screen checks run on built-in sample data,
    never a database, so this shows the screens still draw; the migration itself is checked by the database tests,
    the chain check and the test company's apply;
  - a page or module in `src/` no check loads runs its workspace's check, or `home.mjs`; server code no check loads,
    tests, `docs/`, top-level Markdown, `cloudbuild/`, `.github/` (but `ci.yml`), `worker/`, `runner/`, `control/` and
    `infra/` run none.
  The same choice runs on a computer: `verify.mjs` and `verify.mjs --full` (a locked release with `--local`) run only
  the chosen screen checks. All 62 run with `verify.mjs --all-screens`, when there is no diff to read, when the map
  cannot be built, and once a day on GitHub. Every run prints which file chose which check, and why. Over the 20 pushes to main before
  7 Dec 09:00 Riyadh it chooses 22 check runs in all (3 pushes none, 13 one, 3 two, 1 three), where the earlier rule
  chose 196 (all 62 for 2 of them, 5 to 7 for most) and GitHub ran 1,240.
- **Parts:** the chosen screen checks run one after another in parts of about 8 minutes on separate machines, at most
  12 machines a run; work that needs more goes into 12 longer parts (owner, 14 Dec 2026; 15-minute parts until then;
  `SHARD_SECONDS`, `MAX_PARTS`). The nightly run and a run started by hand use parts of about 45 minutes, so all the
  checks take 6 machines, fewer minutes and more machines left free for a release (`NIGHTLY_SHARD_SECONDS`; a run
  started by hand can ask for release-sized parts with its `parts` input) (`scripts/ci/screens.mjs githubShards`, by the
  measured times in `SLOW`; legal.mjs as four parts, each width and language (`LEGAL_WIDTHS`, `LEGAL_LANGS`; the cases that set their own
  language run in the Arabic part), about 6 minutes each; marketing-controls.mjs as its four layouts, about 1.5
  to 2 minutes each; property.mjs as twelve
  parts, each width, language and group of pages (`PROPERTY_GROUPS`: work, money, leasing), about 5 to 8 minutes each).
  When the screen map reaches only some of property.mjs's page groups, only those groups' parts run
  (`scripts/product/screen-groups.mjs`; anything its preview shares, and any other reason to run it, runs all twelve). Each part runs its checks one after another
  through the same runner as `check-design-screens.mjs`; each check keeps its 45-minute limit. Every chosen check runs;
  one that fails runs once more, unchanged, and one that then passes is logged as unreliable (`--retry`, owner 14 Dec
  2026; `unreliable-*` artifacts and the weekly usage summary); nothing is skipped or loosened. Each part first builds
  its checks' pages once (`scripts/ci/preview-builds.mjs`), which their dev servers serve only for that exact commit,
  configuration and values (`scripts/ci/prebuilt-previews.mjs`), else Vite as before. On branch and main runs a part
  saves a picture of each screen a check reports passed, its output and a summary for reviewers (`--evidence`,
  `scripts/ci/screen-evidence.mjs`; the run summary and its `evidence-*` artifacts).
- **One exact commit:** ship and release-test push the rebased commit to a `check/` branch of their own
  (`scripts/ci/githubChecks.mjs`; no Cloud Build trigger follows that prefix), wait for the ci.yml run of a push of
  exactly that commit, and push exactly that commit to main only after it passed. A pull request's run (it tests
  GitHub's merge commit), the nightly run (it skips `checks`) and a run on another commit never count. Meanwhile they
  run the light local checks (verify.mjs without `design rendered` and `design screens`). A result on a commit is
  reused; for one that depended on the date or on timing, fix the cause, or pass `--recheck` to run it again. A run
  found already cancelled (a stopped command's) is no result, and the checks run again; a run that stops while the tool
  waits for it (a part past its time limit, or cancelled on GitHub) is a failure: the tool shows each stopped part's log
  and says nothing passed. The branch is deleted once the result is in.
- **Main gained only documentation (7 Dec 2026):** when main moves during the checks, the rebased commit is a new
  commit and is normally checked again. It reuses the passing result instead when every commit main gained since the
  checked commit's base changes only `docs/**/*.md` or top-level `*.md` files (plain files; no merge commit, link or
  move to another path) and its tree differs from the checked commit's only in such files. Two documents a test reads
  never count (`docs/cloud-run.md`, `docs/onboarding.md`, in `READ_BY_CHECKS`, `scripts/ci/docsOnly.mjs`). No GitHub
  check reads the others but the two guards that also run locally (the isolation audit, the Control deploy-line scan),
  which run on the rebased commit before it is pushed. The board note names the commit whose result was reused. A test
  fails when a test or script starts reading a document by name without being listed.
- **Queued:** GitHub may hold a run queued while the account's jobs are busy. The wait counts its time limit (2 hours of
  running) only from when the run is in progress; a queue is waited for, reported past 30 minutes and every 30 after,
  up to 3 hours. Every minute the tool says which: "queued N min, waiting for a free GitHub machine; waits up to 180
  min", or "running N min of at most 120; K of M jobs done, J queued for a free GitHub machine". A time limit stops only the wait: the run goes on, its branch is kept (its jobs still fetch it; delete
  it afterwards, as the message says), and its result lands on the commit, where running the same command again uses
  it. Local checks failing, Ctrl-C, or no run appearing in time cancel the branch's own run (never another's) and
  delete the branch. A process killed outright leaves its run going: cancel it in GitHub's Actions tab.
- **Reading a failure:** the tool prints each failed job and step and the end of its log (a screen check's own failure
  report; vitest's report for the tests) from GitHub's API, with the owner's GitHub sign-in; no Google Cloud tool is
  needed. `gh run view <id> --log-failed` shows the same.
- **When GitHub refuses to run:** on 6 Dec the account's Actions billing stopped every job ("The job was not started
  because recent account payments have failed or your spending limit needs to be increased"). ship and release-test
  then print a loud notice (GitHub refused; nothing is wrong with the commit; tell the coordinating session) and run
  every check on the computer instead, as `--local` does, before they push or apply. `--local` does the same from the
  start.
- **Work already done (coordinator, 7 Dec 2026, against a $100 a month budget):** job `choose` first asks
  `scripts/ci/skip-run.mjs`, and when the work is done `checks`, `preview` and `screens` are skipped and the run passes
  on the result it names. A push to main whose exact commit already passed on its `check/` branch (every ship and
  release); a push to main that changes only documentation no check reads (as above) onto a commit that itself passed
  on GitHub, where `choose` still runs the isolation audit, which reads every file; and a nightly run on a main
  unchanged since the last nightly run that passed every screen check, or changed since only in such documentation,
  unless that pass is a week old (screens whose result depends on the date). Never a `check/` branch, a pull request or
  a run started by hand. It reads this repository's earlier runs with the workflow's own token, given `actions: read`
  (read-only, on this repository's Actions) on `choose` only. Anything it cannot read runs everything.
- **The nightly run's result:** job `nightly-report` (`scripts/ci/nightly-report.mjs`) opens one issue, "Nightly screen
  checks failed", when a nightly job fails or stops, or comments on the one already open, naming the run and the jobs;
  GitHub notifies the repository's watchers. The next passing nightly run closes it. It writes issues with the
  workflow's own token, given `issues: write` on that job only. That a nightly run did not happen no run can say:
  ship and release-test print a note when the last nightly run is older than 26 hours, or when it failed
  (`nightlyWarning`, `scripts/ci/githubChecks.mjs`). The note holds nothing. Until ci.yml's first scheduled run on main,
  it says GitHub has no nightly run on record.
- **Linux is not the Mac:** some screen checks pass on a Mac and fail on Linux (the Playwright image above), where
  system symbols such as ⇅ fall back to other fonts with other widths (a 41 px tap target where the Mac draws 44) and
  keyboard keys such as End behave as they do on Windows and Android. These are real failures for those users; fix the
  screen, never the check.
- **Google Cloud's check triggers are no longer used (7 Dec 2026).** `wassel-developers-checks`, `-screens`,
  `-ship-checks` and `-ship-screens` (on `fullcheck/` and `ship/` branches) and their nightly Cloud Scheduler jobs
  (`nightly-wassel-developers-checks`, `-screens`, paused since 7 Dec) stay in place until infrastructure removes them
  in wassel-re/wassel-infra (`ksa-base/release-builds.tf`); `cloudbuild/checks.yaml` and `screens.yaml` stay for them
  until then. No tool on main pushes those branches. A worktree not rebased since 7 Dec still has the old ship.mjs and
  release-test.mjs, whose `--cloud` pushes `ship/` or `fullcheck/` branches and starts those Google triggers (billed in
  Cloud Build): rebase onto main before shipping.

**Run ship and release-test in the background and wait for them; never interrupt them.** On GitHub they take
about 15 to 30 minutes, and an agent's foreground command is cut off at 10. A stopped run cancels its GitHub run,
deletes its temporary branch, gives back a lock it took before anything was applied, and is resumed by running the
same command again from the same worktree.

#### Measured and expected on GitHub (7 Dec 2026)

- A ship's check, through `ship.mjs`'s own wait (this change's runs 47769545496 and 47774061005): 13.6 and 12.8
  minutes from the push to the result; `checks` 12 to 13 minutes, `choose` half a minute, one screen part beside them
  1.5 to 3 minutes. `checks` sets the pace (its unit tests took 9 to 16 minutes on different machines); a ship that edits
  a property screen waits for that part, about 25 minutes.
- Every screen check (run 47774064862, in the browser image): all 62 passed; 31 minutes from start to end, the longest
  part a property part. Each check took about its `SLOW` seconds (median 1.06 of them), plus about 2 minutes a part
  (58 s to clear the disk, 24 s to pull the image, 19 s to install). With parts of about 15 minutes every check is 15
  parts.
- With parts of about 45 minutes (the nightly run, `NIGHTLY_SHARD_SECONDS`) every check is 6 parts.
- Every screen check in 15 parts (run 47782686303, `parts=ship`, on d94a42c7, 7 Dec): all 62 passed; each part 12.9 to
  25.8 minutes (the four property parts 23 to 26), about 298 machine minutes in all, 58 minutes from start to end while
  the account's 20 machines were busy with other runs. The run itself failed: its `checks` job hit the old 5-second
  test limit (Timing, below).
- A ship's check through the tool's own wait (run 47783063758, this change's last commit): `choose` 0.6 minutes,
  `checks` 14.6, its one screen part 2.3; 23 minutes queued first, behind the two full runs above.
- **Timing:** `checks` took 12.8 to 20.5 minutes on 7 Dec. On the slower machines (unit tests about 980 s) two tests
  that start a PGlite database inside the test went past vitest's default 5-second limit and failed the run
  (`activationFoundation.database.test.ts`, `sales-s7-recheck1-database.test.mjs`; runs 47782664201, 47782686303);
  the same commit passed on another machine. Since then a test file that starts a database (its name says database,
  or it uses PGlite: 95 files) gets 30 seconds a test and a hook (`scripts/vitest-database-time-limit.mjs`, run
  before every test file). That is a limit on starting the database, not on what the tests check. A database test
  that still times out is worth a look. Starting the database once per file, before its tests, is a later speed-up.

#### What it costs on GitHub, against $100 a month (7 Dec 2026)

GitHub bills each job's minutes, rounded up to a whole minute, at $0.006 a minute on its two-core Linux machines; the
account's plan includes 2,000 (Free) or 3,000 (Pro) minutes a month, worth $12 or $18. The billing page needs the
account owner's sign-in; these are estimates from the measured runs above, at the week to 6 Dec's pace (85 pushes to
main, 12 of them locked releases).

| What | Minutes each | How often | A month |
| --- | --- | --- | --- |
| A ship's or release's `check/` run: `checks` about 13–21, `choose` 1, the chosen parts 0 to 26 (about 4 on average) | about 20 | about 370, plus about 20% checked again (a fix, a rebase onto code) | about 8,900 min, $53 |
| main's own push run once its commit passed on its `check/` branch (only `choose`) | 1 | about 370 | about 370 min, $2 |
| The nightly run, every screen check in 6 parts (about 270 minutes of checks, 2 a part to set up, `choose`, `nightly-report`) | about 285 | each night main changed in code, at least weekly: main changes nearly every day (about 30) | about 8,600 min, $51 |
| Pull requests (each push runs `checks` and its screens) | about 20 | as many as are opened | not counted |
| The layout frame exception (8 Dec): a ship that touches the frame runs 17 checks, about 63 minutes of checks in 5 parts (`legal.mjs`'s two parts are 27 of them), about 73 machine minutes where `shell.mjs` alone took about 8 | about 65 more | frame files changed in 22 commits from 20 Nov to 8 Dec, 18 of them in the 6–8 Dec redesign; ships carry several commits, so fewer ships | 8 frame ships a month (November's pace): about 520 min, $3; 35 (the 20 Nov–8 Dec average): about 2,300 min, $14; 180 (every redesign-day commit shipped alone): about 11,700 min, $70 |

About 17,900 minutes, $107 a month before the included minutes, about $90 to $95 after; ships and the nightly run set
almost all of it, about half each. The layout frame exception (8 Dec) comes on top: about $105 to $110 after the included
minutes at the 20 Nov–8 Dec average, and well past $100 while a redesign touches the frame many times a day. That is
what the exception the owner agreed to costs (the figure has not yet been put to him); `legal.mjs` is close to half of a frame ship's minutes, and running only one
of its two parts for frame changes would need his decision. The minutes are estimates from the checks' measured times
(`SLOW` in `scripts/ci/screens.mjs`), not a measured month. Running all 62 on every push cost about 43,000 minutes ($258) in November. A
spending limit is a step for the account owner on GitHub's billing page (this change sets none). With one of $100 on
the account's Actions, GitHub stops at the budget: ship and release-test then fall back to the computer by themselves
(above), and the nightly run stops, which they note after 26 hours.

Before 7 Dec the checks ran in Cloud Build (`E2_HIGHCPU_32`, about $0.10 a build minute: about $2.8 for a full run,
$930 a month projected with the screen map); they moved to GitHub for that.

### Shipping code (no migrations)

`node scripts/ship.mjs` rebases, runs the checks, pushes that commit to main and waits for production to serve it. The
checks run on GitHub on that exact commit, with the light local checks meanwhile (above); `--local` runs them on the
computer (verify.mjs) instead, and ship does that by itself when GitHub refuses to run. When main moves during the
checks, the rebased commit is checked again. It then waits for each deployment the push rebuilds, read from the
trigger file lists above (`scripts/ci/deployTargets.mjs`): the test company's address (`https://test.app.wassel.re`,
or `APP_ORIGIN` when set), HQ (`https://hq.wassel.re`, or `HQ_ORIGIN`), both, or none when no trigger starts. Since
22 Dec 2026; before, it always waited for the test company, so an HQ-only ship waited 15 minutes for a build that never
started and then reported a failure. Keep `deployTargets.mjs` in step when a trigger's file list changes.

To ship:

```sh
node scripts/ship.mjs
```

The board note says which checks ran; say it in the pull request too.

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
node scripts/fleet/release-test.mjs --note "<what>" [--local]
```

One command does the whole locked release (`docs/session-process.md`): rebase, the full checks (on GitHub on the exact
commit with the light local checks meanwhile, or with `--local` `verify.mjs --full` on the computer, which runs the
same screen checks the diff reaches), the shared lock, the apply, the push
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

First read "Versions that can't go back" in docs/fleet/releases.md: after those, fix forward instead.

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
