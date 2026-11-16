# Wassel pays for Google ads (B14, B18, B20)

This is a switched-off capability for a client's own, connected Google Ads customer. Wassel does not create or
provision the Google account. The customer chooses the campaign account in Connections; Wassel links that account
to its manager, uses an existing Wassel payments account, and holds the client's wallet before a campaign turns on.
The implementation follows the published Google v26 contracts in
[platforms/google-ads.md](platforms/google-ads.md); no live Google or deployment verification has been performed.

## Flow

1. **Choose the account.** `app_google_ads_campaign_account` identifies the customer, never the request body. Its
   customer row and Google login must be `connected`; the customer must be directly readable, non-manager,
   `client_owned`, and use SAR. Campaign start/end input is Riyadh wall time because this customer record has no
   time-zone field. Campaign currency comes from the customer, not user input.
2. **Create paused.** `POST /api/google-ads` action `create_paused` takes the readable Wassel campaign UUID, a
   positive two-decimal lifetime budget, start/end, 1–20 keywords, 3–15 headlines, 2–4 descriptions and an HTTPS
   landing page. The adapter creates the total campaign budget (`CUSTOM_PERIOD` and `totalAmountMicros`), paused
   Search campaign, ad group, keywords and responsive search ad. The ad group and ad are enabled inside the paused
   campaign, which therefore cannot serve. Durable checkpoints prevent a blind duplicate create or enable.
3. **Link the manager.** `billing_link` first reads the link and billing state. If needed, Wassel's manager invites
   the client, then the client's own fresh token accepts the returned numeric manager-link id. Only a later GAQL
   readback can record `active`. Any non-2xx invite response causes a link readback before another decision, since
   the exact existing-link error strings are not established. A refused/inactive/unknown link is not re-invited
   blindly.
4. **Make Wassel the payer.** With an active link, `billing_setup` lists payments accounts and selects exactly the
   configured dashed id whose paying manager is Wassel's manager and whose currency is SAR. It creates a billing
   setup using that resource and `startTimeType: NOW`; it never sends `paymentsAccountInfo` or creates a new
   payments account. `billing_recheck` reads both manager link and billing setup again, considering only the exact
   configured payments resource, never a fallback client setup. `APPROVED_HELD` is recorded but does not establish
   Wassel as payer. An `APPROVED` setup must also have started and be `FOREVER` or end after the current Riyadh wall
   time; its account time zone is assumed to be Asia/Riyadh. Another payer produces `billing_status = none` and the
   detail "The account is billed to another payments account."
5. **Accept the fee.** `/api/ads-fee-notice?route=google_ads` returns the live fee
   `round((app_private.ads_margin_factor() - 1) * 100, 2)`, notice version and acceptance. Acceptance is route-,
   version- and exact-fee-specific, idempotent, and rejects a stale fee. The fee route type leaves room for
   LinkedIn later, but this route currently accepts only `google_ads`. Both the enabled notice switch and current
   acceptance are mandatory for turn-on; switching the notice off blocks activation with `fee_notice_required`.
6. **Turn on and reconcile.** `activate` checks, in order: the enabled and accepted current fee; live manager link
   plus a currently effective `APPROVED` billing setup on exactly the configured payments resource; the chosen
   connected customer; and no spend outside Wassel's campaigns. Only then does `beforeActivate` open the full
   lifetime-budget-plus-fee wallet hold with `payer: 'wassel'`, even though the account is client-owned. Only after
   the hold does the adapter send the ENABLED mutate. A definite refusal restores durable `PAUSED`, cancels the hold,
   and answers `enable_refused`. An unclear outcome keeps the hold and durable `enable_unclear`, answers 409
   `enable_unconfirmed` with `hold_kept: true`, and never sends a second ENABLED blindly. The `recheck` action reads
   the live status: ENABLED keeps the hold. PAUSED cancels an open hold only when the durable state before readback
   was `enabling` or `enable_unclear`, no spend was previously settled, and a fresh read from the hold's opening
   Riyadh day through today returns zero cost. Recheck upserts those daily rows either way. Positive spend keeps the
   hold and runs normal daily settlement, reporting `hold_kept: true`; a previously ENABLED campaign never releases
   its hold merely because settlement has not run. An unclear status or spend read keeps the hold.
