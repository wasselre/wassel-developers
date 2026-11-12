# Backups outside Supabase

**Status: code built and OFF. No bucket has been created and no scheduled run has been enabled.** The existing `backup-restore.mjs` JSON export remains a separate local rehearsal. The outside-copy implementation is `scripts/fleet/backup-nightly.mjs` with `scripts/fleet/lib/outsideBackup.mjs`; provider adapters follow `docs/fleet/providers/` and have not been observed live.

## What Supabase already keeps

Supabase retains **7 daily backups in the same Supabase account**. They are the first recovery option for an ordinary database mistake, but they do not protect against loss of, or a bad action in, that account or project. They are also not an independent copy that Wassel can inspect and restore on its own.

The outside copy therefore puts an encrypted database dump and the company's stored files in an S3-compatible bucket outside Supabase. A failed company is recorded and returned as a **today** alert for the fleet monitor, without stopping the other companies.

## What the copy contains

One object set per active or suspended company per day:

- `<slug>/<YYYY-MM-DD>/db.dump.enc`: a `pg_dump -Fc` custom-format dump through the project's pooler. It includes the company's schemas, `storage` metadata and `auth`, so login identities and their existing password hashes travel. The database password is read from the fleet secret store at run time and passed only as `PGPASSWORD`, never in command arguments.
- `<slug>/<YYYY-MM-DD>/files.tar.enc`: every object in every storage bucket, listed and downloaded through the Storage API with the company's `service_role` key fetched from the Management API at run time, then packed as a tar stream.

`offboarding` and `removed` companies are skipped. Notice does not set `offboarding`: that status starts only after the final hand-over copy and read-only transition, so ordinary nightly coverage continues until then. No bucket is created by the code. `.github/workflows/backup-nightly.yml` is the only scheduled outside-backup path; the routine report workflow does not duplicate it. The workflow installs `postgresql-client-17` from the PostgreSQL apt repository and prints `pg_dump --version`, so the client major matches at least the PostgreSQL 17 server.

At dump time one `psql` session opens a `REPEATABLE READ READ ONLY` transaction, calls `pg_export_snapshot()`, and counts every included table through that same session. `pg_dump --snapshot=<id>` uses the exported snapshot, and the session stays open until the dump finishes; it is closed on failure too. The counts are recorded in the nightly result's `detail.counts`, grouped by schema and table, so a concurrent write cannot make the counts and dump disagree. This includes `auth.users`; auth rows themselves are not added to the JSON rehearsal export. A backup cannot be recorded successful without these counts. The database password remains in `PGPASSWORD`, never in command arguments.

Platform-owned schemas that a plain restore cannot recreate are excluded: `_realtime`, `cron`, `extensions`, `graphql`, `graphql_public`, `net`, `pgbouncer`, `pgsodium`, `pgsodium_masks`, `realtime`, `supabase_functions`, `supabase_migrations` and `vault`. PostgreSQL's own system catalogs are already omitted by `pg_dump`.

**Vault secrets are not in the outside dump.** Vault values are encrypted with a project key that does not travel with the dump. After a recovery, recreate Vault entries from the fleet secret store; do not copy them through logs, command arguments or GitHub. Supabase platform settings and server environment values likewise still need the normal company configuration process.

## Encryption, integrity and streaming upload

Each stream uses AES-256-GCM with a fresh random 256-bit data key and nonce. The data key is wrapped with RSA-OAEP-SHA256 using `FLEET_BACKUP_PUBLIC_KEY`. The small header identifies the format and carries the wrapped key and nonce; the GCM tag detects altered or truncated content.

The nightly job needs **only the public key**. The owner generates and holds the private key separately; it is not a GitHub Actions secret and is never needed to make a nightly backup. It is supplied only to an owner-run restore test. Each uploaded object gets a SHA-256 checksum of the encrypted bytes, and the control project's `fleet_backups` row records sizes, locations and checksums. Error details that could contain provider data are redacted.

Streamed database and file objects use S3 multipart upload with **64 MiB parts**. Only one part is buffered, and the whole-object SHA-256 is computed incrementally; the dump is never buffered whole in memory. This is **built to the published spec, not observed live**. Small objects already held in memory keep the single-PUT path.

Client data must never become a GitHub artifact, step summary, workflow log or committed file. The workflow has no artifact upload and does not print dump contents.

## Thirty-day retention

