# Alkhoyool project WhatsApp agent

Local implementation, 6 October 2026. This work does not activate the connection, make model/provider calls, apply a live migration, or deploy a worker/app.

Subsequent integration status: the owner-supplied number is now `+966539488231`, primary Android registration was verified, and the connection/agent handoff is integrated into the WhatsApp fork. A read-only live Alkhoyool migration check confirms the two feature versions remain unapplied. The earlier verification counts and missing-phone notes below describe the original handoff; [current Chats integration and release boundaries](../whatsapp-chats.md) supersedes them.

## What was rebuilt

See [source audit](agent-source-audit.md) for the three Wassel paths, precise Git revisions and observed weaknesses. The sustained September/October tool-using brain is the baseline; the archived internal AI page and two-reply basic bot are not the product baseline.

Retained: Arabic/English consultation, search-first qualification, narrow result facets, matching all wishes against the same available unit, separate saved preference profiles, unit-code lookup, bounded result pages, repeated-project rules, colleague questions/answer relay, visits/handoff, numeric/style checks, one rewrite, bounded tools/time and auditable tool traces.

Rebuilt: an Alkhoyool-only prompt, explicit manager-approved project registry, bounded catalog, 14 declared tools without SQL or outside property sourcing, fenced debounced jobs, one atomic plan commit, ordered private-file/project/reply outbox, human pause, approval/version checks at dispatch, uncertain-send recovery and checked client/manager review. No Wassel accounts, environment files, project IDs, contacts or production business data were copied. The legacy private bucket slug `wassel-files` identifies storage in the independently bound Alkhoyool Supabase project; it is not a connection to Wassel storage.

The agent's catalog searches are optional tools for answering customer requests. No human call completion, preference editing or outcome requires Project Finder or inventory matching. The existing Sales lifecycle remains authoritative for task completion, booking/confirmation, no-show recovery, offers, payments, financing, transfer and closure. The assistant only requests a visit with exact customer evidence and Riyadh time, and proposes changes to one known preference profile for review. It never invents a confirmed appointment or rewrites ownership, campaign attribution or commercial state.

## Operator experience

- Managers: Sales Overview → Configure & review the WhatsApp project assistant. Administrators can also use Settings → WhatsApp → Project assistant.
- Agents: client record → AI tab → Project assistant / team review. Answer the assistant's factual question, inspect a visit or preference proposal, or pause/resume the conversation. Every RPC independently checks access to that client. Existing timeline and original WhatsApp/call panels remain intact.
- Project knowledge: explicitly select allowed company projects; approve customer FAQ/payment/handover/plan notes and up to four own private project files. Names/units alone do not automatically approve a project. Prices, availability and recorded component quantities are taken from current inventory, not a marketing sentence. An ambiguous name returns all matches; the model is instructed to clarify.
- Questions remain pending until a rep answers. An answer is consumed only after its reply receives a provider receipt. A paused/closed automation conversation does not restart merely because an answer arrived.
- Preference and visit review does not apply those changes. Use the client's normal Preferences/Sales workflow, then mark the review handled. That preserves existing validation, allocation, ownership and appointment triggers.
- Delivery exceptions: inspect the original conversation. A manager supplies a review note and stops the package, pausing the assistant. This records the previous state; it neither invents delivery nor resends anything. Explicit resume permits only future customer messages and opens a new turn window.

## Execution and recovery

`api/webhook/waha.ts` persists chat history and runs existing intake/reply reconciliation first, then awaits the new durable event RPC. Failures return retryable status; message/event keys provide dedupe, including webhook retries after partial writes. Distinct inbound messages in the same provider second still update the conversation version and debounce into one pending job. Older out-of-order messages remain in history but do not reopen generation.

The prepared worker module exposes `runAlkhoyoolWhatsAppWorker(serviceClient, abortSignal)` and independent model/delivery lanes. It has no startup registration or armed timer in this build. It is intended for a dedicated independently provisioned process after activation review, using the tagged service-client factory. Do not enable or launch the inherited general Wassel worker as a shortcut. Module imports remain inert and all flags are off.

The worker claims one job with a random lease token. `/api/whatsapp/agent-turn` accepts only a persisted claim or one delivery action, with a new independent 32-byte-minimum `ALK_WHATSAPP_AGENT_SECRET`. The old source shared-secret header and arbitrary simulation payloads are rejected. `/api/whatsapp/basic-reply` is an enqueue-only compatibility entry; the webhook no longer invokes a generic responder. All API entries retain repository isolation wrappers.

Model tools only read the approved snapshot or stage a plan. Commit checks the conversation, policy and client versions, current approved project/unit revisions and claim token. One database transaction stores turn memory, review items, audit plan and outbox. Retrying the same committed token returns the existing result. Per-conversation advisory locks, partial unique indexes and claim fencing coordinate competing workers. Lock order is conversation → job/outbox/review where paths overlap.

Delivery rechecks policy, matching registered company identity, human pause, current inventory, project approval and each private file. Package items are ordered. Provider receipts are persisted before ancillary chat/Sales mirroring. A timeout after dispatch becomes uncertain, blocks automated delivery for that chat and requires review; this is not a claim of exactly-once delivery across WAHA and Postgres. A known receipt can reconcile a late success without a second send. A chat-mirror failure retains the receipt and surfaces an exception. Changed prepared inventory/material cancels the package and surfaces review. Replies never assert that a staged package or requested appointment is already delivered/confirmed.