7. **Settle and finish.** `sync` reads daily spend from the hold's Riyadh opening day through today, limited to 90
   days, upserts `app_ad_insights_daily`, calls `recordDailySpend`, and then `closeDueHolds`. Actual Google spend
   plus the same fee is settled daily; over-budget handling pauses the campaign and the closing RPC releases the
   unused remainder. `syncAllGoogleHolds` isolates failures per hold. There is deliberately no cron or schedule:
   the person presses **Update numbers**. Any future scheduler needs a separately reviewed capability.

The campaign screen shows the chosen customer, missing fee/billing steps, held and charged amounts, and the last
30 Riyadh days of Google cost, clicks and impressions. Connections shows the dashed manager id, link/payer states,
and the explicit link, setup and recheck actions. Arabic and English refusal text hides internal codes, and numbers
use Western digits. The turn-on dialog computes the exact two-decimal hold from the live fee returned by the server.

## Switches and environment

All new switches default to off. An off route returns 503 before authentication, a database read/write or a Google
call; the corresponding UI renders nothing. Enabling this capability is a reviewed deployment change, not something
the migration does.

| Setting | Required effect |
| --- | --- |
| `config/google-ads-wassel-pays.json` `campaignsEnabled` | Must be `true` with the existing `google_ads` ads platform switch and `APP_GOOGLE_ADS_CAMPAIGNS_ENABLED=true`. |
| `config/google-ads-wassel-pays.json` `wasselBillingEnabled` | Must be `true` with campaigns, `APP_GOOGLE_ADS_BILLING_ENABLED=true`, and a valid manager id. |
| `config/ads-fee-notice.json` | `enabled` controls the fee route/UI and is mandatory for campaign turn-on; `version` and the configured HTTPS `termsUrl` identify the notice. |
| `config/ad-platforms.json` and `APP_GOOGLE_ADS_ENABLED=true` | Existing Google Ads platform gate; unchanged by this feature. |
| Existing Connect switches and Google OAuth connection | Supply the chosen client customer and its renewable token. |
| `config/ads-billing.json` `holdsEnabled` / `settlementEnabled`, `APP_ADS_HOLDS_ENABLED=true` | Required for the wallet hold and daily settlement. No new wallet table or schedule is added. |
| `APP_GOOGLE_ADS_MANAGER_ID` | Ten digits without hyphens; identifies Wassel's manager. Non-secret but never hardcoded. |
| `APP_GOOGLE_ADS_MANAGER_REFRESH_TOKEN` | Secret refresh token of Wassel's Google user that administers that manager. Never logged or returned. |
| `APP_GOOGLE_ADS_CLIENT_ID`, `APP_GOOGLE_ADS_CLIENT_SECRET` | Existing OAuth client credentials used for the manager's token exchange. |
| `APP_GOOGLE_ADS_PAYMENTS_ACCOUNT_ID` | Existing payments account in `1234-5678-9012-3456` form. The listed resource must also match Wassel's manager and SAR. |

The manager token exchange is cached until five minutes before expiry, single-flight, and times out after 15
seconds. The service-role database functions and exact server/egress gates enforce access independently of hidden
buttons. Permissions are `campaigns.view` (reads/sync), `campaigns.push` (create/pause/recheck),
`campaigns.activate` (turn on), `ads.fee_notice_accept` (fee acceptance), and `ads.wassel_billing_setup` (billing
view/actions). Both API routes independently require the `paid_ads` module after authentication and permission
checks, and return its refusal before constructing the service database client or running an action. Migration
`20261116300100_google_wassel_pays.sql` seeds the two new permissions from the closest existing roles. The migration
is not applied by this implementation.

