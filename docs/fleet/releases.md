# Safe releases

> **Not working on Google Cloud yet (6 Dec 2026).** This page describes the hosted Supabase, Vercel and Fly path, with GitHub Actions buttons. All of those are gone. TEST releases follow `docs/deployment.md`. The customer path described here has to be rebuilt for Google before the first customer company (see "Before the first customer" in `docs/deployment.md`).

How a change reaches every company, what stops it, and how each company's database, roles and backup are checked. Wave 1 of the build plan (2026-11-02). The scripts are in `scripts/fleet`; the acceptance tests are F02, F03, X01 and X02 of the Nuzul audit.

## A release, step by step

| Step | Command | What happens |
| --- | --- | --- |
| Look first | `node scripts/fleet/rollout.mjs --dry-run` | Every company is checked, read-only. Nothing changes and nothing is recorded. |
| Start | `node scripts/fleet/rollout.mjs` | Requires the latest record to be `released` or `closed`. Every company is checked first, read-only; then every test company is migrated and read back, and the release **pauses**. |
| Check | (a person) | Open the test company and check the change. |
| Continue | `node scripts/fleet/rollout.mjs --continue` | Runs at the record's saved SHA. Each other company gets the official lines' timer secret (below), then is checked, migrated and compared with the test company; the first problem stops the release. |
| Decide | `node scripts/fleet/rollout.mjs --decide "<what and why>" --decide-kind retry\|forward-fix\|rollback\|abandon` | Records a typed decision. Retry unlocks continue only after the latest stop; the other kinds close the release. |
| Status | `node scripts/fleet/rollout.mjs --status [--json]` | The latest release and each company's result, or JSON only for workflow checkout. |

One company on its own: `node scripts/fleet/apply-chain.mjs --ref <ref> --check` shows what is pending and every reason it would stop, read-only. Without `--check` it applies.

The Management API commands above need `SUPABASE_ACCESS_TOKEN`. The rollout also needs a clean `main` that is pushed, as before. For the test-only connector path without a token, see "Applying through a SQL runner (no token)" below.

## The official lines' timer secret, a standard step

The official WhatsApp lines' timer (`app-whatsapp-cloud-tick`) runs at a company only when its vault holds
`whatsapp_cloud_tick_secret` and its deployment holds the same value as `APP_WA_CLOUD_TICK_SECRET`. It drives flows,
broadcasts and the template and line-health reads that raise Meta alerts at every company (migration
`20261223200000`, `docs/whatsapp/workspace.md` "Meta alerts"). So both are a standard step, with no person
(`scripts/fleet/lib/cloudTick.mjs`):

- **A new company:** `new-company.mjs`'s hosting step creates the vault secret once and gives the deployment the same value.
- **Every other company, at each rollout:** `--continue` sets it just before migrating that company: it keeps the
  vault's value when there is one (never rotated), creates one when there is none, and writes it to the company's
  Vercel project, which reads it from the deployment that moving `release` starts. A failure stops the release at
  that company, like a failed migration; `--continue` after a retry decision sets it again. The record shows only
  whether the vault's value was kept or created, never the value.
- **The test company** follows `main`, not a rollout: its vault and deployment have held the secret since 3 Dec
  (the timer is answered 200).

Customer companies therefore get the timer, and the alerts with it, when the owner rolls a release out to them. Each
post still needs work due and the company's official-lines module on; the route still opens only with its own switches.

## What stops a release