Defaults: eight-second inbound debounce with a sixty-second burst ceiling, 120-second model lease, 90-second delivery lease, seven tool rounds / 85-second model deadline, 40 recent session messages, eight linked calls, 20 turns per explicitly resumed conversation window. Draft working hours are Sunday–Thursday 09:00–18:00 Riyadh; reply mode starts off with outside-hours as the proposed schedule. These are reviewed defaults, not inherited business obligations. Failed generation jobs appear in the review feed and never automatically repeat a model turn after an uncertain API result. Managers/operators inspect them; new customer input can create fresh work.

## Independent activation / integration configuration

Recorded bindings: Supabase `bcarvwvdwybriatohjoz`; Vercel `prj_3JCxT3zGMQ1nKh955sobce5A2HAx`; own app `https://alkhoyool-os-wassel1.vercel.app`. Reverify them at release. Local pending migrations:

1. `20261006060242_alkhoyool_whatsapp_connection_structure.sql` (earlier connection build).
2. `20261006062607_alkhoyool_whatsapp_project_agent.sql` (this rebuild).

No live migration history was queried or changed here. Before a release, rebase to fresh main, reconcile live history under the cooperative release lock, and apply only reviewed missing Alkhoyool migrations. Do not reapply another session's foundation/marketing/Sales migrations. The agent adds its own RLS tables/private checked functions and does not replace the shared Sales tables or RPCs.

Activation still needs the company number, verified pairing of that exact number on the own sales session, approved company projects/customer material, an explicitly chosen model and new server-only `ALK_WHATSAPP_ANTHROPIC_KEY`, independent worker secret and provisioning, reviewed narrow API/provider/gateway capabilities, and an explicitly enabled database runtime gate. Model selection is deliberately null. Browser settings save a policy draft and cannot enable that runtime gate. The paired registry, own WhatsApp configuration, agent flags, repository isolation and database policy must all agree. Do not broadly enable source integrations to make one path work. Shared API routing/policy files are owned by the Maqsam session; this work does not modify or bypass them.

Register the dedicated worker hook only after that review. First use exact-country-code test phones, exercise the independent database and gateway, evaluate real-model replies against approved ground truth, verify human echo identification/media and ambiguous delivery recovery, then consider wider scope. No new deployment or activation was authorized in this request.

## Evidence and remaining boundaries

- New agent tests: 24 deterministic tool/model-loop tests with injected responses, no paid provider calls.
- New database scenarios: 26 tests execute the actual connection/Sales/agent migrations in a local PGlite database with synthetic users, clients, calls, inventory and files. They test grants, ownership scopes, approvals, duplicate/burst intake, same-second messages, stale leases/claims/units/client data, human takeover, atomic outbox/retry behavior, questions/relay, visit/preference review, caps, opt-out and recovery.
- PGlite serializes statements. Submitted simultaneous promises test dedupe convergence; truly competing PostgreSQL sessions, provider acceptance/timeouts and live end-to-end behavior remain activation checks. Advisory locks/index/fencing are implemented, not asserted as a verified live concurrency result.
- Reply guards ground numbers and actions but cannot prove all qualitative claims or sales quality. No real-model persuasive/accuracy benchmark was run. Raw plan vision/maps, generated public unit links and automatic commercial actions are outside this build. Untranscribed audio hands off; persisted transcripts and linked Maqsam summaries are included when available.
- Current history is bounded; older original history remains in the CRM. Reviewed answers and sent-project/asked-question memory persist. No new universal long-history AI summary or deep service-quality evaluator is claimed.
- Manager feed shows up to 100 recent review/conversation records and 50 job/delivery exceptions; the client AI tab queries that client before limiting. The saved job plan contains tool traces and guard/usage information for restricted operational audit.

Run:

```powershell
powershell -NoProfile -File scripts/verify-session.ps1
node scripts/test-whatsapp-agent-database.mjs
node scripts/test-whatsapp-database.mjs
npm run test:sales:db
```

Screenshots use the real settings component, official local logo/fonts/palette, and explicitly synthetic preview data. Arabic desktop and English 390px mobile were inspected; policy selection and preview-only save were exercised. No hosted save or activation is implied.

![Arabic desktop settings](screenshots/agent-settings-ar-desktop.jpg)
![English mobile settings](screenshots/agent-settings-en-mobile.jpg)

Final local verification passed: production build, API and worker typechecks, 83 application tests (including the 24 new agent tests), eight session-tool checks, isolation/service-client audits and both dependency audits (zero findings). The additional database runs passed: 26 agent, eight connection and 33 existing Sales scenarios. Known existing Vite chunk-size/dynamic-import warnings remain. Screenshots and preview-only draft interactions were verified; no authenticated hosted save, paid model call, live WhatsApp delivery or production deployment was performed.

Rebased onto fresh `origin/main` at `cce9eb9`, preserving the other session's property/legal fields and component-quantity changes. Tool responses show up to six candidate projects or thirty matching units with actual totals/facets; a requested unit code can narrow that catalog, and recorded component quantities are retained as facts. No private legal registers are exposed automatically.