The default retention is **30 days**. After a successful company run, the job calls its list adapter with `{ prefix: "<slug>/" }`, also filters returned keys to that prefix, and deletes only old objects from that company's sets. Every object in that company's newest daily set is retained even if clocks or timestamps are unusual. A company's only old backup is therefore never deleted, and another company's objects are never selected.

Retention needs no offboarding or protected-slug input: after each successful planned company run, `runNightly` always applies the 30-day rule to that company's own `<slug>/` prefix and keeps its newest daily set. The nightly plan contains only active and suspended companies, so an offboarding company's prefix is never listed or deleted. Callers may still supply `offboardingRecords` (or registry `offboardings`) and explicit `protectedSlugs` as extra guards; `runNightly` combines them and passes them into `retention`. Hand-over uses the same runner with a one-company plan and protects that slug for its final copy. Only the approved offboarding remove step deletes the retained prefix after the 30-day wait.

## Dry-run and switching on

```sh
node scripts/fleet/backup-nightly.mjs
node scripts/fleet/backup-nightly.mjs --restore-test
```

These print the plan without reading company secrets or calling a provider. `--apply` refuses and prints missing **variable names only** unless all required backup, S3, control and registry settings are present. `FLEET_BACKUP_S3_PATH_STYLE` selects path-style addressing unless it is `0` or `false`. Endpoints must use HTTPS. Management API key retrieval follows `providers/supabase-management.md`.

Before switching on, the owner must decide the bucket provider and region, generate and protect the RSA key pair, configure least-privilege credentials, and review a dry-run and owner-approved manual apply. The GitHub workflow remains `workflow_dispatch` only and requires the backup variable, durable control records and the `main` branch.

## Monthly restore test

`monthlyRestorePick` chooses the active company whose last `restore_test` is oldest; never-tested companies come first, ties rotate by month, and suspended/offboarding/removed companies are excluded. The applied test downloads the company's newest encrypted database object, decrypts it with the owner-held key, restores it into a throwaway local Postgres bound only to a temporary Unix socket, exports that restored database, and reuses `restoreAndCompare`.

The restore comparison receives the selected nightly row's recorded `detail.counts` and compares them with the restored database's counts for every dumped table, including `auth.users`. A count mismatch, a missing table, or a missing schema such as `auth` fails the test; a restore without recorded nightly counts also fails. The clear dump, restored data, export and local logs are deleted afterwards.

A mismatch or execution failure is recorded as `kind: 'restore_test'` and returned as an alert candidate. The weekly control summary flags a latest restore test older than **35 days**. The monthly test requires local Postgres server tools compatible with the company's extensions in addition to client tools. The private key is supplied through `FLEET_BACKUP_PRIVATE_KEY` only on the owner's restore machine.

```sh
node scripts/fleet/backup-nightly.mjs --restore-test --apply
```

The nightly and restore-test records share `fleet_backups`, allowing the monitor to distinguish a missing/failed nightly copy from a restore that does not match.

## Point-in-time recovery (add-on)

Point-in-time recovery (PITR) is a separate Supabase add-on; it is not enabled or replaced by the nightly outside copies. The hosting provider's 7 daily backups remain available without the add-on.

**The in-app add-on ships OFF.** `backupsAddonCapability.enabled` in `src/lib/isolation/backupsAddon.ts` is false, which hides Settings → Backups, its Settings card and its route for everyone, including system owners. The database fails closed independently: `public.app_backups_request` raises SQLSTATE `0A000` until the Technical workspace setting `backups.pitr_offered` is `on`. Offering the add-on requires both the reviewed capability change and that company setting; neither is enabled by this migration.

The monthly price is read through `app_private.price_for('pitr', date)`. The wallet's price-list row holds the provider cost and margin as data, and the wallet charges the resulting price monthly. There is no price in this feature's code or migration. If the row or wallet function is absent, the page says the price is not set and disables the request.

Enable and cancellation requests belong to the wallet, not to `app_backup_addon_requests`. The signed-in person calls `public.app_addon_request('pitr', 1)` to request activation. To cancel, the page reads the active PITR `subscriptionId` from `app_backups_status` and calls `public.app_subscription_cancel(p_id => subscriptionId)`; a zero-quantity add-on request is not a cancellation. Both wallet operations check `billing.subscriptions_manage`, and the page shows these controls only to someone holding that permission. Never insert into `app_addon_requests` directly.

