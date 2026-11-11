# Wallet database

This is the database contract for prepaid wallet billing. It supplements `docs/ai-billing.md`. The existing AI postpaid path remains the default and is unchanged in `ai_postpaid` mode, apart from the optional plan-entitlement gate at the start of `app_ai_reserve`.

No company is switched to wallet mode by these migrations. `app_wallet.subscriptions_enabled` and `app_wallet.storage_block_uploads` are false. The HTTP capability is separately switched off.

## Migrations and money

The migration chain is `20261112100000_wallet_core.sql` through `20261112100007_wallet_permissions.sql` in numeric order. Later editions, WhatsApp and calling migrations may supply entitlements and more subscription items; wallet migrations do not depend on a higher-range file.

Money and prices use numeric values with four decimal places in the ledger, wallet and meters. People-facing summaries and statements round to the halala (two decimals). Payment net, VAT and gross amounts are exact to the halala so they can be compared with the provider's integer halalas. Months and renewal dates use `Asia/Riyadh`.

Every charge, credit, meter, activation and renewal has an idempotency reference. Repeating one returns its original outcome without moving money again. `app_wallet_ledger` has `UNIQUE (kind, ref)`, is append-only, and refuses UPDATE, DELETE and TRUNCATE. Hold rows are zero-value ledger events; actual settlement writes a separate debit. Main-pocket ledger amounts must sum to `app_wallet.balance_sar`. Included-pocket amounts are accounted separately.

All wallet tables have row security enabled and no authenticated read policies. Raw tables and money-changing functions are service-role only. People use the permission-checked RPCs below. Functions are `SECURITY DEFINER` with an explicit search path, and their execute privileges are revoked from PUBLIC, anon and authenticated unless stated otherwise.

## Core tables and available balance

- `app_wallet`: one row, with main and included balances, generic holds, floor, owed amount, state, grace start, billing mode, Wassel-only discount and credit limit, subscription/storage switches, and a version.
- `app_wallet_ledger`: signed money movements, pocket, reference, metadata, time and balance after the entry.
- `app_wallet_holds`: generic service holds, capped settled amount, requested cumulative total in metadata, expiry, state and shadow marker. AI continues to use `app_ai_holds`.
- `app_wallet_services`: the service registry, Arabic and English labels, meter/subscription/AI kind, and protected status.

For a service, raw available money is:

```
(current-month included credit, only for AI)
+ main balance
- generic holds
- open AI holds
- (floor for a non-protected service; zero for a protected service)
```

`app_wallet_available(service)` clamps that result at zero. For **new pre-flight work**, a protected service can use the floor, down to negative `credit_limit_sar` (zero by default). Non-protected services cannot cross the floor and are refused with `wallet_read_only` when the wallet is read-only. `app_wallet_can_spend` returns `{ok, available_sar, state, mode, reason?}`. A zero amount is allowed even with no available money or in read-only; negative amounts and unknown services remain invalid.

Money functions lock in this order: wallet row, AI month row where applicable, hold row, then feature row. Callers must preserve that order. `app_wallet_charge` and `app_wallet_credit` are the basic pre-flight debit and credit building blocks. `app_wallet_hold_open`, `app_wallet_hold_settle` and `app_wallet_hold_release` manage generic holds. `app_private.wallet_expire_holds()` releases expired holds only in wallet mode.

Settlement takes a cumulative requested total and charges only the increase, up to the hold amount. An excess is **not charged**: it is returned as `over_hold_sar`, stored in hold metadata and absorbed by Wassel. The incremental excess is also stored in settlement-ledger metadata. `app_private.wallet_over_hold_month(month)` is the read-only service-role report of that monthly total. Final settlement releases the unused remainder.

`app_wallet_summary()` requires Technical `billing.view` and raises SQLSTATE 42501 otherwise. It returns mode, state, balances, holds, available money, owed money, grace/read-only dates, 14-day runway, today's spend, warning levels and `topup_min_sar`/`topup_max_sar`. `low` is always false in shadow. It never returns provider, model, Wassel cost, discount or credit limit.

## Incurred usage versus pre-flight refusal