| Reason | Where it is checked |
| --- | --- |
| A migration file changed after a company applied it (its recorded hash differs from today's file) | Before anything is applied, on every company |
| A company's record names a file the code does not have, or a row that is not a file and a hash | Before anything is applied |
| A database with tables but no record of its migrations, or a record but no tables | Before anything is applied |
| A new shared version, a file not named `<14-digit version>_<name>.sql`, an edit to the known pair, a file that opens or ends transactions of its own, a new file (company or Control chain) that creates a public table without `ENABLE ROW LEVEL SECURITY` for it in the same file | `node scripts/fleet/check-chain.mjs` (part of `scripts/verify.mjs`) and before anything is applied |
| A company whose database differs from the test company's after the same release: any table and its columns, view, function, policy, trigger, index, constraint, type, grant, bucket or scheduled job definition | After migrating each company (schema fingerprint, `scripts/fleet/lib/fingerprint.mjs`) |
| The test company changed while it was paused | When the release continues |
| A failed role check (below) | After migrating each company |
| The test company does not serve the commit yet | When the release starts (wait for its build) |

A scheduled job that only one company has is listed, not stopped: it is a capability that company switched on.

A difference between a company's record and today's file can be reviewed and accepted, for that company and that exact pair of hashes only, in `scripts/fleet/accepted-drift.json`, with what was checked. A further edit to the file stops the release again.

## An interrupted release resumes without repeating anything

Each migration file runs in one transaction together with its own row in `fleet.applied`, behind a lock and a guard that the file is not recorded yet. So a file is either applied and recorded, or neither. If a connection drops, an answer is lost or the laptop closes, run the same command again: a file whose answer was lost is found recorded, and the run resumes at the next file. A file that fails half way leaves nothing of itself. A paused or partly continued release continues with `--continue`; companies already done are not touched again.

## The release record

Every release is written to `.fleet/releases/<time>-<commit>.json` on the computer that runs it (an ignored folder; no secrets), as it goes:

- the commit, the number of migration files and one digest of them all, and every on/off switch in `config/*.json`;
- for each company: what its record said before, the files applied, and the read-back (its version from `/api/version`, its record after, the role checks, its health report with every database switch, and its schema digest);
- where a release stopped and why, what differed, and every decision recorded with `--decide`.

Each company also keeps its own row in `fleet.releases` (commit, files applied, result, schema digest), and `fleet.applied` says which release applied each file. The company health page reads both.

## The shared version

`20261101120000_detailed_property_fields.sql` and `20261101120000_whatsapp_lines_from_settings.sql` share one version. Both are applied on the test company and on Mena (2026-11-01). Neither may ever be renamed or edited: their hashes are pinned in `scripts/fleet/lib/chain.mjs` as well as in each company's record. They apply in name order like every other file. Any other shared version fails `check-chain.mjs`, and with it `scripts/verify.mjs` and every release.

## The test company's older files (found 2026-11-02)

The new hash check found 36 files on the test company recorded in an earlier form than today's: it applied them from commit `039c41c` on 2026-11-01, and commits `138d18a` and `a613685` edited them later that day. Mena was built afterwards and matches the code exactly (199 of 199).

- 19 of the 36 differ only in comments.
- 17 had SQL edits that removed the source company's facts. Comparing the two databases object by object (about 6,600 objects) found only three differences left: two Meta advertising functions still link to the source company's ad account and name, and the client-summary job posts to another deployment's address. It runs only when a summary is queued, and no request had gone out.
- A scan of every text column on the test company found no trace of the source company's name in its data.

`20261103200100_drift_repair.sql` restates those three objects exactly as the current files define them. Tried on the test company in a transaction that rolled back, it made all three identical to Mena's; on Mena it changes nothing. The 36 differences are listed, with this evidence, in `scripts/fleet/accepted-drift.json`.

## Role checks (acceptance test X01)

- **On synthetic data:** `node scripts/test-role-scopes-database.mjs` (also run by `npm test` through `scripts/role-scopes-database.test.mjs`) runs the real migrations in PGlite with an owner, a manager, a team lead, three agents in two teams, a person who leaves, a member removed from Sales and an outsider. It checks own, team and all on clients, follow-up tasks and conversations, exports (which are the rows a person's own reads return), the device cache (`record_cache_delta` and `record_cache_digest`) and files, and that the live checks below catch planted leaks. Widening one role on purpose makes it fail.
- **On a live company, read-only:** `node scripts/fleet/check-roles.mjs --ref <ref>`, which the rollout runs after migrating each company and `apply-chain.mjs` runs after every run that applies (exit 4 if they fail: the release stays applied, and a person looks before anything else ships). In read-only transactions it checks that nothing in the exposed schemas (`public`, `graphql_public`) is open to `anon` or `authenticated` without row security, for reading or writing (a table with row security off, by a table or column grant; a view that runs as its owner; a materialized view), that `ensure_rls` is present and enabled, that no bucket is public except the two a company publishes on purpose (`company-public` for its profile, `company-site` for its website), that nobody signed in and a signed-in stranger see nothing, that every person who left sees nothing, and that every own-scope sales member sees only clients linked to them.

Every stack also has the event trigger `ensure_rls`, which turns row security on for a table created in `public` by `CREATE TABLE`, `CREATE TABLE … AS` or `SELECT … INTO` (company chain since the foundation, put back where a restore left it out by `20261205130000_ensure_rls_event_trigger.sql`; Control's chain from its own `20261205130000_ensure_rls_event_trigger.sql`). Both files stop the release if an `ensure_rls` is there but disabled or calling another function. The role checks fail if it is missing, disabled, or calls another function.

It is a safety net, not the rule. It does not run, or does not cover:
- DDL run as `supabase_admin` or another role supautils reserves: supautils skips event triggers for them. The restore script (`restore-company.sh`) runs as `supabase_admin`.
- Tables created while `CREATE EXTENSION` runs.
- `ALTER TABLE … SET SCHEMA public`, which moves a table into `public` without creating it.
- `ALTER TABLE … DISABLE ROW LEVEL SECURITY` afterwards.

So the rules stay:
- Every file that creates a table in `public` turns row security on in the same file. `check-chain` and both chains (`apply-chain`, `control-chain`) refuse a newer file that doesn't, or that turns row security off or moves a table into `public` with `SET SCHEMA`.
- Never run DDL in `public` as `supabase_admin`. After a restore, the role checks (`check-roles.mjs`) show anything left open.

For Control, `check-roles.mjs --ref <Control's ref>` and `control-chain.mjs` after a release run Control's own check: no open table, and `ensure_rls` present and enabled.

## Export and restore (acceptance test X02)

```
node scripts/fleet/backup-restore.mjs --company <slug>
```

It exports every table of the company's own schemas (`public`, `app_private` and the release record in `fleet`) and the list of its stored files, read-only, into `.fleet/backups/<company>-<time>/` on this computer. It then builds a disposable in-memory database from that export alone and compares every table's row count with the export and with the live count read just before and after. Logins (Supabase's `auth` schema) and the vault's secrets are not exported: the logins are counted, and Supabase's own daily backup keeps them. The files' bytes stay in storage; their list is exported and compared per bucket. A few column types the local database lacks (map geometry, vectors, one company list type) come back as text.

The export holds the company's business rows: keep it as you would the database itself, and delete it when the exercise is done. `--restore <folder>` repeats the restore and comparison on an earlier export.

**Proof on the test company (2026-11-03):** 465 tables and 927 rows exported in 22 seconds; all 927 restored, every table equal to its live count; one login counted; the test company has no stored files yet, so the file list (0 of 0) is proven on synthetic data in `scripts/fleet/backup.test.mjs` (621 files in two buckets). The export copy was deleted afterwards.

**Proof on Mena (2026-11-03, run with the owner's approval):** 465 tables and 994 rows exported in 21 seconds; all 994 restored, every table equal to its live count, and no table changed while it was read; one login counted; no stored files (0 of 0). Mena's business records all came back: 67 units, 2 projects and 1 developer. Beyond the counts, a one-off check (not part of the tool) restored every row again and compared values: all 994 rows read back identical to the export, with the map column `project_points.geom` compared as its text. The same check with timestamps deliberately cut to the day flagged 442 rows in 42 tables, so it does catch a lossy restore. The exported rows were deleted afterwards; the manifest and `restore-report.json`, which hold only names, counts and checksums, remain in `.fleet/backups/mena-20261103T081228Z/`. To repeat it on Mena, which reads every row of Mena's own schemas, read-only, and writes a copy on the computer that runs it, from the repository with the Management API token in the environment:

```
node scripts/fleet/backup-restore.mjs --company mena
```

## Company health page

Settings → Company health (`src/pages/Health/HealthPage.tsx`), opened by the Technical permission `health.view` (seeded to the Technical roles that already see connection status or job logs) and read through `public.app_health`, which checks that permission. It shows the version this screen was built from, the version the server serves and the database's last release; the database's record of its migrations against the files this build expects; every on/off switch in the code and in the database; the WhatsApp lines and channels; the scheduled jobs with their last runs; and anything blocked. Preview with synthetic data: `/health-preview.html` on the dev server.

## Scheduler history clean-up

pg_cron keeps a row for every run of every job and never deletes them: the test company held 18,257 runs after two days, about 9,000 a day. `20261103200200_cron_history_trim.sql` schedules `app-cron-history-trim` every hour at minute 41, as `SELECT app_private.cron_history_trim()`. It deletes the finished runs (succeeded or failed) older than 7 days, but keeps each job's newest 10 runs, so the health page still shows a last run for a job that runs rarely; runs under way and runs without a time stay. It runs hourly rather than daily because the health page reports a job as silent when its last run is more than a day old. The function is closed to everyone signed in or not, and it touches only `cron.job_run_details`. Approved by the owner on 2026-11-03 and listed with the database crons in `AGENTS.md`.

**Two days since 2026-12-01.** `20261201100100_cron_history_two_days.sql` keeps the same job and minute but passes the window itself, `select app_private.cron_history_trim(interval '2 days')`, so the retention is written in `cron.job`. A timer every 5 seconds made seven days about 276,000 runs, 215 MB of the test company's 431 MB, and the Dammam move dumps that database (move plan, finding #16). Each job still keeps its newest 10 runs, and the health page's day check is unchanged. `cron.schedule` with the job's own name updates it in place, so it keeps its id and history. wd-control's `control-cron-history-trim` keeps two days the same way (`control/supabase/migrations/20261201100000_control_cron_history_two_days.sql`). Deleted rows free space inside the table for new runs; the table's file shrinks on disk only after a `VACUUM FULL`, which the dump does not need. Checks: `src/lib/health/cronHistory.database.test.ts` and `control/test/control-cron-history-two-days.test.mjs`.

**Proof (2026-11-03, before any release):** `src/lib/health/cronHistory.database.test.ts` checks the rules on a stand-in run table (7 tests, and two deliberately broken versions of the rule each fail 3 of them). Tried on the test company in a transaction that rolled back: the job was scheduled to run as `postgres`, like every other job there; the 7-day window found nothing, as the company is two days old; a one-day window removed 9,270 of the 18,257 runs, exactly the finished ones older than a day, while every job kept its newest 10 and every run from the last day; `plpgsql_check` found nothing. A read-only check afterwards found no job, no function and all 18,257 runs. It runs on a company only once a release applies the migration.

## Maintenance on audit_log

Since `20261205100000_audit_log_in_database.sql`, the database writes `public.audit_log` itself (triggers `zz_app_audit` on `users`, `profiles` and `roles`), and the trigger `audit_log_append_only` refuses every UPDATE, DELETE and TRUNCATE on it. Signed-in people can only read it, as row security allows.

- **Removing a person's data (PDPL):** don't edit rows. Redaction runs **last**, as a named step (for example `node scripts/db.mjs --write --step audit-redact:<ticket>`):
  1. Delete the person: their `public.users` row (the delete writes one last `deleted` row, which keeps their `auth_uid` so step 3 can find what they did). Anonymising the row is not enough: it keeps the id, and any later change would write the data again, so redaction refuses while the row exists.
  2. Remove their login (`auth.users`).
  3. `SELECT app_private.audit_redact('user', '<users.id>');` It sets that person's label and every value in before and after to null, except the opaque ids and flags (`id`, `profile_id`, `is_active`, `auth_uid`); sets their actor email to null on the rows they made (found by those auth ids and their emails, without case); and records one `redacted` row with the counts. It refuses an id that isn't a uuid, an id whose `users` row still exists, and an id the log knows nothing about, and writes nothing when it refuses. Only the table owner can run it; the app and every key can't. Profiles and roles work the same way, with `'profile'` or `'role'`, after their row is deleted.
  4. Check, read-only, that nothing of theirs is left (both counts must be 0):
     ```sql
     SELECT count(*) FILTER (WHERE entity_label IS NOT NULL) AS labels_left,
            count(*) FILTER (WHERE strpos(lower(coalesce(actor_email, '') || ' ' || coalesce(before::text, '') || ' ' || coalesce(after::text, '')), lower('<their email>')) > 0
                             OR strpos(coalesce(before::text, '') || coalesce(after::text, ''), '<their name or phone>') > 0) AS mentions_left
     FROM public.audit_log
     WHERE (entity_type = 'user' AND entity_id = '<users.id>' AND action <> 'redacted')
        OR strpos(lower(coalesce(actor_email, '')), lower('<their email>')) > 0;
     ```
- **The trigger doesn't stop the database's own administrators.** The table owner (`postgres`) or a superuser can switch it off with `ALTER TABLE ... DISABLE TRIGGER`, or skip it with `session_replication_role = replica` (the restore and catch-up scripts do this while inserting). Anything else that changes or removes audit rows is maintenance:
  1. Get the head's yes first, naming the rows and the reason.
  2. Do it in one transaction: `BEGIN; ALTER TABLE public.audit_log DISABLE TRIGGER audit_log_append_only; <the change>; ALTER TABLE public.audit_log ENABLE TRIGGER audit_log_append_only; COMMIT;` ALTER TABLE ... DISABLE TRIGGER takes a SHARE ROW EXCLUSIVE lock on `audit_log`: reads go on, but every write to `audit_log`, and with it every change to `users`, `profiles` and `roles` (their triggers write there), waits until COMMIT. Keep the transaction short. If anything fails, the whole transaction rolls back and the trigger stays on.
  3. Check afterwards that `tgenabled = 'O'` for `audit_log_append_only`, `audit_log_append_only_truncate` and the three `zz_app_audit` triggers.
- **Undoing the change** (only with the head's yes) ships as a new forward migration through apply-chain, never by hand. It drops the five triggers (`zz_app_audit` on `users`, `profiles` and `roles`; `audit_log_append_only` and `audit_log_append_only_truncate` on `audit_log`) and the functions `app_private.audit_write()`, `app_private.audit_log_append_only()` and `app_private.audit_redact(text, text)`. The rows stay, and the grants and policies stay as this migration left them (signed-in people read; no client writes). The browser no longer writes rows, so nothing is recorded until a new migration says how.

## Known limits

- The schema comparison covers the company's own schemas (`public`, `app_private`), storage policies and buckets, and scheduled jobs. Supabase's own schemas and server environment variables are not compared.
- The scheduler keeps every run and indexes only the run id, so the health page reads the newest 20,000 runs (about two days); a job that ran earlier than that shows no last run. Until a release applies the clean-up above, the run history keeps growing by about 9,000 rows a day per company.
- Code switches set in a server's environment do not show on the health page.

## Breaking changes are checked

`node scripts/fleet/check-compat.mjs` checks migration files whose 14-digit version is newer than `since` in `scripts/fleet/accepted-breaking.json`. Files at or below that baseline are already part of the chain and are grandfathered. The check also runs beside `check-chain.mjs` in `scripts/verify.mjs` and CI. It reads only local SQL; it does not contact a company or a provider.

It starts in `"mode": "warn"`: findings are printed with the `migration compat (warning):` prefix and the command exits successfully so in-flight migrations remain visible without blocking other work. The owner switches to `"mode": "enforce"` in `scripts/fleet/accepted-breaking.json` to make findings fail the check. If `mode` is missing, the check enforces.

It reports dropped tables, columns, functions, views, schemas and types; table and column renames; and column type changes. Comments, strings and dollar-quoted function bodies are ignored. A file may create and then drop its own temporary object, and trigger, policy and index drops are not treated as breaking old code. A dropped function immediately recreated under the same name is reported as `replace_function`, whether or not its argument list changed, so the replacement needs an explicit review.

An intentional break needs an entry in the `accepted` array that names the exact migration file and object reported by the check:

```json
{
  "file": "<14-digit version>_<name>.sql",
  "object": "public.old_table",
  "stoppedUsingIn": "<release id or commit>",
  "why": "Where it was verified that old callers no longer use this object."
}
```

`stoppedUsingIn` identifies the release or commit after which deployed code no longer uses the old object. `why` records the evidence for that decision. An entry for a different file or object does not silence the check.

## Registry and records in the control project

The default remains the laptop layout: `fleet/companies.json` supplies companies and `.fleet/releases` holds release records. `FLEET_REGISTRY=control` explicitly selects the control registry; `FLEET_CONTROL_REF` only supplies the project ref to a control SQL runner and never selects control by itself. The same explicit-selection rule applies to `FLEET_SECRETS` and `FLEET_RELEASES`. `--registry file|control` overrides only the registry for a rollout. Releases include `active` and `suspended` companies, but never `offboarding` or `removed` companies.

A failed control registry read falls back to the JSON file with a loud warning only for `--status` or `--dry-run`. Real rollout and applied rollback runs disable the fallback. `FLEET_RELEASES=control` moves latest/save record calls to the control project; `file` is the default. Status is read-only and `--status --json` emits only the latest record as JSON. Dry-run saves nothing. Import the JSON registry and rebuild historical records with `scripts/fleet/import-registry.mjs`; both import modes are dry-run unless `--apply` is present. See [Fleet secrets and the control project](secrets.md).

`testSlugs(registry)` returns every company in the test ring. The shared `testCompanySelection` helper drives both rollout ordering and `planWaves`: start checks, migrates and reads back **every** test company, and continue uses the first selected test company as the schema and Edge Function reference (the company named `test` when present).

## CI on main

On main a running check is never cancelled, so each pushed revision that starts gets a complete result; pull requests still cancel superseded runs. GitHub documents that only one run per group waits at a time, so a newer pending run replaces an older pending one on main and the latest revision is always the one that gets checked.

## Releases from GitHub

The four manual buttons under GitHub Actions are **Fleet release start**, **Fleet release continue**, **Fleet release decision** and **Fleet code rollback**. None runs on a push or a schedule, and all four share the non-cancelling `fleet-release` concurrency group. Every job runs only on `refs/heads/main`.

- **Start** checks out `main` with full history and runs the rollout dry-run by default. Turning off `dry_run` performs the real preflight and test stage, then pauses for a person.
- **Continue** reads the saved SHA with `rollout.mjs --status --json`, checks out that exact commit, installs its dependencies with `npm ci --ignore-scripts`, then runs `--continue`. CI accepts this detached HEAD even when `main` has moved. To release the newer main instead, record a decision, then Start again. Continue can push `release`; the other workflows have read-only repository permission.
- **Decision** checks out `main` and passes the required text and `kind` choice through environment variables, never shell interpolation.
- **Code rollback** checks out `main` and defaults to `dry_run: true`. Only explicitly turning dry-run off applies the selected rollback for one company.

The first step of every job compares **both** `github.actor` and `github.triggering_actor` with `vars.FLEET_ALLOWED_ACTOR`, so a re-run cannot bypass the operator check. Provider tokens are scoped to the one release/rollback step, not the workflow; dependency installation uses `npm ci --ignore-scripts`. Configure the repository secrets `SUPABASE_ACCESS_TOKEN`, `VERCEL_TOKEN`, `FLY_API_TOKEN` and `FLEET_CONTROL_REF`; workflows never print them.

Set `FLEET_CONTROL_ENABLED=true` to use the control registry, Vault secrets and durable control release records. Real start, continue, decisions and applied rollback require it because file records would vanish with the runner. Dry-runs remain available in file mode. Job summaries point to the release-step output and durable record.

## Code in waves

The default `FLEET_CODE_DEPLOY=branch` keeps the original behavior: after every other company migrates and matches, push `release` once and poll every company's `/api/version`. Set `FLEET_CODE_DEPLOY=waves` to deploy company by company instead.

`planWaves` uses each registry company's `ring`:

1. Wave 0 contains every `test` company. Main already deployed their app code; the wave verifies version, redeploys their selected Edge Functions at the checked-out release commit, reads them back, and smoke checks. These fresh read-backs are the function reference for later waves.
2. The next wave contains `early` companies.
3. `rest` companies follow in waves of at most 10, in registry order.

For each company after wave 0, the runner deploys the Edge Functions selected by `config/edge-functions.json`, deploys its combined worker when a lane is on, creates its Vercel production deployment at the exact release SHA, waits for `/api/version`, and checks sign-in and health. Function `version` counters are never compared. On every wave, including wave 0, a function passes only when its deploy command succeeded in this wave and its read-back `updated_at` is later than that step's start. When a later company and the test company deploy the function and both report `ezbr_sha256`, those hashes must match. If either hash is absent, the record says `hash not reported`, which is not a failure. A function the test company does not deploy is verified against this release's successful build and read-back instead of failing for a missing test-company counterpart.

If wave 0 finds a test company serving a deployment newer than the release start, it stops immediately instead of polling for 15 minutes: `main moved since this release started; record a decision to close it, then Start again`.

Each company's wave number, deployment id, previous production deployment id, function metadata, worker image and result are saved before the next company starts. The previous id is read through `GET /v7/deployments` and saved before the create request. A failure stops the release and leaves every later company untouched. Retry skips companies already `ok`; only after the last wave does the runner move `release`.

Vercel stops moving production domains after a rollback. When a company's last recorded company event is a rollback, a successful new wave deployment is therefore promoted immediately, before the version poll, through `POST /v10/projects/{projectId}/promote/{deploymentId}`. The deployment id, time and result are saved in `waves.promotion`, with a `promote` event. Promote is never used as a rollback substitute.

**Required Vercel change first:** this is an **owner step, not done tonight**. No customer project setting has been changed. On each customer project, keep its Git production branch as `release` and set this exact `ignoreCommand` before selecting waves:

```json
"ignoreCommand": "[ \"$VERCEL_GIT_COMMIT_REF\" != \"main\" ] || [ \"$VERCEL_ENV\" != \"production\" ]"
```

An exit status of 0 ignores the build. This command ignores a Git push to `release` because its ref is not `main`, and ignores a customer's ordinary `main` Git push because that produces a preview while `release` is the project's production branch. It builds only the `main` + `production` case: the API-created deployment from `POST /v13/deployments`, whose `gitSource.ref` is `main`, whose `gitSource.sha` is pinned to the release, and whose `target` is `production`. The test company keeps the repository's current `vercel.json` setting so it continues to follow Git `main`.

The adapter has no deploy-hook path. Rollback uses `POST /v1/projects/{projectId}/rollback/{deploymentId}`. Supabase CLI v3.1.0 uses `--remote=<ref>`, held in one constant. `lib/deploy.mjs` is **built to the published spec, not observed live**.

## Versions that can't go back

The app can go back to the version before; the database stays new. After the versions below that stops daily work. Tell a
company before it gets one, and when something is wrong, fix forward with a new version; don't roll back.

- `20261213210000_deal_money.sql` and `20261213211000_deal_moves.sql` (a client's money on a cancelled deal,
  docs/sales/deal-money.md). With the version before, refunds can't be recorded and a deal with money paid can't be cancelled:
  the old screens don't send the decision this database asks for, so it refuses them. Refunds, deductions and moves recorded
  since then stay in the database, unseen. A company whose migration history has these two files already has this version.

## A stopped release: retry, forward fix, roll back or abandon

Every decision requires `--decide-kind retry|forward-fix|rollback|abandon` and records its kind, actor, time and explanation.

- **Retry:** fix the interrupted condition, record `--decide-kind retry`, then run the same `--continue`. The retry decision must be dated strictly after `stopped.at`; an older retry does not unlock a new stop. This resumes both stopped branch releases and stopped waves. Completed companies and waves are skipped.
- **Forward fix:** record `--decide-kind forward-fix`, make a reviewed replacement commit and Start again. Database corrections are additive forward migrations.
- **Rollback:** an applied code rollback writes its own event and `rollback` decision. It closes the release only when that record is stopped or in `waves` and holds this company's wave deployment. An unrelated paused release keeps its stage while still recording the rollback.
- **Abandon:** record `--decide-kind abandon` to close a release that will not continue.

Forward-fix and abandon set stage `closed`; an applicable rollback does too. The control chain accepts it through `20261112000310_control_release_closed.sql`. Starting a new release requires the latest record to be `released` or `closed`.

For a code rollback, run `node scripts/fleet/rollback.mjs --slug <slug> [--to <deploymentId>]` first; dry-run is the default. With `--apply`, missing history comes from Vercel's list endpoint and the selected earlier deployment is rolled back through its dedicated endpoint. Apply requires `FLEET_ALLOW_PROVIDER_WRITES=1`; the GitHub workflow supplies it only after dry-run is disabled.

**The database is never rolled back.** Code selected for rollback must remain compatible with the current schema. Verify `/api/version`, sign-in and company health after an applied rollback.

## Applying through a SQL runner (no token)

The hosted wd-test project is deleted, so `apply-chain.mjs` refuses these modes for its ref (`DELETED_HOSTED` in
`lib/supabase.mjs`): TEST takes the chain with `--check` and `--release` over its direct connection (docs/cloud-run.md).

When there is no Management API token, the TEST company can receive the chain through a connector that offers one `execute_sql` call per SQL text and returns rows as JSON. The emitter only reads the local chain, the file registry, Git HEAD and the connector's saved answers. It does not connect to Supabase or need `SUPABASE_ACCESS_TOKEN`. It refuses every ref that is not in the registry's test ring with exit status 2 and `emit-sql only targets a test company`.

Run these commands from the release worktree, in this order. Replace `<test-ref>` with the test company's ref from `fleet/companies.json`; do not substitute a customer or unknown project.

1. Print the exact read-only checks:

   ```sh
   node scripts/fleet/apply-chain.mjs --ref <test-ref> --emit-checks > checks.json
   ```

   Send `steps[0].sql` through `execute_sql` and save its row array as `state`. When `state[0].ledger` is true, send `steps[1].sql` and save its rows as `applied`; when it is false, do not send the ledger select and use `"applied": []`. Likewise, when `state[0].identity` is true, send `steps[2].sql` and save its rows as `identity`; otherwise use `"identity": []`. The `to_regclass` flags make the checks safe when either table does not exist. After binding in step 2, the answer file has this shape:

   ```json
   {
     "state": [{ "ledger": true, "tables": 465, "identity": true }],
     "applied": [{ "file": "20260101000000_example.sql", "sha256": "<recorded-sha256>", "applied_at": "<timestamp>" }],
     "identity": [{ "ref": "<test-ref>", "bound_at": "<timestamp>" }]
   }
   ```

   Save it as `state.json`. Every emitted check already includes the same `SET LOCAL transaction_read_only = on;` prefix as a live check.

2. If `identity` is empty, bind the database once. **First check the project id in the connector itself: it must be exactly `<test-ref>`.** Do not rely on the plan or on a previous connector session. Then print the bind statement:

   ```sh
   node scripts/fleet/apply-chain.mjs --ref <test-ref> --emit-bind > bind.json
   ```

   `bind.steps` contains exactly one statement. Send `bind.steps[0].sql` through that checked connector. It creates `fleet.identity` if needed and inserts `<test-ref>`. If a different ref is already recorded, it raises `fleet-plan-wrong-project` and the whole statement is rolled back; never use binding to override that refusal. Repeating it for the same ref changes nothing. Afterwards repeat step 1 so the plan reads the identity row. An already bound database does not need this step again.

3. Print the write plan, passing either a file or `-` for standard input:

   ```sh
   node scripts/fleet/apply-chain.mjs --ref <test-ref> --emit-sql --state state.json > plan.json
   ```

   To resume with an existing release id, add `--release <release>`. Otherwise the command generates `connector-<UTC timestamp>-<short sha>` and prints it as `release`; copy that value for step 5. `sha` is the worktree's Git HEAD.

   An unbound database stops with no SQL and the instruction `this database is not bound; run --emit-bind first, after checking the connector's project id is <test-ref>`. An identity row for another ref also stops with no SQL. Any other stop prints its reasons, has an empty `steps` array and exits 1. Send no SQL in every stopped case. Otherwise send each step's `sql` to `execute_sql` in array order, stopping at the `fingerprint` step. This includes the ledger, the release insert and each pending file in name order. For a large file, the plan includes its payload-table create, every part insert, the guarded apply and the cleanup. Do not combine or edit the SQL texts.

   The top-level `ref` is the only planned project. A plan never binds a database: every write step requires an existing `fleet.identity` row for that ref and fails with `fleet-plan-wrong-project` if it is absent or names another project. `expectedLedger` records the ledger the plan was made from: its file `count`, alphabetically `last` file and SHA-256 `digest` of the name-ordered `file sha256` lines. Every write step also checks the database's current ledger against the exact position it has in this plan, so a changed ledger or a skipped, reordered or repeated migration fails with `fleet-plan-stale` and applies nothing.

   **Check the project id before every call; a plan refuses a different or changed database.** Confirm that the connector is still on `plan.ref` before every `execute_sql` call, and never paste a step into another project's session.

   Printed staging tables get a deterministic name from the release id and migration file. That makes the same release and answers produce a reproducible plan; live `applyChain` runs keep their random staging names. The live token-based path performs its own ref binding as a separate first write, then sends the same guarded apply statements.

4. Answer the fingerprint queries. In `plan.json`, the last step has `id: "fingerprint"` and a `queries` array. Send `probe.sql` and `catalogue.sql`. Send `buckets.sql` only when `probe[0].buckets` is true and `cron.sql` only when `probe[0].cron` is true; use empty arrays for queries not sent. Save `fingerprint.json`:

   ```json
   {
     "probe": [{ "buckets": true, "cron": true }],
     "catalogue": [{ "kind": "table", "name": "public.example", "digest": "<md5>" }],
     "buckets": [],
     "cron": []
   }
   ```

5. Print and send the final release update, reusing the release id from step 3:

   ```sh
   node scripts/fleet/apply-chain.mjs --ref <test-ref> --emit-finish --release <release> --fingerprint fingerprint.json > finish.json
   ```

   Send `finish.steps[0].sql`. The printed `digest` and `counts` come from the same row-based schema summary as `applyChain`, and the SQL records that digest in `fleet.releases`.

If a migration fails, stop the plan. If it was staged, send its printed cleanup step. Then print and send the same failure update a live apply records:

```sh
node scripts/fleet/apply-chain.mjs --ref <test-ref> --emit-failed --release <release> --file <migration-file> --error "<connector-error>" > failed.json
```

Send `failed.steps[0].sql`. Start again from step 1 after the cause is fixed; the checks determine what is actually pending. Never use `apply_migration` or hand-written substitute SQL for this path.
