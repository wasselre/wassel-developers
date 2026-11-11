# Safe releases

How a change reaches every company, what stops it, and how each company's database, roles and backup are checked. Wave 1 of the build plan (2026-11-02). The scripts are in `scripts/fleet`; the acceptance tests are F02, F03, X01 and X02 of the Nuzul audit.

## A release, step by step

| Step | Command | What happens |
| --- | --- | --- |
| Look first | `node scripts/fleet/rollout.mjs --dry-run` | Every company is checked, read-only. Nothing changes and nothing is recorded. |
| Start | `node scripts/fleet/rollout.mjs` | Every company is checked first, read-only; any reason to stop stops the release before anything changes. Then the test company is migrated and read back, and the release **pauses**. |
| Check | (a person) | Open the test company and check the change. |
| Continue | `node scripts/fleet/rollout.mjs --continue` | Each other company in turn: checked, migrated, its database compared object by object with the test company's, its roles checked. The first problem stops the release. When every company matches, the `release` branch moves and each company's running version is read back. |
| Decide | `node scripts/fleet/rollout.mjs --decide "<what and why>"` | Records a decision (forward fix, rollback, retry, or abandoning a paused release). A stopped release blocks the next one until a decision is recorded. |
| Status | `node scripts/fleet/rollout.mjs --status` | The latest release and each company's result. |

One company on its own: `node scripts/fleet/apply-chain.mjs --ref <ref> --check` shows what is pending and every reason it would stop, read-only. Without `--check` it applies.

Both need `SUPABASE_ACCESS_TOKEN`. The rollout also needs a clean `main` that is pushed, as before.

## What stops a release

