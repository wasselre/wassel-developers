# Projects & Inventory inspection

Reference: Wassel's local `origin/main` at `165f74499656685df81ebf6118fbb958380ac860`; initial Alkhoyool base `610b23747d4f153d77127cc3d63f366f3018fb62`, cleanly rebased onto session-process integration `8caf857`. The owner subsequently requested code-only inspection. Authenticated Wassel screens and live transaction behavior were not verified. No Wassel database, credentials, customer rows, or files were copied.

## Source trace

| Flow | Implementation and evidence | Alkhoyool decision |
| --- | --- | --- |
| Workspace/dashboard | `ProjectsInventoryWorkspace` selects Command Center, Portfolio, Registry, Updates and Raw Admin through profile page permissions. Command Center aggregates demand and available-only inventory. | Replace with Overview, Projects, Units; preserve page gates. |
| Projects | Portfolio resolves `our_projects.project` to authoritative `all_projects`; both routes open `ProjectDetailPage`. Stored unit rollups are maintained by database triggers. | One list of master projects; retain pointer records for existing sales/marketing links without showing a separate portfolio. Derive workspace counts from linked units. |
| Unit browsing | `UnitsInventory` shares pure `projectView`/`unitView` resolvers with drawers, filters, comparison, PDFs and client options. Search normalizes Arabic and unit codes. | Reuse; extend the same table to all projects and simplify columns. |
| Unit details/payment plans | `UnitDrawer` signs private floor plans and displays list price, specifications and grouped payment plans. Unit status editing uses record/field permissions. | Retain details and PDF; move commercial transitions into the guarded transaction workflow. |
| Offers/reservations | Generic RecordForm saves through `record_save`. Models link client, unit and portfolio project. Offers have amount/status/validity; reservations lack commercial expiry/status/agreed price. Source inspection found no unit-level reservation uniqueness constraint or atomic commercial transition in these paths. | Reuse transaction records and sales/client links; add a unit lock, unique active reservation, explicit transitions, separate list/agreed prices and audit trail. |
| Sales follow-up | Sales process config distinguishes offer response, reservation payment, financing and ownership-transfer milestones. Workflows are configuration-driven; presence of a workflow definition does not prove its production activation. | Create internal follow-ups only; do not activate workers, WhatsApp or external actions. Quotation acceptance never records a sale. |
| PDFs/templates | Inventory PDFs use client-side jsPDF/html2canvas; editable customer templates use TipTap documents, bindings, token resolution and a worker document queue. Existing file signing retrieves saved documents. | Reuse local renderer and editable templates. Freeze issued record/template snapshots and retain generated PDFs privately, with recoverable generation failures. |
| History/sharing | Generated PDFs are stored as Files records and linked to transactions. WhatsApp sending uses external APIs and tracked links. | Retain private documents/history and download; keep external sends disabled. |
| External updates | `UpdateOperationsSection` explicitly describes itself as provisional, read-only configuration; it has no execution engine. Separate portal/WhatsApp collection exists outside this workspace. | Exclude sourcing, Registry, external update controls and collection. |

## Verified Alkhoyool configuration

Read-only schema/migration inspection was restricted to project `bcarvwvdwybriatohjoz`. The five core models use `public.records` (`is_hardcoded=false`). Units link directly to the project master; offers/reservations currently link to a portfolio pointer. Unit status mixes construction with availability and lacks Under Offer/Blocked. API and workers are disabled; manual private file access works through the independent foundation. Existing marketing migrations `20261005203731` and `20261005210721` are present live and must not be reapplied.

## Implementation and acceptance

Implemented in `codex/workspace-c759174e`, under `C:/Users/rayan/Claude/alkhoyool-worktrees/workspace-c759174e`. QA port: 5185. No shared-main or other-session files were edited.

### Reused

Existing model records, clients/representatives, permission scopes and field restrictions; project/unit resolvers; unit filters, comparison, payment plans, private file components and signing; RecordForm project/unit editing; TipTap template registry and branded offer/reservation starters; jsPDF/html2canvas document generation. Existing sales follow-up records remain the internal connection; workers and outbound sharing stay disabled.

### Changed