## Refusal codes

The UI translates these into plain Arabic and English; unknown codes get a non-retrying generic message.

- Switches/setup: `google_campaigns_disabled`, `google_billing_disabled`, `fee_notice_disabled`,
  `fee_notice_unavailable`, `manager_not_configured`, `manager_token_unavailable`, `payments_account_missing`,
  `managed_holds_disabled`, `platform_billing_unavailable`, `connection_mode_unavailable`, `egress_refused`.
- Fee/account/payer: `fee_notice_required`, `fee_changed`, `customer_not_connected`, `currency_not_sar`,
  `wassel_not_payer`, `manager_link_required`, `manager_link_not_pending`, `manager_link_unconfirmed`,
  `billing_setup_unconfirmed`, `billing_link_unavailable`, `outside_spend`, `outside_spend_unavailable`.
- Provider and campaign state: `google_response_invalid`, `google_request_refused`, `google_unavailable`,
  `campaign_unavailable`, `campaign_not_found`, `campaign_not_readable`, `campaign_state_unclear`, `enable_refused`,
  `enable_unconfirmed`, `pause_unconfirmed`, `preflight_blocked`.
- Holds/settlement: `hold_required`, `hold_closed`, `hold_not_found`, `hold_unavailable`, `wallet_insufficient`,
  `wallet_unavailable`, `campaign_binding_required`, `invalid_lifetime_budget`, `campaign_end_required`,
  `invalid_daily_spend`, `insights_unavailable`.
- Request/access/module: `invalid_request`, `invalid_json`, `body_too_large`, `invalid_route`,
  `method_not_allowed`, `sign_in_required`, `permission_required`, `backend_unavailable`, `network`,
  `MODULE_NOT_IN_PLAN` / `module_not_in_plan`, `MODULE_STATE_UNAVAILABLE`. Batch sync records `sync_failed` for an
  unexpected per-hold failure.

## Safety boundaries and unresolved questions

- The campaign total budget caps Wassel's own campaign at Google. The separate account-level
  `AccountBudgetProposal` is **not built**. Google's material says an account budget points to one of the account's
  billing setups and only one active budget is allowed per customer, but **NOT IN DOCS:** whether it applies to a
  manager payments profile without monthly invoicing. Thus there is no claim of an account-wide hard cap.
- Before every turn-on, the outside-spend GAQL uses `segments.date BETWEEN` the Riyadh dates today minus 29 days and
  today, so the 30-day window explicitly includes today (`DURING LAST_30_DAYS` excludes it). Any cost on a campaign
  id not recorded as Wassel's blocks the hold and enable. Failure to obtain a complete, valid report also blocks
  turn-on. This is a guard, not a continuously running account-spend limiter.
- Only the documented v26 campaign calls and exact manager/token endpoints are permitted. Manager/link ids and the
  chosen customer are checked in code; customer campaign mutations use the registry-bound existing adapter permit.
  Query strings, wrong hosts/methods/ids, additional path segments and `:moveManagerLink` are refused.
- **NOT IN DOCS:** REST JSON response examples for manager invite, client accept, payments-account listing and
  billing-setup mutation; whether an existing approved client billing setup can switch to Wassel's manager payments
  account using `NOW`; and exact already-existing-link error strings. The implementation handles these without
  inventing response examples or matching provider error prose.
- Owner inputs before any live trial: the manager and existing SAR payments account above, the manager user's OAuth
  credentials/access, a connected chosen client customer, funded/test wallet configuration, reviewed fee version and
  terms, migration application, and Google Ads API **Basic** access suitable for BillingSetup (Explorer excludes
  billing). Confirm the unresolved billing-switch and account-budget behavior with Google before relying on either.
  No external service, migration, scheduler or deployment is activated by this code.
