# WhatsApp and Chats local integration — 6 October 2026

The owner subsequently requested deployment. See [release and installed migration versions](whatsapp/release-20261006.md) for the current state; the preparation audit below records the local handoff before that release.

Prepared in `codex/whatsapp-fork-96219bde`, sibling worktree `alkhoyool-worktrees/whatsapp-fork-96219bde`, reserved port 5190. Based on freshly fetched `origin/main` at `7318fb1`. The owner approved transferring the completed original handoff's reservations and integrating its three commits through `753be9a`; its checkout and server were not changed. No production push, migration or external activation was performed.

## Source audit: retained, adapted, gaps

The relevant source is Wassel's `09ba2512e95a7e5caa9a95c2fde6b15a7f42c59f`, recorded in provenance, rather than the older working HEADs (`167f4b2` and `4a6cdc0`). Read source documentation and Git objects without accessing Wassel production, credentials or business rows. See the detailed [agent source audit](whatsapp/agent-source-audit.md) and [connection structure](whatsapp/structure.md).

| Area | Retained | Alkhoyool adaptation |
| --- | --- | --- |
| Connection | WAHA GOWS, linked-device session, signed inbound webhook, mirrored history/media, retry/deduplication structure | Independent Sales session and exact company-phone checks; own connection registry, provider keys and storage |
| Chats | Conversation list, client linking, history, media/attachments, templates, local drafts, preferences, task strip, visits and appointments | Registered phone visible; inactive transport explicit; manual reply drafting available without the old AI takeover switch |
| Completion | Existing outcome vocabulary, required fields, waiting versus replied states and lifecycle | Both Chats outcome dialogs use `completeFollowUp`; no separate browser pipeline transitions; checked saves and queued/conflicting outcomes remain explicit |
| Manual intake | Shared client phone/history and choice of first contact | Select call, WhatsApp or record-only before the checked client insert. The existing Sales database creates/routes the initial task once; browser no longer creates and cancels competing initial tasks |
| Agent | Detailed context, multi-round tool use, debounce, grounding, escalation and human handoff | Alkhoyool-only catalog, current units, budget/room/floor/type facets, bounded search, no external sourcing or autonomous appointment/closure promises |
| Agent controls | Reviewable job/activity and human decisions | New project-agent review drawer; legacy `ai_managed` badges and switches no longer imply that the new worker is active |
| Project interest | Useful preferences and original campaign evidence | Main project editable through the shared authorized control, original campaign separate, unresolved choice explicit |
| Calls | Interaction direction and historical call outcomes | Shared Alkhoyool Maqsam button, including current main's external-dialer fallback; no mobile `tel:` substitution |
| Access | Existing Sales ownership/coverage RLS and checked-save permissions | Provider history/list/media requests check caller-scoped database visibility before gateway reads; unknown files and conversations fail closed |

Project Finder, mandatory property matching, advertiser notifications and source property-portal workflow buttons were removed from the conversation workflow. Browsing Alkhoyool projects/units remains optional. Existing completed records, outcome labels, historical suggestions and linked appointments were not rewritten or deleted.

Existing gaps affecting activation: provider endpoints had used an account-wide gateway key after login without consistently checking visible conversations; this fork adds caller-scoped checks. Manual capture omitted the database-required `initial_action` and created tasks in the browser afterward; fixed here. The old AI controls could hide human composition while the new agent was inactive; replaced here. Independent model-quality evaluation and true production gateway/restart evidence remain unverified.

## What is prepared

- Own connection Settings with number `+966539488231` as the initial Sales draft; additional lines do not inherit that number accidentally.
- Desktop split Chats and mobile conversation/actions sheet, Arabic and English, official logo/fonts/palette inherited from Alkhoyool.
- Human draft storage while messaging is inactive; provider refresh, scheduled sends and Send controls remain disabled. No fake outgoing messages.
- Outcome recording uses the shared completion helper and database progression. Required callback time is still enforced; Riyadh times are converted to an explicit UTC offset for logged interactions. Pending offline saves do not claim that reminders fired or a conversation closed.
- Logged interactions validate before cancellation/creation, stop on conflicting or queued saves, and reuse one task ID across partial-save retries.
- Optional client agent review reports missing backend configuration clearly; it does not render synthetic job success as live activity.