- One Overview/Projects/Units workspace and authoritative project list. Project detail has Overview/Units/Files; global and project units share one table. Project construction/progress/handover remain separate from commercial availability. Legacy portfolio pointers are retained for other modules without exposing a second project workspace.
- Clickable totals, project comparison, list-price inventory value, pending responses and approaching reservation expiry. Under Offer remains open for sale. Construction-era unit status is normalized without interpreting construction as a hold.
- Guarded draft/issue/approve/reject/accept, reservation confirm/cancel/expire, explicit sale and management block/unblock actions. List, offered and agreed prices stay separate. Unit row locking and a unique confirmed-reservation index protect duplicate holds, including array/scalar lookup representations. Optimistic versions reject stale draft edits; ordinary record forms cannot bypass commercial transitions.
- Internal follow-ups begin when offers are issued or reservations confirmed. The inherited sales supersession trigger skips drafts and handles the actual lifecycle transition.
- Arabic/English document snapshots freeze the selected editable template and transaction values. Issued PDF metadata and stored object paths/bytes are protected against replacement/deletion. Failed PDF generation remains visibly pending and can be retried. Inventory exports measure complete table rows before pagination; unit sheets show the unit number and official logo on white.

### Verified locally

- Required `scripts/verify-session.ps1`: isolation/service-client audits, production/API build, 30 application tests, 8 session-process checks, worker typecheck and dependency audits.
- `scripts/test-inventory-db.mjs`: 41 isolated PostgreSQL-compatible PGlite checks using inspected independent Alkhoyool `record_save`, project rollup and follow-up functions. Covers draft/no-hold, stale edits, multiple offers, rejection/acceptance, discount approval, duplicate reservations, cancellation/expiry, sale, management holds, canonical project totals, generic-write prevention, role boundaries and immutable document/file/storage guards.
- Browser walkthrough with synthetic local records: issue/approve an offer; generate/save a PDF; edit a reservation expiry, confirm/cancel; block, reject while blocked, unblock; confirm reservation and record sale; dashboard totals/drill-down; project three tabs; shared units and comparison. Arabic and English checked; 390px mobile dashboard has no outer horizontal overflow.
- Offer and reservation PDFs rendered and visually inspected (default documents each fit one A4 page). Unit sheets and Arabic/English inventory exports checked. Long-name 24-unit exports retain rows and repeat headers/page counts; English fixture 8 pages, Arabic fixture 5 pages. Saved PDFs were retrieved through the local file adapter and rendered from captured bytes.

### Release verification and operating boundaries

- On 2026-10-06 the owner explicitly requested deployment. The Alkhoyool release lock was acquired, fresh main reconciled, and all release checks passed. The migration passed a transactional dry run against PostgreSQL 17 and all installed foundation triggers before application.
- Supabase assigned migration version **20261006043230** (`alkhoyool_inventory_commercial`). The previously unapplied candidate `20261005212132` was renamed locally to match the actual transport history, with SQL unchanged. Existing Marketing migrations were verified live and left untouched. No real inventory business records were present during migration.
- Real PostgreSQL verification now covers the complete offer/reservation/expiry/cancellation/sale/rollup/snapshot chain with every fixture rolled back. An actual two-connection test observed database lock contention: exactly one reservation committed, and the competing confirmation was refused after it waited. Actual Data API cancellation, administrator access, anonymous denial, Storage upload/attachment/private signed retrieval and immutable PDF object/metadata guards passed. All committed disposable fixtures and their storage object were removed afterward.
- `scripts/verify-inventory.sql` and the owner-lock-checked `scripts/inventory-qa/release-check.mjs` reproduce these release checks using independently issued Alkhoyool credentials and a verified Supabase CA. Credentials and tokens are never printed. Deployment SHA, READY state, alias and production smoke evidence are recorded on the shared session board by the release owner.
- Existing database access is approved-administrator-only. The UI honors model/record/field restrictions and preview profiles; broader nonadministrator database authorization has not been enabled.
- Expiry reconciles on inventory refresh (every 60 seconds while visible) and before transaction actions. No background scheduler is enabled. Without a viewer or action, stored status may remain stale until the next reconciliation; expired dates never qualify as active within the workflow.
- Built-in documents are branded starters, with editable templates supported through the existing registry. Business/legal terms require owner review. No real inventory data was invented or imported; synthetic QA records are disposable and never reach remote resources.
- Sales and Marketing branches remain separate. Future releases must reconcile fresh main, other session migrations and the live history under the Alkhoyool release lock. Never reapply already-live marketing migrations. Workers, external actions and automatic collection remain disabled.
