# Device caches: records, settings and client options after the first paint

Owner request (2026-10-19): "both apps are slow on phones — go make it better".

Every login and reload downloaded every record the person may see again: about 29.3k rows / 30.6 MB of JSON for the owner, ~28.4k rows for a sales participant, and 12.8k of those rows are client options. The browser now keeps those rows on the device, paints from them, and asks the server only for what changed. Ported from Wassel CRM's device caches and adapted to Alkhoyool's row security, `records_boot` and the Frankfurt read replica.

## What happens on a reload

1. `src/devicePrefetch.ts` (imported right after the network guard) starts the IndexedDB reads for the stored session's account before React renders — only when the config copy is on for this device.
2. `initialize()` makes a plan (`RecordCacheSession.plan`): which models this device holds a valid copy of. A copy is valid for the person it was written for (users row + the workspace access `alk_access_me` reports, i.e. what row security reads), for each model's definition (`models.updated_at`, frozen or not), for 14 days and for `CACHE_FORMAT`.
3. Models the copy holds are read from IndexedDB; the rest load from the network as before (records_boot ranges, sized from the copy's row counts).
4. `initialized` flips. Client options (`PAINT_DEFERRED_MODEL_NAMES`) are read from the device once the opened page has drawn (`src/lib/afterPageDraw.ts`), or loaded from the network right after `initialized` when the device has no copy of them. Until they land their id is in `bootPendingModelIds`.
5. `start()`: `record_cache_delta` fetches every visible row changed since the stored cursor (minus 5 minutes, so late commits are never skipped), then `record_cache_digest` compares row count + sum of `version` per model with the device copy. A mismatch (a deleted record, a record that left the person's scope, a missed update) is repaired from `record_cache_ids` + `record_cache_rows`. The same catch-up runs on focus / online; the digest at most every 30 minutes.
6. The result is written back to IndexedDB in small transactions (one per fully loaded model, then changed buckets, then the cursor). Realtime `records` events keep the copy fresh.

With the config copy (`src/lib/configCache/`) the chrome — models, profiles, users, workflows, views, sales settings and the workspace access — paints from the device as well, and the server's answer replaces it moments later.

## Correctness rules

- **Only server data is stored:** full loads, deltas, digest repairs and realtime payloads (echoes of this tab's writes included) — never optimistic local edits. The server-only keys (`source_import`, `source_import_hash`, `maqsam_payload`) and the display-only keys (clients' `notes`, the calls' `maqsam_segments` / `transcription_text`, since `CACHE_FORMAT` 2) are left out, as `records_boot` does — see "First open" below.
- **Versions decide, not clocks:** a row replaces another only at a higher `version` (or a later `updated_at` after a delete and re-insert). Every UPDATE moves `version` (`records_bump_version` / `frozen_bump_version`, or the writer's own `version = version + 1`) and `updated_at` (`update_updated_at_column`); checked on production 2026-10-19: no function disables triggers, every explicit version write increments.
- **Unsaved edits are never overwritten:** rows with a write in flight or queued for replay (`dirtyRecordIds`) are left alone in the store.
- **A repair never moves a row backwards:** rows realtime delivered after the repair asked the server keep their copy (`touched` in `session.ts`).
- **Primary only:** all `record_cache_*` calls go to the primary (`PRIMARY_READ_RPCS` in `src/lib/supabaseReadRouting.ts`); the Frankfurt replica runs ~0.5 s behind and would report false mismatches. They do not count as writes, so they do not hold other reads on the primary.
- **Only a copy the server can verify is painted:** a device paints a person's copy only after a verification (delta + digest) has succeeded for that person on that device; a boot that loaded everything from the network verifies 2 s after it starts. A digest, delta or repair cancelled at the statement timeout (`57014`) drops the copy, and the device keeps none for that person for a day (it then tries again); three other failed verifications in a row stop painting until one succeeds. Kept per person in `wassell_record_cache_verify` (timestamps only).
- **Per person, no leakage:** the copy is keyed by the auth user; other people's rows are deleted at every boot; sign-out (here, in another tab, or the session ending) and a deactivated account delete every copy; a change in workspace access discards the copy before painting, and a change during the session stops writing and deletes it.
- **Config copy gate:** while `configFromDevice` is true, `saveRecord` and every record write wait, writes to `CONFIG_TABLES` are refused with a toast, webhook workflows wait, admin / workflow screens render nothing and page-access denials wait. Realtime and the record cache's catch-up start only after the server's answer.

## Client options after the first paint — what waits

| Place | Behaviour while options are loading |
| --- | --- |
| `src/lib/matching/clientOptions.ts` (create unless it exists, bulk save, main option, status, eliminate, reactivate, notes) | waits; after 60 s fails with an error. Delete is refused. |
| `saveRecord` (any model still landing, and the models its field fallbacks read) | waits |
| Client 360 options tab, preferred projects, add-option modal | spinner / "loading"; add buttons wait |
| Chat project messages ("add to client options"), chat project browser | button busy |
| Booking-call project preferences | "loading" until the saved choices can seed the selection |
| Call-result popup | appears once options are in |
| Project finder and follow-up finder (card statuses, add / eliminate / main) | card actions busy, bulk save disabled |
| Project units inventory "save to client" | busy |
| AI approvals "approve main project" | busy |
| Command Center demand, geography demand map, a project's customer demand tab | loading |
| Client overview "projects in options" | «…» |
| Lookup cells into a model still loading (e.g. `found_option`) | «…» instead of "deleted record" |
| Related records panel, client timeline | "the rest is still loading" |
| My clients (`/sales-workspace/clients`, `/sales/my-clients`) and broadcast audiences (`/sales-workspace/broadcasts`) | the page waits in `AppLayout` (`ROUTES_WAITING_FOR_CLIENT_OPTIONS`): their option filters live in files other sessions own (`src/pages/Sales/lib/salesClientFilters.ts`, `MyClientsPage.tsx`, `src/pages/Broadcasts`). Remove a route once its page waits itself. |

A late load that fails is retried after 3, 10 and 30 s and stays pending (readers keep waiting) — never released onto an empty list.

## Sales reps held to their own scope

Until 20261019130454 (`f4f8998`) row security cost such a rep about 5 ms for every record, visible or not: ~150 s of database time for one login read or one digest, far past the 8 s statement timeout (`records_boot` ranges from an iPhone failed with `57014` on 2026-10-19 10:15–10:26 UTC). Row security now works out the person's scope once per query: their whole digest takes 0.35 s, the delta 0.07 s (measured on production, rolled back). The one-day back-off after a statement timeout stays as a safety net.

## Measurements (2026-10-19, owner, production, Chrome)

The window could not be resized (maximized on a second display), so these are 1440×791 like the earlier baseline; times are `performance` marks from navigation start, ranges over 3–5 reloads (a new tab's first, cold load left out).

| | Before (flags off) | Record cache only | Both caches (normal reload, no override) |
| --- | --- | --- | --- |
| Usable (`init:ready`) | 4.6–5.1 s | 1.6–2.4 s (forced), 2.9 s (via flag) | **1.26–1.45 s** |
| Records complete (`init:all-records`) | 5.0–5.5 s | 2.5–3.1 s | **1.5–2.6 s** |
| Verified against the server (`cache:verified`) | — | 3.6–6.2 s | 2.9–3.7 s |
| Supabase REST requests | 66 | 35 | 35 |
| Record requests | 34 (`records_boot` ranges + `unified_records`) | 3 (clock, delta, digest) | 3 |
| Record JSON per reload | 36.4 MB (29,721 rows) | ~1.2 KB + changed rows | ~1.2 KB + changed rows |

- First open on a device with no copy (record cache forced): usable 4.7–6.1 s, records complete 6.0–7.5 s, 99–101 REST requests: client options load in their own 32 ranges after the paint because the device has no row count for them yet. Same bytes as before; once per device.
- `/sales-workspace/clients` on a normal reload: usable 1.31 s, client options painted from the device at 1.57 s, every record at 1.65 s.
- Browser scenarios (`scripts/record-cache-check/browser-check.js`), all passed: a record deleted on the server leaves the copy (1 model repaired, 1 row removed); a stale version is fetched again; a changed model reloads alone (41 of 42 painted); changed permissions discard the copy before painting; another person's copy is deleted; the device switch `'0'` clears the copy; the server flag off clears it at the next boot. Config copy: a tampered copy (a model's `updated_at`, an extra workflow group) painted, then the server's answer replaced it in memory and in the copy; the changed model was handed back to the record cache and reloaded.
- Flags switched on: `record_cache` 2026-10-19 14:11 UTC, `config_cache` 14:13 UTC.

## First open (2026-10-20, owner: "fix")

A device with no copy (new phone, new browser, a copy dropped or expired, a new `CACHE_FORMAT`) loads everything from the network. Measured in the owner's Chrome (1440×791, cache forced empty with the per-device switch `'0'`, then cleared): usable after 8.6 s that morning, with 53 of 65 records ranges on Sydney.

What was in the way, in order of effect:

1. **Unlisted read RPCs kept reads on Sydney.** The home page's dashboards (moved there that day) and later its «الأهم» numbers called functions missing from `READ_ONLY_RPCS`; each call counts as a write and keeps the next 2 s of reads on the primary, and the cards run one after another for 15 s. `alk_dashboard_pins_list`, `alk_marketing_ads`, `alk_key_numbers` and `alk_interested_clients` are now read from the replica, `alk_dashboard_card` (temporary tables) stays a POST to the primary without counting as a write, and a listed function that cannot travel as a GET no longer counts as one either (`src/lib/supabaseReadRouting.ts`).
2. **The home page's sales report downloaded every report record again** — 31 requests and 10.9 MB of JSON, twice on a device-config boot, in the same 12 read lanes as the login's records (client options waited 1.3 s behind it). It now projects the records already in memory (`salesDataFromRecords`).
3. **Bytes.** Supabase compresses responses (gzip); the owner's link carried about 1 MB/s of it, so time follows compressed bytes. The login read for the owner is about 3.1 MB compressed (27.5 MB of JSON) before the paint; clients' notes are 1.1 MB of it and the two call transcripts 0.4 MB, and no first screen shows them. `records_boot` leaves them out (migration 20261020170000); they are read when needed (below).
4. **Client options in 32 ranges** because the device had no row count: loads are sized from the device copy's counts, else the rows the last boot on this device held (`wassell_model_rows`), else one HEAD count (16 ranges for client options, one request for a small model).

Measured the same way (owner, production, Chrome 1440×791 — the window could not be resized to a phone; three runs each):

| | Morning | Read routing (`c79a11a`) | + report, sizing (`d7d5279`) | + slim rows (`b72de16`) |
| --- | --- | --- | --- | --- |
| First open, usable (`init:ready`) | 8.6 s | 6.1 s | 3.1 s | **2.54–2.92 s** |
| First open, every record (`init:all-records`) | 13.7 s | 8.9 s | 5.0 s | **3.44–3.93 s** |
| First open, Supabase requests | 150 (65 records, 53 on Sydney) | 143 | 105 | **88** (67 before usable; 2 on Sydney) |
| Both caches off (closest to a new device) | 10.8 s | 6.0 s | 4.0 s | **2.89–3.17 s** (67 requests) |
| Repeat open, usable | 0.84 s | — | 0.60–0.63 s | **0.68–0.91 s** (38–39 requests) |

Records before the paint (wave 1) for the owner: 26.5 MB of JSON, 3.1 MB compressed → 15.3 MB, 1.5 MB compressed; the device copy (every boot record) 35 MB → 24.2 MB. Opening a client reads its notes in one request (180 ms from Frankfurt); a search over call transcripts on the generic list read them in 6 requests (~1 s).

### Display-only keys — what reads them

| Place | Behaviour while not read |
| --- | --- |
| Record form (`/model/<name>/<id>`) | reads the record's keys when it opens and folds them into the form and its baseline; their fields show "loading" (DynamicField), never an empty editor |
| Client profile notes | "loading notes" |
| Table cells, cards, map labels and popups | «…», read in batches of up to 100 records |
| List page search / sort / filter on them, export | reads the whole model's keys first (one keyed read of just those keys); the search box says "loading the remaining fields" |
| Builder: delete a field / lossy type change | an unread value counts as data, so the warning is never skipped |
| `saveRecord` | sends the caller's data as it is; the local copy keeps a key the save leaves out and, for clients' notes, every entry it knew plus the sent ones |
| Database (`a0_alk_keep_server_keys`) | keeps a key an update leaves out; clients' notes only gain entries (`notes_union`: stored order, the written copy of an entry with the same id wins); a deliberate cleanup runs after `SET LOCAL alkhoyool.drop_server_keys = 'on'` |

No screen removes a note (NotesField only appends), so the append-only rule changes nothing a person can do; it means a tab with a slim or stale copy — or still running an older app version — can add a note but never drop one.

## Switches

- `feature_flags.record_cache` — the kill switch for the record cache and for loading client options after the first paint. Missing or false = off; switching it off clears the copies devices built from each device's next load. Signed-in users may read this row and `config_cache` (and no other flag).
- `feature_flags.config_cache` — the config copy. Both are on since 2026-10-19 (see Measurements).
- Per device (localStorage, prefixed with the app's namespace): `wassell_record_cache` / `wassell_config_cache` = `'1'` (always on) or `'0'` (always off and cleared); `wassell_paint_deferred` = `''` reads client options before the paint again; `wassell_device_prefetch` = `'0'` turns the pre-render prefetch off.
- A device remembers the last flag value (`wassell_record_cache_flag`, `wassell_config_cache_flag`): the first boot after the flag turns on keeps a copy, the next paints from it.
- Display-only keys back in the login rows (if ever needed): replace `records_boot` with the 20261018234500 definition (three server-only keys). The app works either way — a row that carries the keys is simply "read" — and the trigger's carry-forward and append-only notes stay.

## Debug

`__wasselRecordCache()` (mode, state, verdict, plan, cursor, last sync, writes, errors), `__wasselRecordCacheSync()` (catch up and verify now), `__wasselRecordDigest()` (per model [rows, version sum] in memory), `__wasselConfigCache()`, `__wasselConfigDigest()`. Marks: `wassell:init:cache-plan`, `init:cache-read`, `init:cache-painted`, `init:ready`, `init:paint-later:start`, `init:paint-later`, `init:late-network`, `init:all-records`, `init:config-from-device`, `init:config-verified`, `cache:delta-applied`, `cache:verified`.

## Checks

- Unit: `src/lib/recordCache/__tests__/` (rules, plan / confirm, catch-up, repair races, dirty rows, permission change), `src/lib/configCache/__tests__/`, `src/lib/bootReadiness.test.ts`, `src/lib/afterPageDraw.test.ts`, `src/lib/onDemandModels.test.ts`, `src/lib/matching/clientOptions.test.ts`.
- Database (local PGlite): `node scripts/test-record-cache-database.mjs`, `node scripts/test-boot-records-database.mjs` (display-only keys: the view, carry-forward, append-only notes, the model seen through row security). Live, rolled back, counts only: `scripts/verify-record-cache.sql`, `scripts/verify-boot-records.sql` (saves through the app's own functions keep every key; a save with only a new note keeps every note).
- Unit: `src/lib/recordHydration.test.ts`, `src/lib/bootRecords.test.ts` (`notesUnion`, `displayKeysForSave`, keys = migration), `src/lib/supabaseReadRouting.test.ts` (home page dashboards), `src/pages/Sales/salesReports/load.test.ts`.
- In a signed-in browser tab: `scripts/record-cache-check/browser-check.js` (tampers only with that browser's own IndexedDB copy and reloads; no server writes).