A meter or AI usage row records consumption that has **already happened**. It must not be refused for money and must not be hidden by an exception:

- `app_private.wallet_incurred_debit` ignores the floor, read-only and credit limit, spends what is actually available down to zero, and records the remainder with `app_private.wallet_record_owed`.
- Included AI credit is spent first, then main balance. Other services use main balance only.
- The unpaid remainder increases `owed_sar`, writes a zero-money `owed` ledger event with `owed_amount_sar` in metadata, enters grace and writes a labelled notice. Existing read-only state is preserved.
- `app_meter_record` stores the actual amount charged, not the full incurred amount, and returns `owed_sar` where applicable. Its event metadata also records owed and over-hold amounts.
- AI billing classifies every usage row and settles its AI hold before debiting the wallet. The wallet fallback also classifies the row and settles the hold.

**`insufficient_funds` is no longer a meter refusal reason.** Pre-flight refusal remains in `app_wallet_can_spend`, `app_wallet_charge`, `app_wallet_hold_open` and `app_ai_reserve`. An unknown service returns `unknown_service`. A meter with no active price returns `no_price`, but neither refusal is stored under the meter ref, so the same ref can be retried after the service or price is fixed.

## Shadow and funded modes

`app_wallet.billing_mode` is `ai_postpaid` or `wallet`, default `ai_postpaid`. Outside wallet mode, wallet calls run in **shadow**:

- inputs are validated;
- meter, hold and subscription rows can be recorded with their shadow marker;
- no balance, included credit, generic held amount or money ledger entry changes;
- results have `mode: 'shadow'` and zero charged/credited amount;
- subscription entitlements and expiry are not run;
- no billing notices are written, including low-balance, daily-alarm, owed, grace, read-only, top-up and storage 80%/100% notices.

Card and transfer top-ups are the exception: outside wallet mode they refuse with `reason: 'wallet_not_active'` and clear Arabic and English messages. They do not create shadow payment rows.

Subscriptions are also shadow whenever `subscriptions_enabled` is false, even in wallet mode. `public.app_wallet_subscriptions_set(p_enabled boolean)` is the service-role setter. When both switches are on, it calls `public.app_subscription_activate_shadow()`, which clears every eligible shadow marker and charges the remaining current-month days through the normal activation path. NULL prices still charge zero with `price_unset` metadata. Mode switching invokes the same materialization function.

`app_wallet_switch_mode(p_mode, p_reason, p_force boolean DEFAULT false)` is service-role only and is not called by a migration. The owner step is to close the previous postpaid AI month in the usual way, including its invoice, then switch on days 1–3 of the Riyadh month. After day 3 it refuses with `reason: 'switch_window'` unless `p_force` is true and `p_reason` is nonblank. The service-only `app_wallet_mode_changes` table records the old/new mode, reason and force flag for every successful change. Entering wallet mode carries unused AI prepaid credit into the main balance once using `adjust` ref `mode_switch:YYYY-MM`.

Included allowance is for whole months only: a day-1 switch grants the current month through `wallet_month_roll()`; a switch on day 2 or 3, or a forced later switch, records the current `included_month` with zero included credit so the daily job does not grant that partial month. The next month's roll grants normally. Returning to postpaid requires zero main/included/owed/held balances and no open generic or AI holds.

