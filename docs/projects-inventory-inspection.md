# Projects & Inventory inspection

Reference: Wassel's local `origin/main` at `165f74499656685df81ebf6118fbb958380ac860`; Alkhoyool base `610b23747d4f153d77127cc3d63f366f3018fb62`. The owner subsequently requested code-only inspection. Authenticated Wassel screens and live transaction behavior were not verified. No Wassel database, credentials, customer rows, or files were copied.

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

Keep the independent foundation administrator boundary and existing UI record/field permissions. Add only local migration files; applying them, pushing or deploying requires the owner's explicit release request and the shared lock. Exercise status precedence, drafts, discount approval, expiry/rejection, cancellation, sale, management holds, immutable documents and duplicate reservations in isolated fixtures. Local verification is not evidence that a migration or deployment is live.
