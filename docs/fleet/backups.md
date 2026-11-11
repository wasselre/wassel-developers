# Backups outside Supabase

**Status: code built and OFF. No bucket has been created and no scheduled run has been enabled.** The existing `backup-restore.mjs` JSON export remains a separate local rehearsal. The outside-copy implementation is `scripts/fleet/backup-nightly.mjs` with `scripts/fleet/lib/outsideBackup.mjs`; provider adapters follow `docs/fleet/providers/` and have not been observed live.

## What Supabase already keeps

Supabase retains **7 daily backups in the same Supabase account**. They are the first recovery option for an ordinary database mistake, but they do not protect against loss of, or a bad action in, that account or project. They are also not an independent copy that Wassel can inspect and restore on its own.

The outside copy therefore puts an encrypted database dump and the company's stored files in an S3-compatible bucket outside Supabase. A failed company is recorded and returned as a **today** alert for the fleet monitor, without stopping the other companies.

## What the copy contains

One object set per active or suspended company per day:

- `<slug>/<YYYY-MM-DD>/db.dump.enc`: a `pg_dump -Fc` custom-format dump through the project's pooler. It includes the company's schemas, `storage` metadata and `auth`, so login identities and their existing password hashes travel. The database password is read from the fleet secret store at run time and passed only as `PGPASSWORD`, never in the command arguments.
- `<slug>/<YYYY-MM-DD>/files.tar.enc`: every object in every storage bucket, listed and downloaded through the Storage API with the company's `service_role` key fetched from the Management API at run time, then packed as a tar stream.

`offboarding` and `removed` companies are skipped. No bucket is created by the code.

Platform-owned schemas that a plain restore cannot recreate are excluded: `_realtime`, `cron`, `extensions`, `graphql`, `graphql_public`, `net`, `pgbouncer`, `pgsodium`, `pgsodium_masks`, `realtime`, `supabase_functions`, `supabase_migrations` and `vault`. PostgreSQL's own system catalogs are already omitted by `pg_dump`.

**Vault secrets are not in the outside dump.** Vault values are encrypted with a project key that does not travel with the dump. After a recovery, recreate the Vault entries from the fleet secret store; do not copy them through logs, command arguments or GitHub. Supabase platform settings and server environment values likewise still need the normal company configuration process.

## Encryption and integrity

Each stream uses AES-256-GCM with a fresh random 256-bit data key and nonce. The data key is wrapped with RSA-OAEP-SHA256 using `FLEET_BACKUP_PUBLIC_KEY`. The small header identifies the format and carries the wrapped key and nonce; the GCM tag detects altered or truncated content.

The nightly job needs **only the public key**. The owner generates and holds the private key separately; it is not a GitHub Actions secret and is never needed to make a nightly backup. It is supplied only to an owner-run restore test. Each uploaded object gets a SHA-256 checksum of the encrypted bytes, and the control project's `fleet_backups` row records sizes, locations and checksums. Error details that could contain provider data are redacted.

Client data must never become a GitHub artifact, step summary, workflow log or committed file. The workflow has no artifact upload and does not print dump contents.

## Thirty-day retention

The default retention is **30 days**. After a successful company run, old objects are selected by their S3 `LastModified` time (the date in the key is a fallback) and deleted with signed S3 requests. Every object in that company's newest daily set is retained even if the clock or timestamps are unusual. A company's only old backup is therefore never deleted. Retention does not touch another company's prefix.

## Dry-run and switching on

```sh
node scripts/fleet/backup-nightly.mjs
node scripts/fleet/backup-nightly.mjs --restore-test
```

These print the plan without reading company secrets or calling a provider. `--apply` refuses and prints missing **variable names only** unless all of these are set:

- `FLEET_BACKUPS_ENABLED=1`;
- `FLEET_BACKUP_PUBLIC_KEY`;
- `FLEET_BACKUP_S3_ENDPOINT`, `FLEET_BACKUP_S3_BUCKET`, `FLEET_BACKUP_S3_REGION`;
- `FLEET_BACKUP_S3_ACCESS_KEY_ID`, `FLEET_BACKUP_S3_SECRET_ACCESS_KEY` (and optionally `FLEET_BACKUP_S3_SESSION_TOKEN`);
- the durable control setup: `FLEET_CONTROL_REF`, `SUPABASE_ACCESS_TOKEN`, `FLEET_REGISTRY=control`, `FLEET_SECRETS=control`.

`FLEET_BACKUP_S3_PATH_STYLE` selects path-style addressing unless it is `0` or `false`, which selects virtual-hosted addressing. Endpoints must use HTTPS. Signed PUT, ListObjectsV2 and DeleteObject follow `providers/s3-compatible.md`; Management API key retrieval follows `providers/supabase-management.md`.

Before switching on, the owner must decide:

1. **Bucket provider and region:** choose a Gulf or Mumbai region after reviewing provider terms, data-residency needs and restore latency. Create and restrict the bucket outside Supabase; this code deliberately does not create it.
2. **Key pair:** generate the RSA key pair, keep the private key with the owner, and configure only the public key for nightly jobs. Decide who can use the private key for restore tests and how it is backed up.
3. Configure the S3 and control values, the allowed GitHub actor, and least-privilege credentials. Keep `FLEET_BACKUPS_ENABLED` off until a dry-run and an owner-approved manual apply have been reviewed.

The GitHub workflow is `workflow_dispatch` only. Its commented schedule says **“switch on after the owner chooses the bucket and region”**. The job itself also requires `vars.FLEET_BACKUPS_ENABLED == 'true'`, checks both the current and triggering actor, installs the Postgres client, and runs `backup-nightly.mjs --apply`.

## Monthly restore test

`monthlyRestorePick` chooses the active company whose last `restore_test` is oldest; never-tested companies come first, ties rotate by month, and suspended/offboarding/removed companies are excluded. The applied test downloads the company's newest encrypted database object, decrypts it with the owner-held key, restores it into a throwaway local Postgres bound only to a temporary Unix socket, exports that restored database, and reuses `restoreAndCompare`. The clear dump, restored data, export and local logs are deleted afterwards.

A mismatch or execution failure is recorded as `kind: 'restore_test'` and returned as an alert candidate. The monthly test requires local Postgres server tools compatible with the company's extensions in addition to the client tools. The private key is supplied through `FLEET_BACKUP_PRIVATE_KEY` only on the owner's restore machine; it is not present in the nightly workflow.

```sh
node scripts/fleet/backup-nightly.mjs --restore-test --apply
```

The nightly records and restore-test records share `fleet_backups`, allowing the monitor to distinguish a missing/failed nightly copy from a restore that does not match.

## Point-in-time recovery (add-on)

Point-in-time recovery is a separate Supabase add-on and runbook owned by another task; it is not enabled or replaced by these nightly copies.
