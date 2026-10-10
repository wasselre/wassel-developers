# Alkhoyool Sales — local implementation

Worktree: `C:/Users/rayan/Claude/alkhoyool-worktrees/build-studio`. Branch: `codex/build-studio`. Started from `610b237`; rebased cleanly onto `8caf857c521364be40a7eeb14cccae02df119fd6` before handoff. Port **5184** belongs to this session. Marketing's router file and port 5183 are untouched; Inventory owns commercial transaction design.

## Implemented

My Work separates first contact, customer replies, missed-call callbacks, overdue/due work, waiting conversations and appointments/no-shows. Clients reuses the existing cockpit, history, preferences, lifecycle and next-action views, including clients an agent is currently covering. Sales Overview provides record drill-ins, daily allocations, overflow, first-contact backlog, callbacks, reply work, unanswered conversations, overdue work, clients lacking an action, assignment exceptions and pipeline counts. Settings controls explicit sales membership, availability, project teams, signal mappings, daily limits and selected timing targets.

The guided flow is briefing → outreach → preferences → outcome. It retains the Wassel outcome catalog and validation, original history access and preference autosave; changes flush before completion. Matching, inventory requirements and inherited geography IDs are removed from this flow. Project/unit information remains optional. AI briefing failures and unavailable history are explicit. The supplied operating-model image was absent; the written model and official branding assets were used.

The authoritative completion/lifecycle path is the checked database RPC and record triggers in `supabase/sales-engine.sql`, generated into **20261005211355_alkhoyool_sales_operating_model.sql**. It validates outcomes/evidence, advances stages, cancels obsolete tasks, records reverse call evidence and creates subsequent work atomically. Browser sales workflows and competing inherited sales triggers are superseded. Historical rows and outcome labels remain. Legacy campaign-batch no-answer work goes to WhatsApp rather than a second campaign call. See [source audit](source-audit.md) for the pinned Wassel execution paths and corrected previews.

## Routing and proposed exception defaults

| Case | Implemented default |
| --- | --- |
| Ordinary routing | Existing owner when project is unchanged and capacity remains; project team; any available agent; least loaded when everyone is full. Stable tie: ascending user UUID. |
| Capacity | Default 40 per agent, editable. Completed tasks count. Allocation ledger has one row per task. Intake and allocation share transaction locks, with an immutable event ledger for provider retries. |
| Working day | Asia/Riyadh date of the task's initial due time. Rescheduling retains the original accounting day; updates/replayed events do not consume another slot. Delayed historical intake consequently retains its original due day. |
| Ownership and coverage | Temporary coverage never transfers the permanent owner. A changed main project reroutes the next new allocation; later unchanged-project work again prefers the permanent owner. Managers may deliberately transfer ownership. Existing allocated tasks retain their worker/date when interest changes. |
| Answered inbound coverage | Actual answering agent works the initial activity and records its outcome. If already allocated, its original ledger slot remains; the record exposes the covering worker and original allocation agent separately. An answered call alone does not invent a human outcome. |
| No available agents | Visible unassigned task/manager exception. Manager can retry unassigned work after staffing changes, retaining its accounting day and single slot. |
| Unknown/conflicting project | Default: route to any available agent while keeping interest visibly unresolved. Alternative: manager queue. Conflicting form/campaign/ad signals never silently choose a project. Explicit recorded interest wins by deliberate edit. Canonical project identity is `all_projects`; portfolio aliases normalize to it. |
| Cancellation | Allocations continue counting by default. Managers can opt to exclude cancelled tasks; completed tasks always count. |
| Manual client | Creator chooses call, WhatsApp, scheduled call or no task, plus explicit project interest. Selected work routes normally; record-only entry remains owned by its creating agent. Duplicate phone creation is rejected in favor of the existing record. |
| Returning customer | WhatsApp creates/reactivates answer work even after a closed deal or retirement. Retirement is lifted; prior reason/date and deal stage remain until a new human outcome. |
| WhatsApp waiting | Human actual send or explicit already-sent attestation. Default 24h first checkpoint, second attempt and day-5 escalation. Scheduling alone does not prove delivery; bot/bulk messages do not arm human waiting. |
| Appointments | Day-before and same-day confirmation; changed dates retire old confirmation work. Configurable no-show grace (default 24h); recovery and after-visit work follow the source lifecycle. |
| Imported tasks | Preserve history and assignees. Bootstrap allocation rows from stored allocation day, otherwise scheduled/creation date; label those `legacy_estimated`. Unsupported external-sourcing work remains for deliberate manager review/cancellation. |

Level Zero update (Phase 3, `20261010014300`, not applied): routing uses the roles of each follow-up's own task type; live-response work (new-lead booking calls, missed-call callbacks) goes to whoever is on shift; planned work is moved into the assignee's next covered period (original due kept on the task); absent people's tasks go to their cover; the working day uses the workspace timezone; retrying unassigned work keeps the task's own due time. Outcome delays, caps and supersede rules are now the live, editable catalog, and the timings moved to Settings → Workspaces → Sales. See [Level Zero](../level-zero.md).

