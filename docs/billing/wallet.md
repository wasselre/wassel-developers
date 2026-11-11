# Wallet database

This is the database contract for prepaid wallet billing. It supplements `docs/ai-billing.md`: the existing AI postpaid path remains the default and is unchanged in `ai_postpaid` mode, apart from the optional plan-entitlement gate at the start of `app_ai_reserve`.

No company is switched to wallet mode by these migrations. `app_wallet.subscriptions_enabled` and `app_wallet.storage_block_uploads` are false. The HTTP capability is separately switched off.

## Migrations and money

The migration chain is `20261112100000_wallet_core.sql` through `20261112100007_wallet_permissions.sql` in numeric order. Later editions, WhatsApp and calling migrations may supply entitlements and more subscription items; wallet migrations do not depend on a higher-range file.

Money and prices use numeric values with four decimal places in the ledger, wallet and meters. People-facing summaries and statements round to the halala (two decimals). Payment net, VAT and gross amounts are exact to the halala so they can be compared with the provider's integer halalas. Months and renewal dates use `Asia/Riyadh`.

Every charge, credit, meter, activation and renewal has an idempotency reference. Repeating one returns its original outcome without moving money again. `app_wallet_ledger` has `UNIQUE (kind, ref)`, is append-only, and refuses UPDATE, DELETE and TRUNCATE. Hold rows are zero-value ledger events; actual settlement writes a separate debit. Main-pocket ledger amounts must sum to `app_wallet.balance_sar`. Included-pocket amounts are accounted separately.

All wallet tables have row security enabled and no authenticated read policies. Raw tables and money-changing functions are service-role only. People use the permission-checked RPCs below. Functions are `SECURITY DEFINER` with an explicit search path, and their execute privileges are revoked from PUBLIC, anon and authenticated unless stated otherwise.

## Core tables and available balance

- `app_wallet`: one row, with main and included balances, generic holds, floor, owed amount, state, grace start, billing mode, Wassel-only discount and credit limit, subscription/storage switches, and a version.
- `app_wallet_ledger`: signed money movements, pocket, reference, metadata, time and balance after the entry.
- `app_wallet_holds`: generic service holds, cumulative settled amount, expiry, state and shadow marker. AI continues to use `app_ai_holds`.
- `app_wallet_services`: the service registry, Arabic and English labels, meter/subscription/AI kind, and protected status.

For a service, raw available money is:

```
(current-month included credit, only for AI)
+ main balance
- generic holds
- open AI holds
- (floor for a non-protected service; zero for a protected service)
```

`app_wallet_available(service)` clamps that result at zero. A protected service can use the floor, down to negative `credit_limit_sar` (zero by default). Non-protected services cannot cross the floor and are refused with `wallet_read_only` when the wallet is read-only. `app_wallet_can_spend` returns the decision and current state without exposing the credit limit.

Money functions lock in this order: wallet row, AI month row where applicable, hold row, then feature row. Callers must preserve that order. `app_wallet_charge` and `app_wallet_credit` are the basic debit/credit building blocks. `app_wallet_hold_open`, `app_wallet_hold_settle` and `app_wallet_hold_release` manage generic holds. Settlement takes a cumulative total, charges only the increase, reports any amount over the hold, and a final settlement releases the remainder. `app_private.wallet_expire_holds()` releases expired holds.

`app_wallet_summary()` is granted to authenticated users with Technical `billing.view` and raises SQLSTATE 42501 otherwise. It returns mode, state, balances, holds, available money, owed money, grace/read-only dates, 14-day runway, today's spend and warning levels. It never returns provider, model, Wassel cost, discount or credit limit.

## Shadow and funded modes

`app_wallet.billing_mode` is `ai_postpaid` or `wallet`, default `ai_postpaid`. Outside wallet mode, wallet calls run in **shadow**:

- inputs are validated;
- meter, hold, subscription and payment rows can be recorded with their shadow marker;
- no balance, included credit, generic held amount or money ledger entry changes;
- results have `mode: 'shadow'` and zero charged/credited amount;
- subscription entitlements are not called;
- no billing notices are written, including low-balance, daily-alarm, owed, grace, read-only, top-up and storage 80%/100% notices. The central notice helper and threshold paths all check billing mode.