Before checking for open payments, a switch expires a `started` wallet payment older than 26 hours (two hours past the invoice's own 24-hour expiry), or one with no `provider_ref` after 30 minutes. Any remaining `started` payment refuses the change with `reason: 'open_topup'` as before. Force does not bypass payment, closed-month or balance guards. Tests use the service-only date-parameterized `app_private.wallet_switch_mode_on` body.

A top-up pays owed money first. Any top-up or positive adjustment leaves the wallet `active` and clears `grace_since` when owed is zero, including from read-only with zero owed. Once fully paid, owed subscriptions and subscriptions paused because of owed payment become active again, **except** a paused subscription whose metadata contains `provider_removed_at`. Removed PITR stays paused and a wallet-mode-only notice says it must be requested again.

## Price list and meters

`app_price_list` selects the newest active row whose `effective_from` is on or before the requested Riyadh date. Fleet price changes should use the first day of a future month. `app_private.price_for` calculates:

- USD: `cost_amount × app_ai_billing_settings.usd_to_sar (fallback 3.75) × cost_factor × (1 + margin_pct / 100)`;
- SAR: `cost_amount × cost_factor × (1 + margin_pct / 100)`;
- fixed: `fixed_price_sar`.

The company's Wassel-only discount is then applied and the result rounded to four decimals. AI has no price-list row: its existing AI month rate and margin price it. All seeded rows have margin 30%, effective from 2026-01-01, source `build-decisions-2026-11-11`.

| Service | Price input | Protected |
| --- | --- | --- |
| `ads_spend` | SAR 1 cost, SAR 1.30 sale price per SAR | no |
| `x_post` | USD 0.015 | no |
| `x_post_link` | USD 0.20 | no |
| `whatsapp_official_marketing` | USD 0.050 | no |
| `whatsapp_official_utility` | USD 0.011 | yes |
| `whatsapp_official_authentication` | USD 0.011 | no |
| `whatsapp_official_service` | fixed SAR 0 | yes |
| `calling_minute` | fixed SAR 0 | no |
| `base_developers`, `base_marketers` | fixed NULL | no |
| `whatsapp_line_unofficial`, `whatsapp_line_official` | fixed NULL | yes |
| `storage_pack_50` | fixed SAR 40 per month | no |
| `pitr` | USD 100 per month | no |

The zero calling-minute price is an owner-documented judgment call with build-calling, not an accidental free service. The AI WhatsApp assistant feature `whatsapp_assistant` is protected by the wallet AI pre-flight functions. `calling_seat` is deliberately absent; the calling segment owns `calling_connection_month` and `calling_recording_gb_month` in its later migration.

A subscription item whose fixed price is NULL charges zero and puts `price_unset: true` in ledger metadata. Zero-priced calls and subscriptions never create owed or grace state. With a hold reference, a meter settles cumulatively against that hold; the over-hold cap above applies.

## AI in wallet mode

`app_ai_reserve` first dynamically checks `app_private.ai_feature_in_plan(text)` when that later function exists. A feature not offered returns the existing JSON refusal shape with `reason: 'feature_not_offered'`, before a month, hold or feature row is created.

In wallet mode:

- the budget is wallet availability rather than the postpaid ceiling;
- an empty wallet uses the existing `budget_reached` refusal;
- each billable `ai_usage` row uses the incurred-usage contract above and writes wallet `charge` entries keyed by its usage UUID;
- included credit is spent first, then the main balance; a charge spanning both writes `:inc` and `:main` ledger refs;
- AI holds remain visible in available-balance calculations;
- price corrections add an incurred debit or refund with a unique correction ref, while the owner's existing late-unknown-price rule remains unchanged;
- AI month close freezes the AI statement but creates no invoice and adds no VAT, because VAT was collected at wallet top-up.

`app_private.wallet_month_roll()` expires unused prior-month included credit and grants the current plan's `app_ai_plans.allowance_sar`, once per Riyadh month. The grant ref is `inc:YYYY-MM`; the expiry ref is `inc:YYYY-MM:expire` for the prior month. A zero allowance advances the month without an invalid zero credit.

In `ai_postpaid` mode the copied existing reserve, billing and month-close paths retain their previous behavior and do not touch the wallet ledger. `app_private.ai_ceiling` only substitutes wallet availability in wallet mode.

## Subscriptions and C3 behavior

`app_subscription_items` defines the catalogue. Storage is an immediate self-serve request; PITR and lines require fleet handling. Base plans cannot be requested by people. `app_subscriptions` stores quantity, renewal, state, period-end cancellation, reference and shadow status. `app_addon_requests` records customer requests.

`app_addon_request(item, quantity)` requires `billing.subscriptions_manage`. For `storage_pack_50`, it calls the same internal activation function as `app_subscription_activate`, using subscription ref `addon:<request UUID>`, marks the request `done` and returns the activation result including `charged_sar`. Before creating any request or subscription in funded subscription mode, it calculates the same prorated charge and refuses if the wallet is read-only or `app_wallet_can_spend` rejects that amount. This refusal returns `reason: 'topup_first'`, “Top up the wallet first” and «اشحن المحفظة أولاً». A NULL price passes and charges zero. Shadow requests keep their existing behavior; fleet activation and renewals retain the owed path. Fleet-handled items remain `requested`. A second request for an item with a `requested` or `in_progress` request returns the existing request with `already: true`; a partial unique index enforces the same rule.

`app_subscription_activate` charges the inclusive days remaining in the current Riyadh calendar month divided by its days, from the main balance only. `app_subscription_end` supports immediate or period-end cancellation. `app_subscription_renew()` returns immediately unless both `subscriptions_enabled` and wallet mode are on. On the first of a month it cancels period-end cancellations, charges each due item once using `renew:<subscription UUID>:YYYY-MM`, and advances its renewal date. Daily runs also apply grace steps. Tests use the internal date-parameterized body; production uses the current Riyadh date.

The database implementation of C3 is:

| Service | Empty balance / grace behavior |
| --- | --- |
| Incoming messages, chats, records and logins | Not stopped or deleted by wallet functions. Their owning segments retain this rule. |
| AI | Low-balance warnings; an empty budget refuses new paid calls. Protected assistant traffic may use the floor. Completed usage follows the incurred-usage contract. |
| Official service replies | Fixed zero price and protected. |
| Official templates/broadcasts | Non-protected sends are refused before sending when unavailable; completed meters are partially charged and owed. |
| WhatsApp line subscription | Payment becomes owed; after seven days a grace notice is written; after 30 days the line subscription is `paused` for its segment to read. Full payment reactivates it. |
| Ads | New non-protected charges/holds cannot cross the floor; an existing hold remains until settled or released. |
| Storage | 80%/100% notices. Authenticated uploads are refused only when `storage_block_uploads` is explicitly enabled after the product's grace handling; the flag defaults false. Service-role inserts are not covered by the restrictive policy. |
| PITR | A short activation/renewal starts as `owed`, not paused. After the seven-day grace step it is paused with an owed marker; full payment reactivates it unless its metadata contains `provider_removed_at`. Removed PITR stays paused and must be requested again. |
| Base subscription | Payment becomes owed and wallet state becomes `grace`; after 14 days owed the wallet becomes `read_only` and a notice is written. |
| Calling | This migration supplies only the zero-priced minute meter. The calling segment owns outbound/inbound enforcement and its subscriptions. |

Read-only blocks **new paid services only**. Notices say “New paid services are paused until the amount due is paid” / «تم إيقاف الخدمات المدفوعة الجديدة حتى سداد المبلغ المستحق». Company-wide read-only enforcement and data-export restrictions are deferred; they are not implemented by these migrations.

Subscription owed/grace/pause notices use the catalogue's `label_ar` and `label_en`, never the item key. A short subscription writes an `owed` ledger event and increases `owed_sar` without creating a negative main balance.

People RPCs are `app_subscriptions_list` (`billing.view`), `app_addon_request` and `app_subscription_cancel` (`billing.subscriptions_manage`). Only self-serve subscriptions can be cancelled by people. These RPCs are the source of truth for later HTTP adapters.

Activation, state changes, pause, cancellation and period-end renewal invoke `app_private.entitlement_set(text,boolean,text,date,text)` dynamically when it exists, never in shadow mode. When `public.app_entitlements` exists, an entitled open-ended row from `grandfathered` or `custom` is never replaced or switched off: wallet activation/purchase and pause/end write only an `app_entitlement_log` audit row, with note `purchase <ref> over open-ended row` or `end <ref> over open-ended row`. Both table lookups and log insertion are guarded with `to_regclass`. Dated entitlement rows move `paid_until` forward only, using `greatest(existing paid_until, new paid_until)` for activation and renewal.

Every entitlement note is nonempty. An exception from `entitlement_set` does not abort the subscription transition; its message is stored in the subscription's `meta.entitlement_error`. Mappings are PITR to `recovery`, unofficial line to `whatsapp_line`, official line to `whatsapp_official`, and future `calling_connection_month` to `calling`. Other items do not call it.

The guarded pg_cron job `app-billing-renew` runs at 21:10 UTC (00:10 Riyadh). In wallet mode it calls `wallet_expire_payments()` first, then `wallet_month_roll()`, `wallet_expire_holds()`, subscription renewal/grace and the wallet alert check. It makes no outbound request and does all of this only in wallet mode; renewal itself still returns at once while subscriptions are disabled.

## Top-ups and tax exports

Wallet payments deliberately use **separate `app_wallet_payments` and `app_wallet_tax_exports` tables**. `app_ai_payments` and its existing `purpose` values are untouched; there is no second purpose column on the AI table.

- `app_wallet_topup_start(amount)` requires wallet mode, `billing.pay`, the existing SAR 50–20,000 settings and complete issuer/buyer details. It returns the payment UUID and net, 15% VAT, gross and exact gross halalas for the server to open the payment invoice. No provider is called by SQL.
- `app_wallet_payment_paid(id, paid_halalas, provider_ref)` is service-role only. Exact halala equality with gross is mandatory. A mismatch records `amount_mismatch` and credits nothing. A correct retry can complete that payment. The function credits net first as `topup` ref `pay:<UUID>`, verifies that ledger row, and only then marks the payment paid. Paid retries derive `already` and `credited_sar` from the ledger; a wallet-mode paid row without its credit reports `credit_missing`.
- `app_wallet_transfer_topup(amount, bank_ref, note)` is the service-role bank path, also wallet-mode only. Bank refs are unique and idempotent. Its top-up ledger metadata contains the bank reference, and its paid state likewise follows the verified credit.
- Service-role `app_private.wallet_expire_payments()` marks a `started` payment `expired` when it is older than 26 hours or has no `provider_ref` after 30 minutes. An expired payment that has an invoice is still read back by confirm and the webhook, and credited once if Moyasar reports it paid (RV-14). Its `failed_reason` becomes `abandoned` if no earlier reason exists. Mode switching and the daily wallet job run it before the open-payment check.

Each paid card or transfer writes one export-only row in `wassel.invoice.v2` format with seller, buyer, net, VAT, gross and a `Wallet top-up` line. It starts `pending` with no connector reference. No tax connector is called or configured. The top-up notice says “The tax invoice will be issued and shown under Statements.” / «ستصدر الفاتورة الضريبية وتظهر في كشوف الحساب».

## Alerts, statements and service APIs

`app_wallet_alert_settings` holds optional low-balance and daily-alarm thresholds, recipients and `pause_ai_on_alarm` (false). NULL thresholds mean `greatest(200, 7 × 14-day average daily charges)` and `greatest(100, 3 × that average)`. Empty recipients mean active holders of `billing.view`.

`app_billing_notices` deduplicates on `(kind, period)`: daily alarms once a day, storage levels once a month, low balance once per crossing, and owed/grace/top-up events by their references. `app_private.wallet_check_alerts()` runs after charges and in the daily cron, and exits outside wallet mode. An optional AI pause uses the existing `manual` pause reason with a wallet-specific detail.

People list and close only their own notices. Settings get requires `billing.view`; save requires `billing.manage` and also saves the floor. `app_wallet_usage(month)` requires `billing.view` and aggregates customer prices by service/day. `app_wallet_statements()` and `app_wallet_statement(month)` require `billing.statements_view` and omit Wassel cost, provider and model data.

`app_wallet_month_close(month)` is service-role only. It refuses until two days after month end, computes main opening/in/out/closing from the ledger, checks the identity to the halala against the reconstructed balance at close, and freezes `app_wallet_months` once. Top-ups, included grant/expiry, charges by service, owed and open holds are recorded separately.

Service-role integration functions are provided:

- `app_private.wallet_monitor_summary()` has `SET search_path = ''` and returns exactly `{"balance": <two-decimal net wallet SAR>, "daysLeft": <integer runway or null>}` for fleet monitoring.
- `app_private.wallet_over_hold_month(month)` returns `{month, over_hold_sar}` for the fleet over-hold report.
- `public.app_wallet_status()` returns mode, state, grace start and seven-day grace end, base read-only date, owed/available money and non-shadow subscription `{ref,item,state}` entries for the WhatsApp and calling segments.
- `public.app_wallet_debit(kind, amount, ref, reason, meta)` accepts a positive amount for a Wassel `adjust` or outward `refund`. Both debit the main pocket, are idempotent on `(kind, ref)`, and cannot reduce the balance below zero. A refund additionally requires no open generic or AI holds, amount no greater than the balance, a nonempty `meta.credit_note`, the **previous Riyadh calendar month's frozen statement**, and no later customer-money movement. Only non-zero main-pocket rows other than refunds count as activity at or after that closed month's end. Included grants/expiries and zero-value system events therefore do not block a refund; real later activity returns `activity_after_close`. A missing/wrong closed month returns `month_not_closed`. The credit-note reference and reason are stored in ledger metadata. Shadow calls validate their input but append no ledger entry and move no money.
- `public.app_wallet_settings_set(discount, floor, credit_limit, included_storage_gb, reason)` changes only non-NULL values, with discount bounded to 0–100 and the other values nonnegative. Each actual update writes `app_wallet_settings_log` with before/after JSON, reason, time and optional user id; it writes no `adjust` ledger entry. An all-NULL call returns the current values without an audit row or version change. The table and function are service-role only.

## Storage

`app_storage_usage_live(refresh)` requires `storage.usage_view`. It measures `pg_database_size(current_database())` plus numeric `storage.objects.metadata->>'size'` values grouped by bucket. `app_storage_readings` caches the reading; any request within one minute returns it with `cached: true`, even when refresh is requested. Older readings can be refreshed. The response includes total, buckets, read time, quota, percentage and `ok`, `warn80` or `full` level.

`app_storage_quota()` is the included GB (default 8) plus 50 GB per active non-shadow `storage_pack_50` quantity. `app_storage_snapshots` and `app_storage_history(days)` provide daily history. The guarded `app-storage-snapshot` cron runs at 23:30 UTC (02:30 Riyadh) and upserts once per Riyadh day. Storage notices are wallet-mode only.

The `app_wallet_storage_limit` RESTRICTIVE INSERT policy is created only when `storage.objects` exists. It applies to authenticated inserts and checks `storage_block_uploads`, default false. Existing permissive storage policies still decide who may upload; this policy only adds the optional wallet refusal. It is not a trigger and does not target service-role inserts. PGlite supplies a minimal `storage.objects` fixture, including a permissive test policy for that policy check.

## Permissions

The final migration adds six non-scoped Technical permissions and preserves existing role access:

| Key | Seeded to roles holding |
| --- | --- |
| `billing.view` | `ai.usage_view` or `ai.usage_manage` |
| `billing.manage` | `ai.usage_manage` |
| `billing.pay` | `ai.billing_pay` |
| `billing.subscriptions_manage` | `ai.usage_manage` |
| `billing.statements_view` | `ai.usage_view` or `ai.usage_manage` |
| `storage.usage_view` | `ai.usage_view` or `ai.usage_manage` |

Arabic and English owner-facing labels are in `20261112100007_wallet_permissions.sql`. Every people RPC checks its key and raises 42501 when absent; system owners follow the existing access helper.

## Switching a company on (owner runbook)

Every step is Wassel's (the owner's), done for one company at a time, on the test company first. Each fleet command is
a dry run until `--apply`. Do the steps in this order; each one says how to check it and how to undo it.

