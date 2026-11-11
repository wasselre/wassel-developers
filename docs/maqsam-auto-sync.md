# Automatic Maqsam Calls import with client matching

> **Current architecture:** Maqsam is one provider of the calling connection. Automatic import uses its per-company connection, Vault credentials and the shared telephony ingest path. All Maqsam manifests remain off. See [Calling connection](calling.md); the historical account and activation details below are retained only as background.

This is a separate import capability for account `alkhyool`, Supabase project
`bcarvwvdwybriatohjoz`. It reads Calls API v3 and private MP3 recordings from
`https://api.mq.maqsam.com`. It does not use the disabled dialer sync, apply
`20261006060144`, mint login tokens, map agents, route calls, or enable ringing.

## Behavior

- An authenticated background job checks every minute, including while the app is closed.
- Inbound, outbound, and campaign calls enter `phone_calls`; internal calls are skipped.
- Each call is atomically mirrored to `call_logs` with the same ID and normalized
  customer phone, so the existing client Activity Calls tab receives new history.
  Campaign calls retain their raw type in records and use outbound in call-log direction.
- The Calls cards continue to calculate inbound-only metrics using raw timings.
- Existing calls are located by provider ID; retries cannot duplicate them. Notes,
  intelligence absent from a later response, and existing private recordings are preserved.
- Actual provider ringing/wait/hold/handling, summaries in both languages, transcripts,
  speaker segments, sentiment, tags and raw payloads are retained. Missing timings are
  omitted rather than fabricated as zero. No app user is guessed from an agent name.
- Each received call searches existing clients by its customer-side phone: caller for
  inbound; callee for outbound/campaign. The match compares complete normalized numbers,
  accepting Saudi local/international formats, Maqsam's bare country-code numbers and
  Arabic digits, across every configured `phone` field. A page resolves clients in one
  scan; it does not fetch a limited UI list.
- Exactly one matching client sets `phone_calls.data.client_link`, making the call part
  of that client's existing record relationships. Multiple phone fields on the same client
  count as one match. No match, multiple clients sharing a number, short/malformed numbers
  and suffix-only matches stay unlinked. Retired clients still match without being reopened.
- Existing client and follow-up associations are preserved, including manual links. An
  unlinked call can match on a later import/enrichment retry when a client has been added.
  The seven-day enrichment limit still applies; this does not backfill all historical calls.
- No new clients, follow-ups, contact capture or sales intake are created. A transaction
  context suppresses only the missed-call-task, inferred-follow-up and call-log-intake triggers for import
  and recording writes; ordinary manual call workflows remain unchanged. Existing client
  activity recalculation continues. The importer refuses call-result AI automation.
- Discovery catches up from the latest imported call, using paginated, durable windows
  with one-hour overlap. Each run has a 45-second budget. Saved pages advance the cursor;
  failed pages replay. An expiring database lease excludes overlapping scheduled runs.
- New calls have a durable enrichment queue. Delayed intelligence and unavailable audio
  retry for seven days, with backoff from one minute to six hours. Audio errors cannot
  stall discovery. A missing recording stays pending; a 404 does not prove no recording.
- MP3 archives are capped at 25 MiB in the existing private `call-recordings` bucket.
  They attach to the exact call through the existing Files system. No public audio URLs
  or provider recording URLs are stored. Existing file permissions/signing apply.

## Current state

Implemented for review; production is unchanged. The manifest, runtime environment,
and database switches all start off. The migration creates no scheduler. Calling,
the embedded receiver, workers, and unrelated integrations remain disabled.

## Activation/release (only when deployment is requested)

1. Review/commit this capability; acquire the migration release lock and follow
   `docs/session-process.md`. Rebase on fresh main, inspect live migration history,
   run full checks, and test this migration in a rolled-back transaction on the bound
   project before applying exactly `20261010145241` once.
2. Verify the call/client models and phone schema, canonical phone functions, private
   bucket, exact two trigger definitions/context guard, service RPC grants,
   owner account and current `call_result_ai=false`. Check existing audio hashes/links.
3. Provision independently issued `MAQSAM_AUTO_IMPORT_ACCESS_KEY_ID`,
   `MAQSAM_AUTO_IMPORT_ACCESS_SECRET`, and a fresh random >=32-character
   `MAQSAM_AUTO_IMPORT_SYNC_SECRET` as Edge secrets. Do not copy credentials from
   another session or from Wassel. No credentials belong in the repository/logs.
4. Set the reviewed manifest `enabled=true`; deploy only `maqsam-auto-import`
   with custom Bearer auth (`verify_jwt=false`). This endpoint itself rejects
   browser tokens and validates the exact project before database/provider access.
   Keep `MAQSAM_AUTO_IMPORT_ENABLED=false` during staging.
5. Store the same scheduler token in Supabase Vault under the unique name
   `maqsam_auto_import_sync_secret`. Install `pg_cron`/`pg_net` only for this reviewed
   scheduler. Schedule the exact bound `/functions/v1/maqsam-auto-import` URL once
   per minute with POST, a Bearer token read from Vault, and no customer data in the body.
   Use [Supabase's scheduling guide](https://supabase.com/docs/guides/functions/schedule-functions).
   Do not schedule `app_ops_tick` or any other integration.
   The reviewable command is `scripts/maqsam-auto-import/activate-scheduler.sql`;
   its token lookup reads only the uniquely named Vault secret. It changes only
   this import's named job and database switch.
6. Enable the Edge runtime and `app_private.maqsam_auto_import.enabled`.
   Verify a scheduled invocation, completed catchup, provider parity, no duplicate IDs,
   correct unique client matches (and ambiguous/no-match cases), preserved manual links,
   no new client/task records or inferred follow-up links, private playback, and denial
   for anonymous/browser tokens. Record deployment version, migration digest, job ID
   and first automatic run.
   Publish the reviewed source through the authorized release workflow.
7. Disable the database/runtime switch or unschedule only this named job to pause.
   Keep imported records and recordings; a code rollback does not remove data.

## Verification

`npx vitest run supabase/functions/maqsam-auto-import/handler.test.ts`

`node scripts/maqsam-auto-import/database-checks.mjs`

The tests exercise scheduler authentication, exact project/network scope, pagination,
failed-page replay, independent enrichment retry, private audio, raw timing semantics,
SQL permission boundaries, collisions, idempotence, exact client phone matching,
ambiguous/no-match handling, schema-driven additional phones, preservation of operator
links/edits, delayed client matching, and scoped trigger suppression/restoration.
Synthetic checks establish implementation behavior, not live automatic syncing.