In wallet mode the same calls perform the real money movement and return `mode: 'wallet'`.

`app_wallet_switch_mode(mode, reason)` is service-role only and is not called by a migration. Entering wallet mode requires all earlier AI months to be closed and carries unused AI prepaid credit into the main balance once, using `adjust` ref `mode_switch:YYYY-MM`. Returning to postpaid requires zero main/included/owed/held balances and no open generic or AI holds.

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
| `calling_minute` | fixed SAR 0 placeholder | no |
| `base_developers`, `base_marketers` | fixed NULL | no |
| `whatsapp_line_unofficial`, `whatsapp_line_official` | fixed NULL | yes |
| `storage_pack_50` | fixed SAR 40 per month | no |
| `pitr` | USD 100 per month | no |

The AI WhatsApp assistant feature `whatsapp_assistant` is also treated as protected by the wallet AI functions. `calling_seat` is deliberately absent; the calling segment owns `calling_connection_month` and `calling_recording_gb_month` in its later migration.

`app_meter_record(service, quantity, ref, meta, hold_ref)` is service-role only. It writes an `app_meter_events` row and returns the unit price and result. Unknown services return `unknown_service`. A meter with no active price, including an accidental call for `ai`, is recorded as refused with `no_price`; it is never free by accident. A subscription item whose fixed price is NULL is different: activation and renewal charge zero and put `price_unset: true` in ledger metadata. With a hold reference, a meter settles cumulatively against that hold instead of creating a direct charge.

## AI in wallet mode

`app_ai_reserve` first dynamically checks `app_private.ai_feature_in_plan(text)` when that later function exists. A feature not offered returns the existing JSON refusal shape with `reason: 'feature_not_offered'`, before a month, hold or feature row is created.

In wallet mode:

- the budget is wallet availability rather than the postpaid ceiling;
- an empty wallet uses the existing `budget_reached` refusal;
- each billable `ai_usage` row writes wallet `charge` entries keyed by its usage UUID;
- included credit is spent first, then the main balance; a charge spanning both writes `:inc` and `:main` ledger refs;
- AI holds remain visible in available-balance calculations;
- price corrections add a debit or refund with a unique correction ref, while the owner's existing late-unknown-price rule remains unchanged;
- AI month close freezes the AI statement but creates no invoice and adds no VAT, because VAT was collected at wallet top-up.

`app_private.wallet_month_roll()` expires unused prior-month included credit and grants the current plan's `app_ai_plans.allowance_sar`, once per Riyadh month. The grant ref is `inc:YYYY-MM`; the expiry ref is `inc:YYYY-MM:expire` for the prior month.

In `ai_postpaid` mode the copied existing reserve, billing and month-close paths retain their previous behavior and do not touch the wallet ledger. `app_private.ai_ceiling` only substitutes wallet availability in wallet mode.

## Subscriptions and C3 behavior

`app_subscription_items` defines the catalogue. Storage and PITR are self-serve requests; PITR also needs fleet activation. Base plans and lines are not self-serve. `app_subscriptions` stores quantity, renewal, state, period-end cancellation, reference and shadow status. `app_addon_requests` records customer requests.

`app_subscription_activate` charges the inclusive days remaining in the current Riyadh calendar month divided by its days, from the main balance only. `app_subscription_end` supports immediate or period-end cancellation. `app_subscription_renew()` returns immediately unless both `subscriptions_enabled` and wallet mode are on. On the first of a month it cancels period-end cancellations, charges each due item once using `renew:<subscription UUID>:YYYY-MM`, and advances its renewal date. Daily runs also apply grace steps. Tests use the internal date-parameterized body; production uses the current Riyadh date.

The database implementation of C3 is:

| Service | Empty balance / grace behavior |
| --- | --- |
| Incoming messages, chats, records and logins | Not stopped or deleted by wallet functions. Their owning segments retain this rule. |
| AI | Low-balance warnings; an empty budget refuses new paid calls. Protected assistant traffic may use the floor. Existing queue/handoff behavior belongs to the AI segment. |
| Official service replies | Fixed zero price and protected. |
| Official templates/broadcasts | Non-protected meters are refused before sending when unavailable. |
| WhatsApp line subscription | Payment becomes owed; after seven days a grace notice is written; after 30 days the line subscription is `paused` for its segment to read. |
| Ads | New non-protected charges/holds cannot cross the floor; an existing hold remains until settled or released. |
| Storage | 80%/100% notices. Authenticated uploads are refused only when `storage_block_uploads` is explicitly enabled after the product's grace handling; the flag defaults false. Service-role inserts are not covered by the restrictive policy. |
| PITR | A failed activation/renewal marks it `paused`, so the entitlement/segment switches it off; daily backups are outside this table. |
| Base subscription | Payment becomes owed and wallet state becomes `grace`; after 14 days owed the wallet becomes `read_only` and a notice is written. |
| Calling | This migration supplies only the zero-priced minute meter. The calling segment owns outbound/inbound enforcement and its subscriptions. |

A short subscription writes an `owed` ledger event and increases `owed_sar` without creating a negative main balance. A top-up credits its net amount, pays owed money first with an `owed_paid` entry, and restores active state when owed reaches zero. Owed subscriptions become active; a line already paused after 30 days is not implicitly restored.

People RPCs are `app_subscriptions_list` (`billing.view`), `app_addon_request` and `app_subscription_cancel` (`billing.subscriptions_manage`). Only self-serve items can be requested or cancelled by people. These RPCs are the source of truth for later HTTP adapters.

Activation, state changes, pause, cancellation and period-end renewal invoke `app_private.entitlement_set(text,boolean,text,date,text)` dynamically when it exists, never in shadow mode. Every note is nonempty. Mappings are PITR to `recovery`, unofficial line to `whatsapp_line`, official line to `whatsapp_official`, and future `calling_connection_month` to `calling`. Other items do not call it.

The guarded pg_cron job `app-billing-renew` runs at 21:10 UTC (00:10 Riyadh) and also performs the daily wallet alert check. It does nothing while subscriptions are disabled or the company is postpaid.

## Top-ups and tax exports

Wallet payments deliberately use **separate `app_wallet_payments` and `app_wallet_tax_exports` tables**. `app_ai_payments` and its existing `purpose` values are untouched; there is no second purpose column on the AI table. This keeps postpaid card/invoice behavior and its constraints isolated from the wallet flow.

- `app_wallet_topup_start(amount)` requires `billing.pay`, the existing SAR 50–20,000 settings and complete issuer/buyer details. It returns the payment UUID and net, 15% VAT, gross and exact gross halalas for the server to open the payment invoice. No provider is called by SQL.
- `app_wallet_payment_paid(id, paid_halalas, provider_ref)` is service-role only. Exact halala equality with gross is mandatory. A mismatch records `amount_mismatch` and credits nothing. A correct retry can complete that payment. A paid payment credits net once as `topup` ref `pay:<UUID>`; in shadow it records payment/export but credits zero.
- `app_wallet_transfer_topup(amount, bank_ref, note)` is the service-role bank path. Bank refs are unique and idempotent. Its top-up ledger metadata contains the bank reference.

Each paid card or transfer writes one export-only row in `wassel.invoice.v2` format with seller, buyer, net, VAT, gross and a `Wallet top-up` line. It starts `pending` with no connector reference. No tax connector is called or configured.

## Alerts, statements and service APIs

`app_wallet_alert_settings` holds optional low-balance and daily-alarm thresholds, recipients and `pause_ai_on_alarm` (false). NULL thresholds mean `greatest(200, 7 × 14-day average daily charges)` and `greatest(100, 3 × that average)`. Empty recipients mean active holders of `billing.view`.

