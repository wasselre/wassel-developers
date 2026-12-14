# Reviews, testing and shipping

How every change to this app is checked, reviewed and shipped, for everyone who works on it (people and
agents, on any computer). The owner approved this process on 14 Dec 2026. It replaces release trains,
hand-started full runs and three-role reviews of every change. Also read [AGENTS.md](../../AGENTS.md), the
[design standard](../design-standard.md), the [owner's UI rules](../owner-ui-rules.md) and
[session-process.md](../session-process.md).

## 1. The flow for one piece of work

1. **Build** in your own worktree (`node scripts/session.mjs start …`). On your computer, run only the checks
   for what you changed: the typecheck, the unit tests for the files you touched, `node scripts/product/check-design.mjs`,
   and the one screen check for your page in one version (for example `node scripts/product/rendered/<page>.mjs`).
   Never run the whole suite or every screen on your computer; GitHub runs them in parallel.
2. **Self-check** against the [design standard](../design-standard.md) and the
   [owner's UI rules](../owner-ui-rules.md) before asking for review, so reviewers do not find what a
   script or the list already catches.
3. **Push your branch.** GitHub's branch check runs only the screens your diff reaches
   (`scripts/product/screen-map.mjs`) plus the quick checks, in about 3 to 5 minutes: static checks, the
   build and the unit tests (in four parts, only those your diff reaches) run side by side, and each part of
   the screen checks builds its pages once. A passed result for the same commit or the same files is reused.
4. **Review** (section 3), started when the branch check passes.
5. **Ship** with `node scripts/ship.mjs`. It rebases on `main`, runs what the new `main` changes need, pushes,
   and waits until TEST serves your commit. Each piece ships by itself; there is no release train and no
   queue. A change with migrations goes one at a time under the release lock (`scripts/fleet/release-test.mjs`,
   see [session-process.md](../session-process.md)).
6. **Quick check on TEST** (section 3, point 4).

## 2. Testing rules

- **Only the screens a change reaches.** A change runs only the screen checks its diff reaches. Every screen
  runs once a night (21:17 UTC); a nightly failure goes to the owner of that screen and blocks nobody.
- **Never test the same code twice.** No hand-started full or all-screens runs, no reruns "to see", no
  measuring runs. A failed screen check or unit test file runs once more automatically (`--retry`); if it
  then passes, the run warns "Unreliable check", keeps it in an `unreliable-*` artifact, and the Sunday
  "Weekly usage" summary (`.github/workflows/weekly-usage.yml`) counts it. A check that is unreliable twice
  in a week gets fixed.
- **Never weaken a check to pass.** No removed assertions, raised allowances or longer limits without the
  owner's recorded decision. A design baseline only records verified decreases.
- **Trust GitHub's result.** Screen checks load the app's own fonts, so GitHub's Linux result is the
  reference; a difference on Windows or a Mac is not a failure of the change.
- **The repository is public.** Never commit keys, passwords, `.env` files, tokens or any company's data.
  GitHub minutes are free for a public repository, but the plan runs at most 20 machines at once for
  everyone, so a run should use what it needs and no more.
- **If GitHub refuses to start a run** (`startup_failure`, no jobs, billing or its spending limit),
  `ship.mjs` runs the checks on your computer instead. A commit that changes `.github/workflows` and does
  not start is a failure of that commit, not a refusal.

## 3. Reviews

Reviews are independent: a fresh reviewer who did not write the change. The roles are `ui-reviewer`
(screens and usability), `business-workflow-reviewer` (the person's whole job, correct business result,
needless steps) and `release-verifier` (real outcomes, saved data after reopening, permissions, failures).

1. **Depth by risk.** Whoever coordinates the work sets the level from what the diff touches:
   - **All three roles:** money, payments, balances or ledgers; permissions, roles or access; database
     migrations or row security; business rules, workflows, or anything that sends or changes customer data.
   - **`ui-reviewer` alone:** screens, layout, design or wording only.
   - **No reviewer:** checks, tests, docs, CI and tooling, and text-only fixes. The automatic checks are the gate.
   When unsure, choose the higher level.
2. **One round, all roles at once,** when the branch check passes. Reviewers read the diff and the branch
   check's saved results and screenshots: the run summary's "Screen check evidence" table and the run's
   `evidence-*` artifacts, a folder per check with a picture of each screen it reported passed and its
   output. They never run test suites, screen checks, `verify` or development servers themselves; at most
   one targeted command when a specific finding cannot be judged otherwise.
3. **Only blockers and majors block.** Minor and polish findings go on the workspace's polish list and are
   fixed together once a day in one change, with no recheck. A fixed blocker or major gets one recheck, by the
   role that raised it, on that fix's diff only.
4. **One quick check per TEST release:** one `release-verifier` pass confirms the live revision holds the
   change, each changed job works for its role, and a role without the permission is refused. A failure goes
   back to the builder and rides its next ship.
5. **Reviewers use TEST only,** signed in as reviewer accounts, never a person's own login or a customer
   company. Every finding cites the design-standard rule or owner UI rule it breaks and the scenario.
6. **Each review ends with one line:**
   `REVIEW_RESULT {"role":"…","verdict":"PASSED"|"CHANGES_REQUIRED"|"BLOCKED","commit":"<SHA>"}`.

## 4. What every change still needs

The product rules in [AGENTS.md](../../AGENTS.md) are unchanged: every feature has its own permission set
per role, no company-specific code, one company one database, new migration files only, and no capability
switched on without a reviewed change. Pushing to `main` updates TEST only; customers follow `release`, which
only `scripts/fleet/rollout.mjs` moves.