Level Zero update (Phase 4, `20261010023419`, not applied): the evening introduction call is a live-response type (whoever is on shift in the sales period, the owner first); sequence steps and appointment reminders are planned work for the owner; the no-show grace is `no_show_grace_minutes` (120; `no_show_hours` is kept but unused); the same-day confirmation call is replaced by a WhatsApp reminder task at 09:00 on the day (switchable); reservation confirmation, discounts below the list price and refund approval need the new `reservations.confirm` permission. See [Level Zero](../level-zero.md#phase-4--the-sales-journey).

Level Zero update (Phase 5, `20261010033907`, not applied): escalation notifications (backup warnings, late replies, overdue notices) are only logged until the owner switches escalations to live; overdue notices are capped per tick (`overdue_max_per_tick`) and switchable (`overdue_notify_enabled`); weekly `quality_review` tasks go to supervisors and never count as a client's next action. See [Level Zero](../level-zero.md#phase-5--monitoring-quality-and-proof).

These defaults are proposals where the brief left exceptions open. Availability, capacity, unknown-project behavior, cancelled accounting, hot-lead target, WhatsApp checkpoints, no-show grace and after-visit attempt cap are editable. Other outcome delays use the shipped, versioned source catalog; the former browser-only preview overrides do not change execution.

## Commercial integration contract

Inventory's local migration **20261005212132_alkhoyool_inventory_commercial.sql** establishes commercial safeguards. Sales reads its records and responds to `offer_status` entering `sent/accepted/signed` and `reservation_status` entering `confirmed`; draft/pending insertion does not imply issuance/payment. Reconcile both migrations and transaction permissions before release. Sales neither edits the Inventory session nor reapplies its migration. Issue status is an internal business record, not proof of WhatsApp delivery. Financial/document generation controls stay with Inventory.

## Configuration versus live behavior at the original handoff

The table below records the original local handoff. For the subsequently authorized release, see [release verification](release.md) and the shared session board's deployment evidence.

| Layer | Current evidence |
| --- | --- |
| Local implementation | SQL engine tested in embedded PostgreSQL with synthetic data; real React components checked in Chrome at desktop/mobile sizes. |
| Integration adapters | Maqsam mirror uses the atomic intake boundary; WhatsApp webhook uses stable message events and human-send waiting; gated form/campaign intake and scheduler adapters are prepared. Calling opens the approved Maqsam softphone through `tel:` and retains copy-number fallback. No remote click-to-call behavior is claimed. |
| Shared database | Read-only audit only. Latest observed migrations include Marketing workspace/integrity through `20261005210721`; Sales migration is **not applied**. The live trigger names were checked for the selective retirement list. |
| Production/external services | **Not deployed, activated or verified.** WhatsApp sending, Maqsam provider access, AI briefing generation and scheduled sweep need independent Alkhoyool configuration and a reviewed capability change. Workers remain disabled. |

Setup requires active `public.users` linked to Auth, explicit Sales memberships, profile page/model grants aligned with those roles, project records and mapping review. Membership/RLS and checked writes enforce ownership/coverage; frontend grants additionally control visibility. Do not copy credentials or source-company data. `/api/sales/intake` requires `ALK_SALES_INTAKE_SECRET`; `/api/sales/sweep` requires `CRON_SECRET`. Both also remain blocked by isolation. The AI briefing endpoint remains gated; no WhatsApp AI agent is included.

At release, use the repository release lock, fresh remote main and live migration history. Resolve the already-applied Marketing migrations and the pending Inventory contract before applying a reviewed set. Smoke-test independent database sessions under concurrent intake, provider callbacks, scheduler timing, role boundaries and production UI. Local embedded PostgreSQL serializes submitted requests; it does **not** demonstrate independent-session lock contention or compatibility with every live inherited trigger.

## Validation and screenshots

`npm run test:sales:db` passes **33 scenarios**, exercising the actual generated migration: routing tiers, stable ties, owner/coverage continuity, completed accounting, duplicate/simultaneous submissions, calls, returning/retired WhatsApp clients, manual choices, outcome requirements, evidence, appointments/no-shows/visits, commercial issuance, financing/transfer, and database authorization/identity boundaries.

`node scripts/test-sales-ui.mjs` checks synthetic queue filtering, metric drill-in, settings, preferences/outcomes without Finder, the client cockpit, Arabic/English, and no page-wide horizontal overflow at 390px. Screenshots render real components; fixture writes and integrations are disabled. `sales-preview.html` is development-only and is not a production build entry.

- [My Work desktop](screenshots/my-work-desktop.png), [mobile](screenshots/my-work-mobile.png), [English](screenshots/my-work-english.png)
- [Sales Overview](screenshots/overview-desktop.png), [mobile](screenshots/overview-mobile.png)
- [Sales Settings](screenshots/settings-desktop.png), [mobile](screenshots/settings-mobile.png)
- [Guided preferences](screenshots/guided-preferences-desktop.png), [outcome](screenshots/guided-outcome-desktop.png)
- [Client record](screenshots/client-desktop.png), [UI validation metadata](screenshots/validation.json)

`scripts/verify-session.ps1` passed: production build, API and worker typechecks, **26 application tests**, **8 session-tool tests**, isolation/service-client checks, and root/worker dependency audits (**zero reported vulnerabilities**). Vite reports existing large-chunk/dynamic-import warnings; the build succeeds. Final visual QA also checks that empty preferences do not display unresolved imported geography defaults; saved choices remain intact. No publication or release lock has been requested.
