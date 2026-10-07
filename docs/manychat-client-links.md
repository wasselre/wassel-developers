# ManyChat conversations linked to CRM clients

Local candidate, not applied or deployed. Independent Alkhoyool resources only.

The live read-only audit on 2026-10-07 found 11,097 unique phone matches across
11,629 imported contacts and 11,257 existing clients. There were 532 unmatched
contacts, 160 clients without a matching conversation, and no ambiguous matches.
Recheck these counts at release; the inventory can change.

`alkhoyool_manychat_client_links` stores the source account/contact identity,
CRM client record ID, matched full phone, method and timestamp. The source
profile/messages and client business fields remain unchanged. Phone matching
strips punctuation, recognizes Arabic digits and Saudi local forms, preserves
international numbers, and never uses names or suffix matching. Multiple source
phone values that match different clients and duplicate client phones are skipped.
One source contact maps to one client; several source contacts may share a client.

Migration `20261007154008_alkhoyool_manychat_client_links.sql` creates the table,
client-record guard, full-phone normalizer and idempotent initial backfill.
Source refreshes do not erase links. Client deletion removes its link rows only;
the archived contacts/messages remain. New imports are not automatically linked
by a worker; a future approved reconciliation can reuse the backfill query.

Client profiles → Activity → WhatsApp now have Current number and Unified number
tabs. The unified view reads only linked contacts for that client, with 60-row
contact/message pages, source media, saved tags and fields. A client switch
remounts the panel; a source-contact link is rechecked before each history read.
The global inbox and reply-owner files are untouched.

Permissions remain aligned with the existing foundation: approved administrator
read only, anonymous/other authenticated users denied, server insert/update,
no browser writes. No sending, collector activation, operational ingest or sales
automation is introduced.

Validation:

- `node scripts/manychat-client-links/database-checks.mjs`
- `npm test -- src/lib/manychatClientLinks/client.test.ts`
- full `scripts/verify-session.ps1` and synthetic browser client-switch/paging QA

Local verification on 2026-10-07 passed: 450 app tests across 71 files, 11
client-link database checks, full build/API typecheck, worker typecheck, session
checks, isolation audits and both dependency audits (zero vulnerabilities).
Browser checks covered client isolation, older-message paging, unmatched clients,
Arabic/English labels, saved fields/tags and mobile width. Synthetic preview:
`http://127.0.0.1:5226/manychat-client-links-preview.html`.
Production links and embedded PostgREST reads still require release verification.

At release, hold the session lock, reconcile live migration history and fresh
main, verify final unique-phone counts, apply only this migration once, verify
link counts and permissions, deploy the reviewed UI, and verify the client profile
against the production SHA. No production action in this local candidate.

The bound release helper `scripts/manychat-client-links/release.mjs` supports
`--dry-run` (transaction rolled back), `--apply` (SQL plus exact CLI-created
history version committed together), and `--verify` (schema/inventory checks).
Each mode requires this session's release lock, a clean committed worktree,
independent target bindings and reconciled migration history. It rejects a changed
matching inventory for review rather than silently altering the reviewed set.