`app_billing_notices` deduplicates on `(kind, period)`: daily alarms once a day, storage levels once a month, low balance once per crossing, and owed/grace/top-up events by their references. `app_private.wallet_check_alerts()` runs after charges and in the daily cron. An optional AI pause uses the existing `manual` pause reason with a wallet-specific detail, so it remains compatible with the AI feature constraint and only that pause is lifted automatically.

People list and close only their own notices. Settings get requires `billing.view`; save requires `billing.manage` and also saves the floor. `app_wallet_usage(month)` requires `billing.view` and aggregates customer prices by service/day. `app_wallet_statements()` and `app_wallet_statement(month)` require `billing.statements_view` and omit Wassel cost, provider and model data.

`app_wallet_month_close(month)` is service-role only. It refuses until two days after month end, computes main opening/in/out/closing from the ledger, checks the identity to the halala against the reconstructed balance at close, and freezes `app_wallet_months` once. Top-ups, included grant/expiry, charges by service, owed and open holds are recorded separately.

Service-role integration functions are provided:

- `app_private.wallet_monitor_summary()` has `SET search_path = ''` and returns exactly `{"balance": <two-decimal net wallet SAR>, "daysLeft": <integer runway or null>}` for fleet monitoring.
- `public.app_wallet_status()` returns mode, state, grace start and seven-day grace end, base read-only date, owed/available money and non-shadow subscription `{ref,item,state}` entries for the WhatsApp and calling segments.
- `public.app_wallet_debit(kind, amount, ref, reason, meta)` accepts a positive amount for a Wassel `adjust` or outward `refund`. Both debit the main pocket, are idempotent on `(kind, ref)`, and cannot reduce the balance below zero. A refund additionally requires no open generic or AI holds, a latest frozen wallet statement (not necessarily the active calendar month), amount no greater than the balance, and a nonempty `meta.credit_note`. The credit-note reference and reason are stored in ledger metadata. Shadow calls validate their input but append no ledger entry and move no money.
- `public.app_wallet_settings_set(discount, floor, credit_limit, included_storage_gb, reason)` changes only non-NULL values, with discount bounded to 0–100 and the other values nonnegative. Each actual update writes `app_wallet_settings_log` with before/after JSON, reason, time and optional user id; it writes no `adjust` ledger entry. An all-NULL call returns the current values without an audit row or version change. The table and function are service-role only.

`app_wallet_can_spend` includes `mode: 'wallet' | 'shadow'` in every success and refusal response. The new debit returns `{ok, balance_sar, mode, reason?}`, with `already: true` on a funded retry.

## Storage

`app_storage_usage_live(refresh)` requires `storage.usage_view`. It measures `pg_database_size(current_database())` plus numeric `storage.objects.metadata->>'size'` values grouped by bucket. `app_storage_readings` caches the reading; any request within one minute returns it with `cached: true`, even when refresh is requested. Older readings can be refreshed. The response includes total, buckets, read time, quota, percentage and `ok`, `warn80` or `full` level.

`app_storage_quota()` is the included GB (default 8) plus 50 GB per active non-shadow `storage_pack_50` quantity. `app_storage_snapshots` and `app_storage_history(days)` provide daily history. The guarded `app-storage-snapshot` cron runs at 23:30 UTC (02:30 Riyadh) and upserts once per Riyadh day.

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

## Local verification

```sh
node scripts/test-wallet-database.mjs
node scripts/test-ai-billing-database.mjs
npm run test:wallet:db
npx vitest run scripts/wallet-database.test.mjs
node scripts/check-isolation.mjs
node scripts/product/check-access.mjs
```

The wallet PGlite script loads the real AI and wallet migrations in order and uses only synthetic data. It covers shadow/no-money behavior, funded charges and floors, cumulative/expiring holds, idempotency, append-only enforcement, 1,000 mixed operations, price arithmetic, subscriptions and grace, exact top-ups and exports, AI included/main splits and corrections, alerts, permissions, storage, and frozen statement reconciliation. `scripts/wallet-database.test.mjs` puts the same suite in Vitest discovery. The existing AI database test is intentionally untouched; the wallet script includes representative postpaid regression cases itself.