## Verification

`scripts/verify-session.ps1` passes the application/API build, isolation and service-client audits, **148 tests in 26 files**, 8 session tests, worker typecheck and both dependency audits (zero vulnerabilities). New feature tests cover caller JWT/registered-session enforcement, visibility pagination, denied conversation/media access, server rejection of group/channel sends, readiness boundaries and logged-interaction validation/conflicts/queued saves/retries.

Additional checks passed using synthetic local PGlite databases:

| Command | Result |
| --- | --- |
| `node scripts/test-whatsapp-database.mjs` | 8 connection registry scenarios |
| `node scripts/test-whatsapp-agent-database.mjs` | 26 project-agent scenarios |
| `node scripts/test-sales-database.mjs` | 33 sales scenarios |
| `node --test scripts/test-whatsapp-cloud-phone.mjs` | 10 phone/gateway isolation cases |
| `node scripts/check-whatsapp-cloud-phone.mjs` | Registered exact number and disabled gateway configuration validated |

Sales cases include project routing, owner continuity, changed-project/overflow routing, everyone full, completed allocations, duplicate events, answered/missed calls, returning closed WhatsApp clients, manual intake, outcomes, appointments/no-show and access boundaries. Agent cases cover catalog restriction, current inventory and factual grounding, preferences/call context, human handoff, duplicate jobs, uncertain sends and private access. PGlite serializes execution: independent Postgres transaction contention and actual live agent/user/provider behavior are still activation checks.

Browser QA used the actual components with a DEV-only synthetic fixture at `/whatsapp-chats-preview.html`. Verified desktop Arabic and mobile English at 390 × 844, client-action sheet, Maqsam links, manual first-action selection, callback required-field validation, draft persistence after reload, disabled send/schedule and honest agent-backend failure. No customer message, provider action or external call was made. Screenshots contain synthetic customer identities:

- [Desktop Arabic conversation](whatsapp/screenshots/chats-desktop-ar.jpg)
- [Connection settings with the registered business phone](whatsapp/screenshots/setup-registered-phone-ar.jpg)
- [Mobile English conversation](whatsapp/screenshots/chats-mobile-en.jpg)
- [Manual intake and first action](whatsapp/screenshots/chats-manual-intake-en.jpg)
- [Callback required-field validation](whatsapp/screenshots/chats-callback-validation.jpg)
- [Agent backend unavailable state](whatsapp/screenshots/chats-agent-review-unavailable.jpg)

Reproduce with `npm run dev -- --port 5190 --strictPort` after reserving that port through the session tool. The fixture does not ship as an enabled production route, access source credentials or write business records.

## Local versus configured versus verified live

| Layer | State |
| --- | --- |
| Local implementation | Connection, project agent and Chats integrated; tests and synthetic browser QA passed |
| Primary Android phone | Earlier setup evidence confirms official WhatsApp Business registered on dedicated DuoPlus `x0My7`, own DataImpulse proxy, exact number above; subsequently powered off. This turn did not restart or reverify it |
| Live Alkhoyool database | Read-only project and migration checks confirmed the bound independent project; WhatsApp versions `20261006060242` and `20261006062607` are absent |
| CRM gateway | Hosting/billing, domain, immutable image, keys and linked-device pairing still pending. Android registration does not connect the CRM |
| Sending, inbound, schedules, agent | Configuration flags remain off; no live messaging, worker inference, scheduled job, call or deployment verified |

Next release must take the Alkhoyool release lock, fetch/rebase, recheck the live migration ledger and apply only the reviewed missing feature migrations. Do not reapply other sessions' migrations. Provision the independent WAHA gateway using the [structure runbook](whatsapp/structure.md); `infra/whatsapp-cloud-phone` remains a preparation/checking template, not a second deployed service. Pair it from the registered Business app and require exact `me.id` phone match. Independently configure model credentials and explicitly review capability enablement, then verify deliberate inbound/outbound, media, duplication, recovery and human takeover before claiming live readiness.