A Wassel operator reviews each subscription change, performs it with the Supabase API using Wassel's own credentials, and confirms it through the wallet's operator flow. The company and its browser never hold a Supabase management token. `app_backups_status` reads subscription and open-request state from the wallet tables only when they exist, and reports `unknown` when they do not. Pausing or cancelling the PITR subscription automatically cancels its open restore request.

A restore is a separate request requiring `backups.manage`, an active PITR subscription and a minute within the last 7 days. Only one restore request may be open. **A restore replaces the whole database with its state at that minute; everything after it is lost.** Wassel performs it only after the client confirms in writing. The page shows the act-by time, which is the requested restore minute plus 7 days, in the same Riyadh date format as the other recovery times. Request history includes the operator's reason under refused and cancelled requests but no requester UUID, only the requester's display name.

### Restore operator loop

Use `scripts/fleet/backups-restore.mjs`. It calls only service-role SQL functions; the company and its browser still receive no management token. `--offer` changes the Technical workspace's `backups.pitr_offered` setting independently of the wallet subscription:

```sh
node scripts/fleet/backups-restore.mjs --slug s --offer on
node scripts/fleet/backups-restore.mjs --slug s --offer off
node scripts/fleet/backups-restore.mjs --slug s --list
node scripts/fleet/backups-restore.mjs --slug s --decide <id> done|refused|cancelled --note <text> --confirmation <ref>
```

Every action is a dry-run until `--apply` is passed. Applied writes require both `FLEET_ALLOW_PROVIDER_WRITES=1` and `SUPABASE_ACCESS_TOKEN`; the token goes through `runSql` and is never printed. A dry-run writes neither the database nor a snapshot file. `--list` and `--start` use the read-only Management API query path. `--decide` records the note, written-confirmation reference and confirmation time through `backups_request_decide_v2`; the original decision function remains available for compatibility.

Starting a restore first reads and prints the request and a read-only wallet export, then saves them to the explicit operator working file and only then marks progress:

```sh
node scripts/fleet/backups-restore.mjs --slug s --start <id> --keep <operator-file.json>
```

The tool and the database both refuse a start after the act-by time. Keep the JSON in the operator's working folder, outside the repository and never under `.fleet`, `secrets`, `.env*` or `.kimi*`; it is not a fleet secret or a Git artifact. The write is exclusive so an existing snapshot is not overwritten. The database uses `progress = 'in_progress'` while retaining `state = 'requested'`: adding another state would change the applied state CHECK and the partial index that permits only one open request. The new nullable column preserves both without editing the applied migration.

After the owner performs the restore in the Supabase dashboard, finish from that same kept snapshot:

```sh
node scripts/fleet/backups-restore.mjs --slug s --finish <id> --keep <operator-file.json> --note <text> --confirmation <ref>
```

If the dashboard restore removed the new functions, first reapply the reviewed company migration chain, including `20261112600200_backups_restore_ops.sql`, so that `--finish` can run. Finish re-inserts the original request with the same id when the restore removed it, or updates the surviving request. It records `done`, the decision time, and the supplied or saved note and confirmation. It writes only this restore request.

The start export includes wallet ledger entries, subscription renewals, top-ups and add-on requests from the restore minute onward, guarded to whichever wallet tables exist. Finish prints these as the owner's reconciliation list, including each card top-up's Moyasar id to read back. It never inserts, updates or deletes a money row; lost payments and charges are reconciled by Wassel with the owner, not automatically recreated by the tool. The page warns about this reconciliation before a restore request.

The monitor summary retains its existing keys and adds `restores: { open, oldestRequestedAt }`, with zero counts when the request table is absent. One open request raises the today-level `restore_waiting` control alert; zero open requests resolves it.

The local PGlite scripts use synthetic wallet tables and fake functions, and make no provider calls:

```sh
npm run test:backups:db
node scripts/test-fleet-monitor-database.mjs
npx vitest run src/pages/Settings/Backups/BackupsPage.test.tsx
```

### Running the restore operator tool

- Every statement `scripts/fleet/backups-restore.mjs` sends starts with `SET LOCAL ROLE service_role;`: the Management API and the connector run SQL as the database owner with no role set, and the operator functions admit only `service_role`. The role lasts for that one request.
- Start the dashboard restore right after `--start`. `--finish --apply` needs `--restored-at`; a restore more than 15 minutes after the snapshot prints a warning, because wallet rows written in between are in neither the snapshot nor the restored database, so the owner also checks the ledger and Moyasar for that window.
- The `--keep` file holds the company's wallet rows after the restore minute. Delete it once the owner has finished the reconciliation.