0. **Before you start.**
   - Fill Wassel's and the company's buyer details: `node scripts/fleet/ai-billing.mjs configure …`. Top-ups refuse
     without them.
   - Close the previous AI month (`node scripts/fleet/ai-statements.mjs --month YYYY-MM --slug s --close`); the switch refuses while an earlier month is open.
   - Decide who pays: grant `billing.pay` to the client's paying role in Roles. No role has it by default, because
     it follows `ai.billing_pay`.
   - Check: `node scripts/fleet/billing.mjs price list --slug s` shows every price you expect.
1. **Prices.** `node scripts/fleet/billing.mjs price set --service k … --from <first of next month> --slug s --apply`
   for every row that is still empty (base plans, WhatsApp lines).
   - Check: `price list`.
   - Undo: set the row again with `--unset` from the same month.
2. **Wallet mode, on day 1 of a Riyadh month.** Days 2–3 are allowed but grant no included AI credit that month.
   Later days need `--force` and a reason.
   - Command: `node scripts/fleet/billing.mjs mode --slug s --wallet --reason "…" --apply`.
   - Check: Settings → Plan and usage → Overview shows figures, no longer the "not switched on yet" line.
   - Undo: `mode --postpaid --reason "…" --apply`. This needs a zero balance and no open holds.
