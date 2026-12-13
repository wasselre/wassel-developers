# Brokers, commission, instalments and collections

Owner decision, 2026-11-01: both go in the first build, inside the Sales workspace, on top of the existing reservations and deals. Migrations `20261102200000_brokers_commissions.sql`, `20261102200100_instalments_collections.sql`, `20261102200200_collection_reminders.sql`.

## The Brokers workspace (owner, 2026-11-17)

"Brokers management should be in its own workspace." Since migration `20261117800000_brokers_workspace.sql` broker management is the **«الوسطاء» Brokers** workspace (kind `brokers`, one row of `app_workspace_kinds`, at `/brokers-workspace`, one row under Sales in the menu) with its own roles. Its sections, each opened by its own key: «الدليل» Directory, «التسجيلات» Registrations, «الطلبات» Requests, «البوابة والتفويض» Portal & mandates (links, mandated projects, approved files; [broker-portal.md](broker-portal.md)), «العمولات» Commissions and «القواعد» Rules. `/brokers/<token>` stays the outside broker's public portal. The old Sales links (`/sales-workspace/brokers`, `?brokers-section=…`, `/sales-workspace/commissions`) open the same place there.

**Collections stays in Sales.** It is the buyer's instalments on a reservation: its schedule lives in the deal panel, its owner is the client's owner, and its reminders go to the Sales follow-up queue. Nothing in it belongs to a broker; only commissions do, and they moved.

**Access did not change.** Sixteen new keys under `brokers` (`brokerage.*`, table below) replace the Sales keys `brokers.*` and `commissions.*`, with the same labels and scoped flags, in the same module (`sales_developer`, since a commission comes from a confirmed reservation). Every Sales role that held an old key got a twin role in Brokers (same key, names and order) with the matching new keys at the same scope and the workspace-administration keys that Sales role held; its members joined the twin; a person invited to or removed from Sales is not active in Brokers either; and when the Sales default role held an old key, its twin is the Brokers default. The move is recorded in `app_access_audit` (`workspace_split`). The old keys left the catalogue and the Sales roles. Every database check that still asks for an old key under `sales` (`app_private.can`, `has`, `sees`, `commerce_require`, `sales_client_scope`, `sales_scope_client_ids`, `public.app_user_holds`) is answered from the new key in Brokers through `app_private.permission_moves`, and the browser's `scopeFor` does the same (`src/lib/access/movedKeys.ts`). A role's **team** scope on these keys still means the person's **Sales** team, since those checks look at Sales teams. The broker and commission rules stay stored on the Sales workspace row (`settings->'brokers'`), where the functions read them; Brokers → Rules edits them.

**The twins follow Sales** (migration `20261117900000_brokers_follow_sales.sql`, post-deploy review BW-1). Each twin carries `app_workspace_roles.follows_role_id`: its Sales role with the same key, or, for a role without a key, the same names. Database triggers on the membership tables keep it in step whichever screen or function changes them: given the Sales role, the person gets the twin (and becomes a Brokers member with their Sales status); the Sales role taken away, the twin goes too; removed from, invited to or restored in Sales, the same status in Brokers. Each step is written to `app_access_audit` (`role_follow_add`, `role_follow_remove`, `role_follow_status`). A role made in Brokers by hand, and the default roles, follow nothing. Settings → Workspaces says it under the role: in Sales «من يحمل دور «…» يُمنح أيضاً دور «…» في الوسطاء», in Brokers «يتبع هذا الدور دور «…» في المبيعات» (`public.app_access_role_links`). Brokers has no teams: the twins no longer carry `workspace.teams.manage`, Brokers → Teams says so, and Roles says «الفريق» means the person's Sales team.