| Reason | Where it is checked |
| --- | --- |
| A migration file changed after a company applied it (its recorded hash differs from today's file) | Before anything is applied, on every company |
| A company's record names a file the code does not have, or a row that is not a file and a hash | Before anything is applied |
| A database with tables but no record of its migrations, or a record but no tables | Before anything is applied |
| A new shared version, a file not named `<14-digit version>_<name>.sql`, an edit to the known pair, a file that opens or ends transactions of its own | `node scripts/fleet/check-chain.mjs` (part of `scripts/verify.mjs`) and before anything is applied |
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
- **On a live company, read-only:** `node scripts/fleet/check-roles.mjs --ref <ref>`, which the rollout runs after migrating each company. In read-only transactions it checks that no table is open without row security, that no bucket is public except the two a company publishes on purpose (`company-public` for its profile, `company-site` for its website), that nobody signed in and a signed-in stranger see nothing, that every person who left sees nothing, and that every own-scope sales member sees only clients linked to them.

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

**Proof (2026-11-03, before any release):** `src/lib/health/cronHistory.database.test.ts` checks the rules on a stand-in run table (7 tests, and two deliberately broken versions of the rule each fail 3 of them). Tried on the test company in a transaction that rolled back: the job was scheduled to run as `postgres`, like every other job there; the 7-day window found nothing, as the company is two days old; a one-day window removed 9,270 of the 18,257 runs, exactly the finished ones older than a day, while every job kept its newest 10 and every run from the last day; `plpgsql_check` found nothing. A read-only check afterwards found no job, no function and all 18,257 runs. It runs on a company only once a release applies the migration.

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

The default remains the laptop layout: `fleet/companies.json` supplies companies and `.fleet/releases` holds release records. `FLEET_REGISTRY=control` reads the registry from the control project; setting `FLEET_CONTROL_REF` also selects control unless `FLEET_REGISTRY=file` is explicit. `--registry file|control` overrides the registry for a rollout. A failed control read temporarily falls back to the file with a warning. Releases include `active` and `suspended` companies, but never `offboarding` or `removed` companies. `testSlugs(registry)` in `scripts/fleet/lib/registry.mjs` returns every company in the test ring, which can contain more than one company; this rollout still passes `testSlug: 'test'` and uses only `test` as its test company for now.

`FLEET_RELEASES=control` moves the latest/save release record calls to the control project; `file` is the default. `FLEET_CONTROL_REF` supplies its project ref. Status and dry-run remain read-only, and dry-run saves nothing. Import the JSON registry and rebuild historical records with `scripts/fleet/import-registry.mjs`; both modes are dry-run unless `--apply` is present. See [Fleet secrets and the control project](secrets.md) for Vault storage, recovery actions and workflow secrets.

Every company whose registry ring is `test` is a test company. Start checks the served commit, migrates and reads back **every** test company, and pauses only when all pass. Continue uses the first test company as the schema and Edge Function reference: the company named `test` when present, otherwise the first test-ring company.

## Releases from GitHub

The four manual buttons under GitHub Actions are **Fleet release start**, **Fleet release continue**, **Fleet release decision** and **Fleet code rollback**. None runs on a push or a schedule, and all four share the non-cancelling `fleet-release` concurrency group so two release operations cannot overlap.

- **Start** checks out `main` with full history and runs the rollout dry-run by default. Turning off `dry_run` performs the real preflight and test stage, then pauses for a person.
- **Continue** runs `rollout.mjs --continue`. It can push the `release` branch; the other workflows have read-only repository permission.
- **Decision** passes the required decision text through an environment variable to `--decide`, never through shell interpolation.
- **Code rollback** is the owner deliberately applying `rollback.mjs --apply` for one company, with an optional deployment id.

The first step of every job requires `github.actor` to equal the repository variable `FLEET_ALLOWED_ACTOR`. The run fails when that variable is empty or names somebody else. Configure the repository secrets `SUPABASE_ACCESS_TOKEN`, `VERCEL_TOKEN`, `FLY_API_TOKEN` and `FLEET_CONTROL_REF`; workflows never print them.

Set `FLEET_CONTROL_ENABLED=true` to use the control registry and durable control release records. Without it the workflows select file mode, where records would vanish with the temporary runner, so start refuses a non-dry release and continue always refuses. A dry-run remains available in file mode. Start's job summary includes release status and the first test company's link (preferring `test`); continue includes release status.

## Code in waves

The default `FLEET_CODE_DEPLOY=branch` keeps the original behavior: after every other company migrates and matches, push `release` once and poll every company's `/api/version`. Set the repository variable `FLEET_CODE_DEPLOY=waves` to deploy code company by company instead.

`planWaves` uses each registry company's `ring`:

1. Wave 0 contains every `test` company. Main already deployed these companies, so the wave only verifies their version, smoke checks and function versions.
2. The next wave contains `early` companies.
3. `rest` companies follow in waves of at most 10, in registry order.

For each company after wave 0, the runner deploys the Edge Functions selected by `config/edge-functions.json` (`always`, plus `byCapability` entries only when that company's capability is on), reads their versions back, deploys its combined worker when at least one worker lane is on, creates its Vercel production deployment at the exact release SHA, waits for `/api/version`, and checks the sign-in page and health report. The smoke step also compares the company's deployed function versions with the first test company's versions for the functions that company needs. A company with no worker lane records an explicit worker skip.

Each company's wave number, deployment id, function versions, worker image and result are saved before the next company starts. A failure marks that company and step `failed`, stops the release, and leaves every later company untouched. A retry skips companies whose wave result is already `ok`. Only after the last wave succeeds does the runner move `release`; this keeps a newly created company built from that branch on the released code.

**Required Vercel change first:** the owner must stop automatic production builds of `release` (the `ignoreCommand` behavior) before selecting waves. Otherwise a branch push or another automatic build can race the per-company deployments and waves provide no isolation. Changing that provider setting is a separate reviewed operation; this repository change does not change it. The Vercel adapter creates an exact-SHA deployment through the REST API, or uses a company's stored deploy-hook URL when present. Function deployment uses the Supabase CLI without a shell; worker deployment uses the existing sleeping-worker plan.

## A stopped release: retry, forward fix or roll back the code

There are three named recovery outcomes:

- **Retry:** fix the interrupted provider condition or broken build, record why with `--decide "retry: …"`, then run the same `--continue`. Completed companies and waves are skipped; the failed company is retried and later waves remain stopped until it passes.
- **Forward fix:** record the decision, make a new reviewed commit and release. Database corrections are additive forward migrations; an old migration is never edited or rolled backwards.
- **Roll back the code:** run `node scripts/fleet/rollback.mjs --slug <slug> [--to <deploymentId>]` for a dry-run. It shows the current and previous production deployment ids stored by the wave release. With `--apply`, it fills missing history from Vercel and promotes the selected earlier deployment; `--apply` also requires `FLEET_ALLOW_PROVIDER_WRITES=1`. The GitHub rollback button supplies that flag deliberately.

**The database is never rolled back.** Code selected for rollback must remain compatible with the current schema. If it is not, keep the code stop in place and prepare a forward-fix migration instead. Verify `/api/version`, the sign-in page and company health after any applied code rollback.