3. **Fund the wallet the same day** (BW-D2). AI is not a protected service, so it can use only the included credit
   plus the balance above the protected floor (SAR 200 by default). Right after a day-1 switch with the standard plan
   that is SAR 100 of AI; without a top-up, AI stops (`budget_reached`) once that is used. Until card top-ups are on,
   do one of these:
   - record the client's opening bank transfer: `node scripts/fleet/billing.mjs topup --slug s --amount N --ref <bank ref> --apply`;
   - or lower the floor for now: `billing.mjs floor --slug s --sar 0 --reason "…" --apply`.

   Check: the Overview's "Available" figure.
4. **Add-on billing.** Run `node scripts/fleet/billing.mjs subscriptions --slug s --on --reason "…" --apply`. Add-ons
   recorded while the wallet was off become paid from today, prorated.
   - Then the reviewed capability change sets `walletEnabled` and `subscriptionsEnabled` in
     `src/lib/isolation/billing.ts`, and the deploy opens `/api/billing/subscriptions`.
   - Always do the database switch first. The Plan page offers storage packs only while the summary reports wallet mode.
   - Check: `/api/billing/subscriptions` no longer answers 503, and the Storage tab shows "Add pack".
   - Undo: `subscriptions --off`.
5. **Card top-ups.**
   1. Set the Vercel environment for that company: `APP_BILLING_ENABLED=true`, `APP_MOYASAR_SECRET_KEY` (an
      `sk_test_` key first) and `APP_MOYASAR_WEBHOOK_TOKEN`, and register the webhook URL
      `/api/billing/moyasar-webhook?token=…` in Moyasar.
   2. The reviewed capability change sets `cardTopupsEnabled`; then deploy.
   3. Make one test top-up and check it is credited once and that its tax export is listed.
   4. Only then swap in the `sk_live_` key and set `APP_MOYASAR_LIVE_OK=true`.
   - Undo: remove `APP_BILLING_ENABLED` (the routes answer 503 again).