Checks: `node scripts/test-brokers-workspace-database.mjs` (PGlite: every person's answer for every old key before and after the file, the twins, the payload, refusals, a replay; then the follow file: a Sales agent added, taken away, removed and restored, and Brokers follows; links; replay).


Every table here is closed to browsers (row security on, no grants). Reads and writes go through the RPCs below, which check the permission, refuse with `WS403`, `WS404`, `WS409` or `WS422`, and write to `app_commerce_log`, which cannot be changed. A refusal starts with a stable code (`payment_over: …`); `src/lib/commerce/errors.ts` words it in Arabic and English.

## Permissions

Each is in `app_permission_catalog`, with both labels, and is changed per role in the workspace's Roles settings. Scoped ones let the role pick own, team or all, and apply the same client scope as Sales (`sales_client_scope`, `sales_scope_client_ids`). An action works only on rows inside the matching view scope.

| Key (Brokers) | Was (Sales) | Scoped | Opens | Seeded to (before 2026-11-17, in Sales) |
| --- | --- | --- | --- | --- |
| `brokerage.directory.view` | `brokers.view` | | The broker directory (page `brokers_directory`) | Manager, Agent, Customer service |
| `brokerage.directory.manage` | `brokers.manage` | | Adding and editing brokers | Manager |
| `brokerage.registrations.view` | `brokers.registrations.view` | Yes | Registrations (page `brokers_registrations`) | Manager all, Agent own, Customer service all |
| `brokerage.registrations.manage` | `brokers.registrations.manage` | | Registering a client, ending a registration | Manager, Agent |
| `brokerage.settings` | `brokers.settings` | | Broker and commission rules (page `brokers_rules`) | Manager |
| `brokerage.commissions.view` | `commissions.view` | Yes | Commissions (page `brokers_commissions`) | Manager all |
| `brokerage.commissions.approve` | `commissions.approve` | | Approving | Manager |
| `brokerage.commissions.pay` | `commissions.pay` | | Marking paid | Manager |
| `brokerage.commissions.cancel` | `commissions.cancel` | | Cancelling an unpaid commission by hand | Manager |
| `brokerage.commissions.review` | `commissions.review` | | Reviewing a commission's basis, which approving waits for (2026-11-02) | Roles holding `commissions.approve` |
| `brokerage.commissions.recovery` | `commissions.recovery` | | Deciding on a paid commission whose deal was cancelled (2026-11-02) | Roles holding `commissions.approve` |
| `brokerage.registrations.review` | `brokers.registrations.review` | | Approving or rejecting registration requests and conflicts (page `brokers_requests`; 2026-11-02, [broker-portal.md](broker-portal.md)) | Roles holding `brokers.settings` |

The Brokers workspace opens (page `brokers_workspace`) for anyone holding one of its sections' keys. Collections keys stay in Sales:

| Key (Sales) | Scoped | Opens | Seeded to |
| --- | --- | --- | --- |
| `collections.view` | Yes | Collections and the schedule in the deal panel (page `sw_collections`) | Manager all, Agent own |
| `collections.schedule` | | Generating or entering a schedule | Manager |
| `collections.record` | | Recording a payment | Manager |
| `collections.void` | | Reversing a payment | Manager |
| `collections.waive` | | Waiving an instalment, and undoing it | Manager |
| `collections.settings` | | Collection rules and reminders | Manager |

The rules panels open from their own tabs for holders of the settings keys, and also appear in Sales settings.

## Brokers and registrations

The directory holds name, company, phone, FAL licence number, status and a default commission percent (empty follows the workspace default). Phone and licence are unique. Staff enter registrations; since 2026-11-02 a broker can also ask for one from the broker portal, and a refused registration can be sent to review. Either way only a person holding `brokers.registrations.review` turns a request into a registration ([broker-portal.md](broker-portal.md)): a view, a click or a request alone never entitles a broker to anything.

A registration ties a broker, a client and a project. Rules, in `app_workspaces.settings->'brokers'`:

| Rule | Default |
| --- | --- |
| `registration_valid_days` | 90 |
| `multiple_brokers`: can a client have more than one broker | false |
| `default_commission_percent` | 2.5 |
| `commission_due`: when a commission may be paid, `title_transfer` or `confirmation` (2026-12-13) | `title_transfer` |

- A registration ends at the end of the last valid day in the workspace's timezone. Expiry is worked out from `expires_at`, never stored.
- With `multiple_brokers` off, a client registered with one broker cannot be registered with another for any project while the first is live.
- Only an active broker takes new registrations. A suspended broker's existing registrations stand, and still earn.
- Agents register their own clients: the client must be inside the caller's `brokers.registrations.view` scope.

## Commissions

Confirming a reservation (trigger on `records`, so every path counts) looks for a registration of that client for that project. It counts when it was live as the reservation was requested or is live now, so a broker does not lose a deal to the days between request and confirmation. With several brokers allowed, the earliest registration earns the one commission.

The commission freezes the deal value (`agreed_price`), the percent and the amount. Later changes to the broker or the rules do not move it.

| Status | Reached by |
| --- | --- |
| pending | Created at confirmation |
| approved | `commissions.approve` |
| paid | `commissions.pay`, once it is due, with the date and a reference or a receipt |
| cancelled | `commissions.cancel` with a reason, or the reservation closing |

- A cancelled or expired reservation cancels a pending or approved commission.
- A paid commission stays paid: the money left. The log records it and the list flags it for review.
- A failed commission step never fails the reservation. It logs a warning and raises the `commission_step_failed` system alert.
- These steps stay off the deal's timeline, because a person can see a deal without holding `commissions.view`. They are in `app_commerce_log`.

The Commissions tab's rows and totals come from one query (`app_commission_list`); filters narrow both.

### The basis review and the recovery decision (2026-11-02)

Migration `20261103400200_broker_review.sql`, Nuzul audit B02 and C02.

- **Basis review.** A pending commission cannot be approved until someone holding `commissions.review` has reviewed its basis (`app_commission_basis` shows the evidence first; `app_commission_review_action('basis_confirm')` records it). The evidence: the registration and its dates, whether it came from a reviewed request, the reservation's number, date, agreed price and signing time, whether the client was registered after the reservation was requested, other brokers' live registrations, and the percent and where it comes from. A correction of the deal value or the percent needs a reason and keeps the original values (`original_deal_value`, `original_percent`); a warning in the evidence also needs a reason. What the reviewer saw is kept on the commission (`basis_review`).
- **Approving and paying** stay separate permissions; who reviewed, who approved and who paid are recorded on the commission and in the log, and shown on each row.
- **A paid commission whose deal is cancelled** stays paid and now waits for a decision by someone holding `commissions.recovery` (`recovery_status = 'needed'`): recover it from the broker, or keep it paid, with a reason. Nothing about the review, the approval or the payment is cleared, and the log keeps every step. The Commissions page shows a banner and a filter for those waiting.

### When a commission is paid (2026-12-13)

Owner decision, 13 Dec 2026 (Sales review point 29), migration `20261213205000_commission_timing.sql`.

- **The moment.** `commission_due` says when: after the title transfer (the default) or after the reservation is confirmed. Each commission keeps the moment it was created with (`due_rule`); changing the setting applies to new ones. When unpaid commissions wait for the old moment, the screen asks whether they follow; the answer starts as no, paid and cancelled ones never change, and the log keeps who, when, both moments and which commissions (`apply_to_unpaid`, owner, 13 Dec 2026). Those that existed when the setting arrived wait for the title transfer.
- **Reviewing and approving** can happen earlier. Paying before the moment is refused (`commission_not_due`), by `app_private.commission_due_at`, the one place it is decided.
- **Proof.** Paying needs a reference or a receipt (`payment_proof`). The receipt is the payer's own upload and never sits on the reservation, because people who see a deal do not all see its commission. Whoever may see the commission may open it (`app_files_follow_commission`).
- **The list** shows the deal's stage, worked out as on the Deals page. It sends statuses only: no bank, amount or date of the financing.

Before a company's release, count its approved, unpaid commissions whose deal is not sold: they start waiting.

## Instalments

This replaces the 2026-10-25 decision in [deals.md](deals.md) that only the payment method is tracked. Once a reservation is confirmed or sold, a person generates a schedule from one of the unit's `payment_plans` rows, or enters one. Amounts are SAR in `numeric(14,2)`. The schedule belongs to the reservation (one per reservation).

Generating (`schedule_preview`) saves nothing: it returns dated rows the person checks, edits and saves. Percentages apply to the deal value. Rounding lands on the last line of each part and of the whole, so the lines add up exactly. Construction instalments run from the first due date at the chosen interval; the handover line takes the handover date; later ones run from it.

Saving (`schedule_save`) needs the version it was opened at (`WS409` otherwise). A line with money on it can move but cannot drop below what was paid, and cannot be removed.

### Status is computed

`app_private.instalment_status` is the only place a status is decided, from the amount, the payments, the due date and the rules. `app_instalments` has no status column.

| Status | When |
| --- | --- |
| waived | A person waived it, whatever was paid |
| paid | Payments reach the amount |
| closed | The reservation was cancelled or expired |
| overdue | Past the due date plus the grace days, even if part paid |
| partly paid | Some paid, not overdue |
| due | Nothing paid, not overdue |

### Payments

A payment records amount, date, method, reference and an optional receipt uploaded to the reservation. More than what is left is refused, as is a future date. The method comes from the rules; a method can require a reference. The same press twice records one payment (`request_id`). A wrong payment is reversed with a reason and stays visible. Schedule and payment steps appear on the deal's timeline by name, without amounts.

Cancelling a reservation closes its schedule: it leaves Collections, nothing counts as overdue, no more payments are taken, and what was paid stays on record (a wrong payment can still be reversed). Refunds stay in the existing refund steps.

### One SQL implementation

`app_private.instalment_lines` gives each line's paid, outstanding and status. `app_private.collection_totals` adds them up. `app_collection_list` and `app_deal_schedule` both use these two, and the browser displays what they return: `src/lib/commerce` contains no arithmetic on money. The editor therefore shows the amount the deal needs, not a running total; the database states the difference when a save does not add up.

Collections rows follow the caller's scope, by project and owner. The owner is the client's owner, else the reservation's agent. Filters narrow the rows and the totals together; the view (all due, overdue, next 30 days) narrows only the rows, so the cards keep the whole picture. Lists are paged with the full count, and nothing is dropped silently.

### Rules

In `app_workspaces.settings->'collections'`:

| Rule | Default |
| --- | --- |
| `grace_days` | 0 |
| `deduct_reservation_fee`: the fee comes off the first lines | true |
| `schedule_must_match_deal`: lines must add up to the deal less the fee | true |
| `default_interval_months` | 3 |
| `reminders_enabled` | true |
| `reminder_days_before`, `reminder_days_after`: up to six numbers each | 3; 1, 7, 14 |
| `payment_methods`: Arabic and English names, and whether a reference is needed | Bank transfer, cheque, card, cash |

## Reminders

A reminder is a task of the catalogue type `instalment_collection_follow_up`, with its own outcomes (promised to pay, says it is paid, no answer, contact later), for the client's owner. It carries a suggested message a person may copy. Nothing is sent to a customer.

`app_private.collection_reminder_tick` is idempotent. For each open line it takes the latest reminder day that has come, once (`app_instalment_reminders`). A line that starts late gets one task, not one per missed day. The engine keeps one open task of the type per client, so several lines share it. A moved due date starts again. A closed reservation cancels its open collection tasks.

**What makes it run.** Only the database tick. The step runs inside `app_ops_tick`, which the `app-ops-tick` job runs every minute where it is scheduled (`docs/level-zero-go-live.md`); scheduling or stopping that job is a reviewed change of its own. Opening Collections no longer creates reminders (`docs/sales/lead-to-keys.md`): `app_collection_reminders_run()` now only reports, and the page shows from `app_collection_reminder_status()` whether the tick is scheduled, when the step last ran and what it made, how many reminders are waiting for it, and when the schedules and payments last changed. Where the tick is not scheduled, no reminder is created, and the page says so.

The type is added to the live catalogue in place, with a version row. It is deliberately in no stage's list: `sales_closed_stage` treats a stage with an empty list as closed, and instalments can outlive the deal's closed stage. It belongs to the Reservation process on the canvas.

## Screens

- **The Brokers workspace** (`src/pages/Brokers/BrokersWorkspace.tsx`, sections in `src/pages/Brokers/sections.ts`): each section shows one part of `src/pages/Sales/Brokers/BrokersPage.tsx` (`only`: directory, registrations, requests, portal, rules) or the Commissions page.
- **«العمولات» Commissions** (`src/pages/Sales/Brokers/CommissionsPage.tsx`, Brokers → Commissions): status cards with totals, filters by project and broker, the actions each person holds.
- **«التحصيل» Collections** (`src/pages/Sales/Collections/CollectionsPage.tsx`): totals, the views, filters by project and owner, recording a payment, a link to the deal.
- **Deal panel** (`DealSchedule.tsx`): the schedule, payments, waivers, and generating or editing it.

All are hidden in the phone simple view, like Deals.

## Checks

- `node scripts/test-commission-timing-database.mjs`: when a commission may be paid, the proof, who opens a receipt, and what release day does to existing ones (also run with the unit tests).
- `node scripts/test-brokers-collections-database.mjs`: PGlite, the real chain and these migrations. Commission creation and cancellation, separate approve and pay, partial payments, overdue and grace, waivers, schedules, scope, totals, reminders, permission refusals with their codes.
- `npx vitest run src/lib/commerce`: page access, wording of refusals, display, the catalogue type in code and migration agreeing, the migrations' codes.
- `brokers-collections-preview.html` (DEV, no backend): every screen on synthetic data, Arabic and English, by role. Its sums are the stand-in's only.
