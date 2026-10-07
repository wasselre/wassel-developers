# High-volume readiness — 7 October 2026

Local candidate on a dedicated `codex/volume-readiness-*` worktree. No production push, deployment, migration, integration activation, or business-data write is authorized by this audit. Independent target: Supabase `bcarvwvdwybriatohjoz`, Vercel `prj_3JCxT3zGMQ1nKh955sobce5A2HAx`.

## Findings and changes

| Path | Finding | Candidate behavior |
| --- | --- | --- |
| Bulk records/configuration | Each full read could independently open 16 parallel keyset lanes; repeated chat refreshes repeated the entire read. Non-UUID keys inherited UUID bounds. | A shared budget allows six bulk page requests at a time; identical in-flight reads share one result. UUID ranges remain disjoint and complete. Session-name keys walk without UUID bounds. Any page failure preserves the previous complete snapshot. |
| Record websocket bursts | Each imported row scanned/copied its model bucket and notified the store separately. | Queue at most 500 rows, flush every 50ms or at that limit, build one id index per touched ordinary model, and commit once per batch. Flush before DELETE to preserve event order. Special-model projections, cache updates, stale checks and translation invalidation remain in place. |
| Focus/reconnect catch-up | Timestamp-only 500-row boundary could repeatedly fetch the same imported rows when an entire transaction shared its timestamp. | Stable `(updated_at,id)` cursor, fixed upper timestamp per sweep, four bounded pages per table, short event-loop yields and five-second continuation for a backlog. Concurrent focus/online refreshes share the same request. Failed pages do not advance their cursor. |
| Native WhatsApp memory | The global subscription accumulated message bodies for every conversation, including unopened threads. Visiting many threads also retained all previously loaded history. | Unopened events update previews without creating thread arrays. Keep 30 inactive visited threads with 50 recent messages each. Visible thread/client-history views pin their loaded history; pending sends are preserved. Release active pins on unmount using reference-counted subscriptions. Cross-channel event dedup is bounded by 2,048 entries and about 1MiB of fingerprint characters. UPDATE acknowledgements do not increment unread counts. |
| Native WhatsApp history | Date-only older-page cursor could skip messages sharing the last message's timestamp. Reactions could be selected as the oldest paging boundary. | Order and cursor by `(date,id)`; request one lookahead row for exact `hasMore`; page size limited to 100. Choose a durable non-reaction message as the older-page boundary. |
| Client call history | Full per-phone history fetched and rendered on each open, every event and every 30-second poll. Component subscribed to the whole app store. | One query across deduplicated normalized phone numbers, 50 displayed calls plus one lookahead, stable `(creation_time,id)` older/newer navigation. Batch realtime refresh notifications over 250ms; prevent overlapping loads and cancel results after a client/page switch. Subscribe only to language. |
| Workflow history | Boot and local writes were capped at 500, but remote realtime inserts could grow the slice indefinitely. | Realtime retains the newest 500 runs; existing on-demand detail reads still reach older database history. |
| API/database region | Repository had no explicit function region. Live Supabase metadata identifies this independent database as `ap-southeast-2` (Sydney). | Pin Vercel API functions to `syd1`, matching this project's database. Static assets remain globally distributed. Production function placement and improvement require deployment verification. |

## Wassel comparison

Source code and Git history were inspected read-only in `C:/Users/rayan/Claude/wassell-claude-code`; no Wassel database, credentials or business data were accessed. Inspected source revisions included `70394242` (route-first chats and workflow-run index), `db053bcb` (local-first thread paint and parallel mirror/reactions), `c9625018`/`0400cfd8` (audited second boot wave), and `a0e2cd38` (narrow selectors and reduced realtime allocations).

Fresh Alkhoyool main already contains the keyset loader, route-first loading, audited deferred heavy models, route splitting, retired full-record localStorage mirror, bounded persistent thread cache, bounded workflow boot history and workflow `started_at` index. The already-deployed client-pagination session handles both main client lists. Another active session owns large dropdown/list surfaces; those files were not edited here.

Wassel's `bom1` setting matches its own database and must not be copied blindly. This candidate uses `syd1` based on the independent project's live metadata, [Vercel's region mapping](https://vercel.com/docs/regions) and [the supported regions configuration](https://vercel.com/docs/project-configuration/vercel-json#regions). This does not move the database or prove low Saudi-user latency; browser reads still travel to the database's current region.

## Database evidence and limits

Read-only metadata/count checks on the bound Alkhoyool project observed 24,692 generic records, 1,293 call logs and zero native `chat_messages`. Existing indexes include `(chat_wid,date DESC)`, call `contact_phone` and `creation_time`, and workflow `started_at DESC`. This verifies installed structure, not authenticated latency under concurrent traffic. No heavy-history live import was performed by this task.

Performance advisors retain inherited warnings: 118 RLS initplan findings, eight multiple-policy findings and eleven duplicate-index findings, alongside informational unused-index/foreign-key items. These require policy-specific review; unused indexes in a newly populated fork are not evidence that they should be removed. Do not alter permissions or drop indexes as a blanket performance cleanup. See [Supabase RLS performance guidance](https://supabase.com/docs/guides/database/postgres/row-level-security#call-functions-with-select).

## ManyChat owner dependency

The separate `codex/fork-context-57c9e6b6` worktree owns the ManyChat mirror and pending migration `20261007120512`. Its read path uses dedicated tables, 60-contact requests, 61-item history lookahead, a compound history cursor/index and a 300ms search debounce. The planned archive has 11,629 contacts, 198,715 messages and 184,419 system events according to that session's board; those counts are not a verified live import.

The inspected mirror UI accumulates contacts/history on manual Load more and on 15-second refreshes. Sustained-session bounds/windowing and overlap prevention in that UI remain an owner dependency, recorded on the shared board. Its existing reservations prevent this session from editing or shipping that area. The full native CRM model store still loads ordinary model records in full; this candidate does not claim constant memory at arbitrary client/call-record scale. Moving core models to server-only paging requires auditing cross-model lookups, search, counts and workflows, as Wassel did before deferring models.

## Verification and review

Regression checks cover complete 24,692-row UUID loads, 2,501 non-UUID keys, a single store commit for 24,692 records, sequence equivalence including stale/special/cache paths, 2,501 identical-timestamp deltas, failures/retries, 11,629 visited/incoming chats, reference-counted subscribers and unread acknowledgements, 121 same-timestamp messages, 1,293 same-timestamp calls and bounded workflow history. Realtime intake checks cover burst timers, queue bounds, deletion order and shutdown.

`volume-readiness-preview.html` is a development-only synthetic preview; it requires no configured database and blocks remote/API requests. Browser QA verified 50 rows per call page, 43 on page 26, older/newer navigation, one refresh for a 100-event burst, client-switch reset/empty state, Arabic/English and mobile width without overflow; no console errors. Screenshot evidence is in the planning folder's `outputs/volume-readiness-20261007`. Production Vite entrypoints exclude this fixture.

Run `powershell -NoProfile -File scripts/verify-session.ps1` for build/API/worker checks, application tests, synthetic database checks, native/isolation/service guards, session-tool checks and both dependency audits. Release requires an explicit user instruction, fresh-main rebase, locked checks, live schema-history reconciliation if another session adds migrations, and exact production deployment/API-version/feature verification. No migration is introduced by this candidate.