6. **PITR (optional).** Set `SUPABASE_ACCESS_TOKEN` and run `node scripts/fleet/addons.mjs --slug s` (dry run), then
   `--apply`. It refuses unless the company is in wallet mode with subscriptions on and the wallet can pay.

Known gaps (follow-ups):
- `mode`'s dry run does not yet preview the switch window, open payments or the resulting AI budget (BW-D7).
- `app_addon_request` can be called by a signed-in key holder while `/api/billing/subscriptions` answers 503; in shadow
  mode it only records a shadow add-on (BW-D4).

## Local verification

```sh
node scripts/test-wallet-database.mjs
node scripts/test-ai-billing-database.mjs
node scripts/fleet/check-chain.mjs
git diff --check
```

The wallet PGlite script loads the real AI and wallet migrations in order and uses only synthetic data. It covers shadow/no-money behavior, funded charges and floors, capped holds, partial incurred charges and owed state, idempotency, append-only enforcement, 1,000 mixed operations, price arithmetic, immediate add-ons and their pre-flight funding check, shadow materialization, grace and read-only recovery, exact top-ups and exports, AI included/main splits and corrections, alerts, permissions, storage, clean month rolls and frozen statement reconciliation. Separate clean databases verify mode-switch windows and reasoned force, abandoned-payment expiry, provider-removed PITR, previous-month allowance expiry and the refund boundary, including exclusion of included and zero-value system events. The existing AI database test is intentionally untouched; the wallet script includes representative postpaid regression cases itself.
