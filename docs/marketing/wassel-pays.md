# Wassel pays for Google ads (B14, B18, B20)

This is a switched-off capability for a client's own, connected Google Ads customer. Wassel does not create or
provision the Google account. The customer chooses the campaign account in Connections; Wassel links that account
to its manager, uses an existing Wassel payments account, and holds the client's wallet before a campaign turns on.
The implementation follows the published Google v26 contracts in
[platforms/google-ads.md](platforms/google-ads.md); no live Google or deployment verification has been performed.

## Who pays Google (decision, 29 Nov 2026)

**Decided by Saad on 29 Nov 2026: option C, "both, in order".** The first live customers pay Google directly from
their own Google Ads account (billing country Saudi Arabia). "Wassel pays", described below, stays built and switched
off until Wassel's manager 952-512-3282 has a monthly-invoicing payments profile linked to it *user-managed*
(precondition 4; Google answered the link-type and account-budget questions on 3 Dec 2026, precondition 2) and the
spend watcher has run clean on TEST. Then a customer can move to "Wassel pays".

**Why:** "Wassel pays" cannot go live before Google grants monthly invoicing: Google's consolidated billing needs the
monthly invoicing setting, and invoicing needs a business registered for at least a year, the account's own spend
history over the last 12 months and a credit check, which Wassel's new manager (0 linked accounts, no payments
profile) does not have. A customer paying Google directly puts no ad spend at risk for Wassel, needs no Google credit
approval, and matches Meta, where the customer already pays Meta directly.

### Customer pays Google: the turn-on path (built 29 Nov 2026, switched off)

The customer-pays turn-on is built and **off**: `config/google-ads-wassel-pays.json` `clientPaysEnabled: false`, and
it also needs `APP_GOOGLE_ADS_CLIENT_PAYS_ENABLED=true` on the deployment plus every existing campaign switch
(`campaignsEnabled`, the `google_ads` ads platform switch, `APP_GOOGLE_ADS_ENABLED`, `APP_GOOGLE_ADS_CAMPAIGNS_ENABLED`).
Gate: `googleClientPaysEnabled()` in `src/lib/isolation/googleAdsWasselPays.ts`. It opens no new egress: the billing
read uses the existing registry-bound `googleAds:search` permit (`permitsAdPlatform`), never manager egress.

**Which path a turn-on takes** (`googlePayerFor` in `api/_lib/googleAds/campaigns.ts`). The two switches are separate:

| `wasselBillingEnabled` | `clientPaysEnabled` | Turn-on for the chosen customer |
| --- | --- | --- |
| off | off | Refused as before (`fee_notice_required` or `wassel_not_payer`). |
| on | off | "Wassel pays", unchanged (fee notice, live payer check, outside spend, spend watcher, wallet hold). |
| off | on | The customer pays Google. |
| on | on | "Wassel pays" for a customer whose Wassel billing has started (its `app_google_ads_billing_links` row is `pending`, `approved_held`, `approved`, `stop_requested` or `failed` with no confirmed removal); every other customer pays Google. |

**Customer-pays turn-on** (`activateClientPaid`): the campaign must be the durable `PAUSED` one (paused-first stays),
the caller needs Marketing `campaigns.activate` and the `paid_ads` module, and the campaign's customer must be the
connected, chosen, client-owned SAR customer. Then, in order:

1. `requireClientBilling` (`api/_lib/googleAds/clientBilling.ts`) refuses `wassel_billing_active` if Wassel's own
   record shows its billing started, then reads `billing_setup` (the same GAQL as `billingLink.ts`) with **the
   customer's own Google sign-in only**: no manager token, no `login-customer-id`, no fallback. A customer only
   Wassel's manager could open is refused `customer_not_connected`. It needs an `APPROVED` setup whose start has
   passed and whose end has not (Riyadh time); otherwise `client_billing_missing` (Google would not serve the ads
   anyway). If that current setup is Wassel's payments account (`APP_GOOGLE_ADS_PAYMENTS_ACCOUNT_ID`), it refuses
   `wassel_billing_active`, so Wassel is never billed for spend it holds nothing against. An unclear read is
   `client_billing_unavailable`.
2. The copy and landing-page check (`beforeActivate` with `payer: 'client'`), which opens **no wallet hold** for a
   client-owned account. If a hold ever came back, it is released and the turn-on refused
   (`connection_mode_unavailable`).
3. One `ENABLED` call with the customer's own sign-in. A refusal is `enable_refused_client_pays` (the campaign is back
   to `PAUSED` and can be tried again); an unclear outcome is `enable_unconfirmed_client_pays` (the campaign stays
   `enable_unclear` until "Check at Google").

It skips the fee notice, the Wassel payer check, the outside-spend check and the spend watcher: no Wassel money is
at stake. The turn-on screen (`src/pages/Marketing/paidAds/GoogleCampaigns.tsx`) shows no fee notice, says Google
bills the customer's own Google Ads account and nothing is held in the Wassel wallet, shows no fee, hold or wallet
balance, and its button reads "Turn on" instead of "Hold and turn on".

**After turn-on:** pause works as before; end pauses and marks the campaign `ENDED` at once, with nothing to settle,
close or return; "Check at Google" looks for no money to release; "Update numbers" (`syncNumbersOnly` in
`spendSync.ts`, for a campaign with no hold) saves Google's daily numbers to `app_ad_insights_daily` for up to 90
Riyadh days and settles, closes and charges nothing. The campaign table's "Google cost (30 days)" and the monthly
Google Ads statement (`app_google_ads_insights`) read those daily rows, so spend reporting works without a hold.
Tests: `campaigns.test.ts`, `clientBilling.test.ts`, `spendSync.test.ts`, `googleAdsWasselPays.test.ts`,
`GoogleCampaigns.test.tsx`. Built to the published spec; not observed live.

## Fee (every Wassel-pays platform: Google, LinkedIn, TikTok, Snapchat)

The owner's decision is **no Wassel fee for now** (16 Nov). Since migration `20261118062732` (applied to TEST),
`app_private.ads_margin_factor()` returns 1 and `app_ad_holds.margin_factor` defaults to 1, so every new hold,
top-up and client-fee row charges 0%; holds opened earlier keep the factor they were opened with. The function no
longer reads the price list, whose `ads_spend` row still says 30%: nothing on the ad paths reads that row (only the
generic meter `price_for` and the operator price listing do). Making the row agree (a dated 0% row) was proposed on
29 Nov; Saad left that for a later decision, so the row stays as it is. Turning
a fee on later is a reviewed change to `ads_margin_factor()` and the fee notice, never a price-list edit alone. The
fee switch (`config/ads-fee-notice.json` `enabled`) gates the notice and what the spend screens show; at 0% the
notice drops every fee line. Checks: `api/_lib/platformData/activationFoundation.database.test.ts` and
`googleWasselPaysSafety.database.test.ts`.

## Hard release precondition

**`wasselBillingEnabled` must not go on until all four of these are true:**

1. **A running account-wide spend check (or a capped account budget).** Built, switched off: the spend watcher
   (`api/_lib/ads/monitor.ts`, route `/api/cron/ads`, pg_cron `app-ads-monitor` every minute, migration
   `20261118062732`). For every account Wassel pays for, it re-reads the billing setup, pauses every enabled campaign
   that has no open Wassel hold (outside campaigns and Wassel campaigns whose hold has closed), settles each open hold
   from Google's cost and closes due holds. Turn-on needs a successful check of that account within five minutes
   (`requireFreshProtection`), and **Wassel cannot become the payer while the watcher is off**: `billing_setup`
   refuses with `spending_protection_unavailable` before any Google call (29 Nov). The watcher runs only with
   `config/ads-billing.json` `monitorEnabled`, `APP_ADS_MONITOR_ENABLED=true`, `ADS_MONITOR_SECRET` and the
   company's Vault `ads_monitor_enabled`, set by `scripts/marketing/ads-monitor.mjs`
   (`docs/marketing/activation-engineering.md`). It counts as running only once `ads-monitor.mjs status` shows it
   scheduled; switch it on before `wasselBillingEnabled`. What it cannot do: spend between two checks (about a
   minute) and Google's late cost corrections still land on Wassel, and an account it cannot read is reported
   (`last_error`, "Spending protection" view) but not paused. A capped `AccountBudgetProposal` would close that gap;
   it needs monthly invoicing (precondition 4); no code calls `AccountBudgetProposalService` yet.
2. **Done: Google has answered** (Google Ads API support case 3-1552000040877, asked 29 Nov, answered 3 Dec 2026):
   - **Link type:** the manager needs a *user-managed* link to a *monthly-invoicing* payments profile ("Google
     managed: no" under Billing → Payments profiles). With a Google-managed link only Google's support staff can
     create billing setups; `BillingSetupService.MutateBillingSetup` cannot.
   - **Account budgets:** billing setups, account budgets and invoices work through the API only on accounts set up
     for monthly invoicing. On an advertiser the manager pays for, `AccountBudgetProposalService` can create and lower
     a budget when the caller has enough access on the paying manager and `login-customer-id` is the manager.
   - **Unlinking:** if the advertiser unlinks from the paying manager (or the manager chain breaks), the APPROVED
     billing setup is deactivated and the advertiser's ads stop at once.
   - **Ending a setup:** `MutateBillingSetup` has only create and remove. Remove cancels a PENDING setup or an
     APPROVED one with a future start; on a started APPROVED setup it fails with
     `BillingSetupError.CANNOT_REMOVE_STARTED_BILLING_SETUP`.
3. **Done:** the 30-day connection purge deletes identifying connection data on day 30 even while a hold is open,
   keeping only the accounting link (billing link, hold, spend and campaign ids). Migration `20261118062732`
   (`social_connections_purge_revoked`, live on TEST; its body matches the file) erases the revoked sign-in, its
   customers, their details and Vault tokens, and clears the chosen account; `app_google_ads_billing_links`,
   `app_ad_holds`, `app_ad_spend_daily` and `app_ad_platform_objects` stay. Check:
   `api/_lib/platformData/googleWasselPaysSafety.database.test.ts`.
4. **Not met: a monthly-invoicing payments profile, linked user-managed to manager 952-512-3282** (from Google's
   answer to precondition 2). Google's invoicing application (seen 29 Nov) asks for a business registered for at
   least a year, a Google Ads account active for at least a year, USD 5,000 a month in 3 of the last 12 months, and a
   credit check. Wassel meets none of these today, so this is realistically a year or more away. Until then the
   first customers pay Google themselves (decision C).

Enabling the billing switch is a separately reviewed capability change.

## Flow

1. **Choose the account.** `app_google_ads_campaign_account` identifies the customer, never the request body. Its
   customer row and Google login must be `connected`; the customer must be directly readable, non-manager,
   `client_owned`, and use SAR. Campaign start/end input is Riyadh wall time because this customer record has no
   time-zone field. Campaign currency comes from the customer, not user input. The existing choose/re-add database
   functions refuse to change the selected Google account while a Google hold is open (`campaigns_active`), including
   when a stale choice must be retained for hold protection.
2. **Create paused.** `POST /api/google-ads` action `create_paused` takes the readable Wassel campaign UUID, a
   positive two-decimal lifetime budget, start/end, 1–20 keywords, 3–15 headlines, 2–4 descriptions and an HTTPS
   landing page. The adapter creates the total campaign budget (`CUSTOM_PERIOD` and `totalAmountMicros`), paused
   Search campaign, ad group, keywords and responsive search ad. The ad group and ad are enabled inside the paused
   campaign, which therefore cannot serve. Durable checkpoints prevent a blind duplicate create or enable. Creation
   never falls back to manager credentials.
3. **Link the manager.** `billing_link` first reads the link and billing state. If needed, Wassel's manager invites
   the client, then the client's own fresh token accepts the returned numeric manager-link id. Only a later GAQL
   readback can record `active`. Any non-2xx invite response causes a link readback before another decision, since
   the exact existing-link error strings are not established. A refused/inactive/unknown link is not re-invited
   blindly, and the card offers the appropriate Google Ads/support next step instead of another invitation.
4. **Make Wassel the payer.** The confirmation explicitly says Wassel will pay for the whole account and campaigns
   outside Wassel are not allowed. With an active link, `billing_setup` first reads all `ENABLED` campaigns and
   refuses `other_campaigns_running`, listing non-Wassel campaign names, before listing payments accounts or making
   a billing mutation. It then selects exactly the configured dashed payments-account id whose paying manager is
   Wassel's manager and whose currency is SAR. It creates a setup using that resource and `startTimeType: NOW`; it
   never sends `paymentsAccountInfo` or creates a new payments account. `billing_recheck` reads both manager link and
   billing setup again, considering only the exact configured payments resource, never a fallback client setup.
   `APPROVED_HELD` is recorded but does not establish Wassel as payer. An `APPROVED` setup must also have started and
   be `FOREVER` or end after the current Riyadh wall time; its account time zone is assumed to be Asia/Riyadh.
   Another payer produces `billing_status = none` and a plain-language mismatch explanation, not a provider code.
5. **Accept the fee.** `/api/ads-fee-notice?route=google_ads` returns the live fee
   `round((app_private.ads_margin_factor() - 1) * 100, 2)`, notice version `2026-11-17` and acceptance. Acceptance
   is route-, version- and exact-fee-specific, idempotent, and rejects a stale fee. A missing acceptor name falls
   back to “A team member”, never an email address. The fee route type leaves room for LinkedIn later, but this route
   currently accepts only `google_ads`. Both the enabled notice switch and current acceptance are mandatory for
   turn-on; switching the notice off blocks activation with `fee_notice_required`.

   The bilingual notice says Wassel pays for the whole account, outside campaigns are forbidden and paused if found,
   paused campaigns remain held until settlement or their end date, settlement uses Google's reported cost, early
   ending returns unused money, and amounts exclude VAT which is added per Wassel's terms. It displays the configured
   terms URL host and path and uses spaced bullets and Western digits. **The owner must approve the final wording and
   VAT treatment before the notice switch goes on.**
6. **Turn on.** `activate` checks, in order: the enabled and accepted current fee; live manager link plus a currently
   effective `APPROVED` billing setup on exactly the configured payments resource, with no sticky stop request; the
   chosen connected customer; and no spend outside Wassel's campaigns. Only then does `beforeActivate` open the full
   lifetime-budget-plus-fee wallet hold with `payer: 'wassel'`, even though the account is client-owned. Only after
   the hold does the adapter send the ENABLED mutate; ENABLE never uses the manager-token fallback. A definite
   refusal restores durable `PAUSED`, cancels the hold, and answers `enable_refused`. `hold_released` is true only
   when cancellation returned `ok === true`; every other result reports `hold_kept`. An unclear outcome keeps the
   hold and durable `enable_unclear`, answers 409 `enable_unconfirmed`, and never sends a second ENABLED blindly.

   The confirmation shows the lifetime budget, separately formatted Wassel fee and percentage, exact two-decimal
   hold, and available balance from the existing wallet summary. An unavailable balance blocks confirmation and has
   Retry. A balance below the hold disables turn-on and links to the existing Plan settings top-up page. These
   browser checks supplement, rather than replace, the server's wallet hold.
7. **Check outside spend.** Before turn-on, single-hold sync, and batch sync, account-wide GAQL selects campaign id,
   campaign name, `segments.date`, and cost micros. The window ends today in Asia/Riyadh and starts at the later of
   today minus 29 Riyadh days and the selected BillingSetup's `startDateTime`. Positive cost on a campaign absent
   from Wassel's durable registry blocks turn-on with `outside_spend`, returning names, aggregate costs and clear
   dates. A clear date is the latest positive-spend date plus 30 days; past spend cannot be undone.

   Single sync completes this check before reading or settling the hold. Batch sync checks each affected customer
   once before the first settlement. During sync, Wassel pauses each outside campaign through the manager token and
   active manager link (`login-customer-id = manager`) with the documented status-only campaign mutate. It writes
   `app_google_ads_outside_spend_events` including name, aggregate cost, window, clear date, pause outcome and detail;
   failed pauses are not presented as successful. The campaign view reads only the chosen customer's events through
   the `campaigns.view`-checked RPC and shows the warning and clear date. Invalid/unreadable reports and audit-write
   failures fail closed.
8. **Settle, pause and recheck.** After the outside-spend check, `sync` reads daily spend from the hold's Riyadh
   opening day through today, limited to 90 days, upserts `app_ad_insights_daily`, calls `recordDailySpend`, and then
   `closeDueHolds`. Actual Google spend plus the same fee is settled daily; over-budget handling pauses the campaign
   and the closing RPC releases the unused remainder. `syncAllGoogleHolds` isolates failures per hold. Pause, status
   reads and spend reads use the manager token through the active manager link when the client token or selected
   choice has disappeared; creation and ENABLE do not. Pause tells the user unused money returns after settlement or
   the end date.

   `recheck` reads live status. ENABLED keeps the hold. PAUSED cancels an open hold only when the durable state was
   `enabling` or `enable_unclear`, the hold is at least three hours old, no spend was previously settled, and a fresh
   read from the hold's opening Riyadh day through today returns zero cost. Recheck upserts those rows either way.
   Positive spend keeps the hold and runs normal settlement. A previously ENABLED campaign never releases its hold
   merely because settlement has not run. An unclear read or failed cancellation keeps the hold.
9. **End early and return unused money.** `end_campaign` requires confirmation and `campaigns.push`. After a confirmed
   pause it sets the service-role-only, idempotent `early_close_requested_at` marker, performs the outside-spend check
   and full spend sync, and records durable `ending`. It does not close the hold in this action. An unclear pause stops
   before the marker or sync; a later failure keeps the hold and best-effort durable `ending` state. `ending` and
   `ENDED` cannot be activated, and PAUSED/ENABLED provider readbacks cannot reopen them. They are Wassel workflow
   states, not claimed Google status values.

   `closeDueHolds` selects a marked open hold after 24 hours, syncs Google's latest reported cost with recursive closing
   disabled, then calls `app_ad_hold_close`; cost reported after the pause but before that close is therefore settled.
   Before 24 hours the RPC returns `early_close_not_due` without changing the hold. A successful Google close records
   durable `ENDED`. Holds closing normally after their end plus three days behave as before, including Meta.
10. **Stop Wassel paying.** The operator action needs `ads.wassel_billing_setup` and confirmation. It remains
    available for the selected readable client-owned customer after client-token revocation. It skips ENDED, REMOVED
    and confirmed-paused `ending` Wassel campaigns, pauses every other registered Wassel campaign through the dedicated
    manager helper, and also finds, pauses and audits every ENABLED outside campaign. One unconfirmed pause does not
    prevent the other attempts. Wassel saves sticky `stop_requested` and reports the unconfirmed campaign ids/names;
    it does not read or mutate BillingSetup after that failure.

    After all pauses are confirmed, Wassel re-reads the raw BillingSetup. A PENDING setup or an APPROVED setup whose
    start is in the future is removed with the documented
    `{operation:{remove:"customers/{CLIENT}/billingSetups/{ID}"}}` body, manager token and explicit
    `login-customer-id: {MANAGER}`; the returned resource must match. Billing mutations still require a connected
    chosen customer.

    For an active APPROVED setup, **there is no API operation that terminates it** (Google, 3 Dec 2026: remove
    fails with `CANNOT_REMOVE_STARTED_BILLING_SETUP`; the only API-side end is unlinking the customer from the
    manager, which also stops its ads at once). Wassel sends no termination call, records sticky `stop_requested`, blocks all subsequent turn-on/setup attempts, and tells the
    operator to end the setup in Google Ads billing settings or through Google support. Stopping cannot undo past
    spend. This is a local block, not proof that Google has stopped billing.

The campaign screen shows the chosen customer, missing fee/billing steps, held and charged amounts, and the last
30 Riyadh days of Google cost, clicks and impressions. It has no campaign-id column or raw currency code. Its primary
action is contextual: fee acceptance while the notice is pending, or “Hold and turn on” in the confirmation; row and
new-campaign actions are secondary. The form uses `noValidate`, places errors under their own fields, and labels
match types in Arabic and English with a hint. Connections keeps the dashed manager id inside a details disclosure,
explains pending states and next steps, and lays out billing buttons with inline-flex/nowrap. Arabic and English
refusal text hides internal codes, and numbers use Western digits.

## Switches and environment

All new switches default to off. An off route returns 503 before authentication, a database read/write or a Google
call; the corresponding UI renders nothing. In the browser, absent `process.env` means config-only gating so the
compiled service switches work; server routes retain every environment check.

| Setting | Required effect |
| --- | --- |
| `config/google-ads-wassel-pays.json` `campaignsEnabled` | Must be `true` with the existing `google_ads` ads platform switch and `APP_GOOGLE_ADS_CAMPAIGNS_ENABLED=true`. |
| `config/google-ads-wassel-pays.json` `wasselBillingEnabled` | Must be `true` with campaigns, `APP_GOOGLE_ADS_BILLING_ENABLED=true`, and a valid manager id. **Off until the spend watcher is running (precondition 1) and the manager has a user-managed monthly-invoicing payments profile (precondition 4). Precondition 2 (Google's answers) is met since 3 Dec 2026; precondition 3 (the day-30 purge) by `20261118062732`.** |
| `config/google-ads-wassel-pays.json` `clientPaysEnabled` | The customer pays Google from its own Google Ads account (decision C). Must be `true` with campaigns and `APP_GOOGLE_ADS_CLIENT_PAYS_ENABLED=true`; needs no manager id, fee notice, holds or watcher. Off on 29 Nov 2026. See "Customer pays Google: the turn-on path". |
| `config/ads-fee-notice.json` | `enabled` controls the fee route/UI and is mandatory for a Wassel-paid campaign turn-on; `version` and the configured HTTPS `termsUrl` identify the notice. Owner approval of final wording and VAT treatment is required before enabling. |
| `config/ad-platforms.json` and `APP_GOOGLE_ADS_ENABLED=true` | Existing Google Ads platform gate; unchanged by this feature. |
| Existing Connect switches and Google OAuth connection | Supply the chosen client customer and its renewable token. |
| `config/ads-billing.json` `holdsEnabled` / `settlementEnabled`, `APP_ADS_HOLDS_ENABLED=true` | Required for the wallet hold and daily settlement. No new wallet table is added. |
| `config/ads-billing.json` `monitorEnabled`, `APP_ADS_MONITOR_ENABLED=true`, `ADS_MONITOR_SECRET`, Vault `ads_monitor_enabled` | The spend watcher (precondition 1). Required for `billing_setup` and for turn-on. |
| `APP_GOOGLE_ADS_MANAGER_ID` | Ten digits without hyphens; identifies Wassel's manager. Non-secret but never hardcoded. |
| `APP_GOOGLE_ADS_MANAGER_REFRESH_TOKEN` | Secret refresh token of Wassel's Google user that administers that manager. Never logged or returned. |
| `APP_GOOGLE_ADS_CLIENT_ID`, `APP_GOOGLE_ADS_CLIENT_SECRET` | Existing OAuth client credentials used for the manager's token exchange. |
| `APP_GOOGLE_ADS_PAYMENTS_ACCOUNT_ID` | Existing payments account in `1234-5678-9012-3456` form. The listed resource must also match Wassel's manager and SAR. |

The manager token exchange is cached until five minutes before expiry, single-flight, and times out after 15
seconds. The service-role database functions and exact server/egress gates enforce access independently of hidden
buttons. Permissions are `campaigns.view` (campaign reads/sync/outside-spend audit), `campaigns.push`
(create/pause/recheck/end), `campaigns.activate` (turn on), `ads.fee_notice_accept` (fee acceptance), and
`ads.wassel_billing_setup` (billing view/actions/stop). Both API routes independently require the `paid_ads` module
after authentication and permission checks, and return its refusal before constructing the service database client
or running an action. Migration `20261116300100_google_wassel_pays.sql` seeds the two new permissions from the
closest existing roles, adds billing-start/stop and outside-spend audit state, and adds the explicit early-close
marker. **20261116300100 is applied to TEST through the release of 17 Nov (connector-2026-11-17T10:54:22.251Z-7dd2f8e85c7c); not applied to production.**

## Refusal codes

The UI translates these into plain Arabic and English; unknown codes get a non-retrying generic message.

- Switches/setup: `google_campaigns_disabled`, `google_billing_disabled`, `fee_notice_disabled`,
  `fee_notice_unavailable`, `manager_not_configured`, `manager_token_unavailable`, `payments_account_missing`,
  `managed_holds_disabled`, `platform_billing_unavailable`, `connection_mode_unavailable`, `egress_refused`.
- Fee/account/payer: `fee_notice_required`, `fee_changed`, `customer_not_connected`, `currency_not_sar`,
  `wassel_not_payer`, `manager_link_required`, `manager_link_not_pending`, `manager_link_unconfirmed`,
  `billing_setup_unconfirmed`, `billing_link_unavailable`, `billing_stop_requested`, `billing_stop_unconfirmed`.
- Customer pays Google: `client_billing_missing`, `client_billing_unavailable`, `wassel_billing_active`,
  `enable_refused_client_pays`, `enable_unconfirmed_client_pays`. Refusals from that path carry `payer: "client"`.
- Outside campaigns: `other_campaigns_running`, `outside_spend`, `outside_spend_unavailable`,
  `outside_spend_log_unavailable`.
- Provider and campaign state: `google_response_invalid`, `google_request_refused`, `google_unavailable`,
  `campaign_unavailable`, `campaign_not_found`, `campaign_not_readable`, `campaign_state_unclear`, `enable_refused`,
  `enable_unconfirmed`, `pause_unconfirmed`, `early_close_failed`, `preflight_blocked`.
- Holds/settlement: `hold_required`, `hold_closed`, `hold_not_found`, `hold_unavailable`, `wallet_insufficient`,
  `wallet_unavailable`, `campaign_binding_required`, `invalid_lifetime_budget`, `campaign_end_required`,
  `close_too_early`, `early_close_not_due`, `invalid_daily_spend`, `insights_unavailable`.
- Request/access/module: `invalid_request`, `invalid_json`, `body_too_large`, `invalid_route`,
  `method_not_allowed`, `sign_in_required`, `permission_required`, `backend_unavailable`, `network`,
  `MODULE_NOT_IN_PLAN` / `module_not_in_plan`, `MODULE_STATE_UNAVAILABLE`. Batch sync records `sync_failed` for an
  unexpected per-hold failure.

## Safety boundaries and unresolved questions

- Each Wassel campaign has a Google total-budget cap equal to its wallet-held lifetime budget. There is no claim of
  an account-wide hard cap; the spend watcher is the account-wide check (precondition 1).
- **Answered by Google (3 Dec 2026, precondition 2):** account budgets need monthly invoicing; a started APPROVED
  billing setup cannot be removed by API, and unlinking stops the customer's ads at once. So moving a customer from
  "Wassel pays" back to "customer pays" needs the customer's own billing ready first.
- **NOT IN DOCS:** whether an existing approved client billing setup can switch to Wassel's manager payments account
  using `NOW`; REST JSON response examples for the manager invite,
  client accept, payments-account list and BillingSetup create/remove; and exact already-existing-link error strings.
  No unobserved response or termination operation is invented.
- Only the documented v26 campaign/search/billing calls and exact manager/token endpoints are permitted. Customer
  billing mutations are bound in the permit path to the chosen connected customer. Manager fallback is restricted to
  the active-linked customer's campaign search and status pause, never create/ENABLE. Query strings, wrong
  hosts/methods/ids, additional path segments and `:moveManagerLink` are refused.
- The person can press **Update numbers** at any time. The spend watcher (`app-ads-monitor`) also settles open holds
  every minute once it is switched on (precondition 1). No external service, scheduler or deployment is activated by
  this code.
- **Owner decision required before the billing switch goes on:** who pays outside spend that already happened.
- Owner inputs before any live trial: satisfy the hard release precondition (Google's account-budget answer is in since 3 Dec 2026);
  approve final fee wording/VAT treatment; supply the manager and existing SAR payments account, manager user's OAuth
  credentials/access, connected chosen client customer, funded/test wallet configuration and reviewed terms; apply
  the migration through the reviewed release process; and obtain Google Ads API **Basic** access suitable for
  BillingSetup (Explorer excludes billing). Confirm the unresolved billing-switch behavior with Google before relying
  on it.

---

# Wassel pays for LinkedIn ads (B14 LinkedIn, B24)

A switched-off capability for a client's own LinkedIn ad account. The client keeps the account; Wassel's member
becomes its billing admin, so LinkedIn bills Wassel, and the client's wallet is held before any campaign turns on.
It mirrors the Google flow above, step for step, and follows the LinkedIn contracts in
[platforms/linkedin.md](platforms/linkedin.md) section 10 ("Ads writes"). Built with fakes only; **no live LinkedIn
call, account or deployment has been verified.**

## Hard release preconditions for `wasselBillingEnabled`

**`config/linkedin-ads-wassel-pays.json` `wasselBillingEnabled` must not go on until all of these are true:**

1. **Invoicing or an owner decision on card billing.** LinkedIn's monthly invoicing needs the ad accounts in
   Wassel's Business Manager to have "spent at least $3,000 on LinkedIn Ads in two consecutive months during the
   last year" (USD 3,000 a month for 2 consecutive months; [a421456](https://www.linkedin.com/help/lms/answer/a421456)),
   or a Business Manager that already has invoicing; new applicants go through LinkedIn support or sales. Until
   then LinkedIn charges the billing admin's card. The owner either has invoicing approved for Wassel's Business
   Manager, or decides in writing that Wassel's card carries every client's spend until invoicing.
2. **An outside-spend check on a schedule, or an account-level cap.** The turn-on refusal and the "Update numbers"
   check below are manual. Before Wassel pays, either a reviewed scheduled job runs the outside-spend check and
   pause for every Wassel-paid account, or an account-level total budget capped to the open holds is in place.
   The scheduled spend watcher (`app-ads-monitor`, precondition 1 of the Google section) is built, switched off, and
   covers ad accounts where Wassel is billing admin. LinkedIn documents no account-level budget field among those read.
3. **The day-30 purge keeps only the accounting link.** The chosen-account row is deleted with the LinkedIn sign-in
   by the 30-day connection purge (cascade); holds, spend and campaign ids stay. Since `20261118062732` the purge deletes
   identifying LinkedIn connection data on day 30 even while a hold is open (as for Google's precondition 3).
4. **LinkedIn has answered L3** (`Docs/build-plans/platform-applications.md` 8.7): whether Wassel's member may be
   billing admin on ad accounts clients own, paying by card until invoicing; whether the role can be granted by API;
   and whether invoicing is available for a Saudi billing region in SAR.
5. **Owner inputs:** Wassel's billing-admin member (`APP_LINKEDIN_ADS_BILLING_ADMIN_PERSON`, `urn:li:person:…`, and
   the display name clients search for, `APP_LINKEDIN_ADS_BILLING_ADMIN_NAME`); that member's 60-day access token with
   `rw_ads` and `r_ads_reporting` (`APP_LINKEDIN_ADS_WASSEL_ACCESS_TOKEN`, renewed by hand: LinkedIn offers
   programmatic refresh only to "a limited set of partners"); the payment method that member enters after each
   billing-admin change; approval of the fee notice's LinkedIn wording and VAT treatment; LinkedIn Advertising API
   access (Development tier covers 5 ad accounts; Standard beyond); who pays outside spend that already happened.
6. **Wassel's billing hand-off.** After each client makes Wassel billing admin, LinkedIn holds the account
   (`BILLING_HOLD`) until Wassel's member enters payment details in Campaign Manager. The screen tells the client this
   is Wassel's step. A named Wassel person and a same-working-day routine for it must exist; nothing in the app alerts
   Wassel today.
7. **An operator list of stops.** "Stop Wassel paying" records a sticky stop per ad account, and the client is asked to
   remove Wassel as billing admin. There is no Wassel-side screen listing stopped accounts still waiting for that
   removal; until one exists, an operator reads `app_linkedin_ads_billing_admin` (status `stop_requested`,
   `removed_confirmed_at` empty) as part of the routine above, and removes Wassel's card from those accounts.

These preconditions are not implemented by this release. Enabling the billing switch is a separately reviewed
capability change.

## Flow

1. **Connect with the ads scopes.** While LinkedIn ads is on, the LinkedIn sign-in also asks for `rw_ads` and
   `r_ads_reporting`. A Page connection made earlier has neither, and LinkedIn invalidates old tokens when the scope
   set changes, so **existing Page connections must reconnect**; Connections says "Reconnect LinkedIn" until they do.
2. **Choose the ad account (B24 step 1; on with `campaignsEnabled`).** `/m/connections` lists the member's ad accounts live
   (`adAccountUsers?q=authenticatedUser`, then each `adAccounts/{id}`). Only an `ACTIVE`, non-test, SAR account on
   which the member's role can write (billing admin, account, campaign or creative manager) can be chosen
   (`marketing.connections_manage`). `app_linkedin_ads_account_choose` stores it and refuses to move to another
   account while a LinkedIn hold is open (`campaigns_active`).
3. **Make Wassel billing admin (B24 step 2).** The screen walks the client through LinkedIn's own Campaign Manager:
   Account settings → Manage access; add Wassel's member as Account manager (LinkedIn requires that first); change
   its role to Billing admin. LinkedIn then puts the account on billing hold until Wassel enters payment details.
   **Check again** (`ads.linkedin_billing_admin`) reads `adAccountUsers?q=accounts` with the client's token and
   `servingStatuses`, and records `wassel`, `not_wassel` or `unreadable` (`app_linkedin_ads_billing_admin_record`).
   Wassel never writes `adAccountUsers`: no API for this step is documented.
4. **Create paused.** One LinkedIn run per Wassel campaign. Wallet holds are one per (platform, Wassel campaign), so
   once a hold was ever opened for a Wassel campaign on LinkedIn (open, closed or cancelled) the server refuses a new
   create with `campaign_used` ("already used on LinkedIn; create a new Wassel campaign for another LinkedIn run")
   before anything is sent. A live LinkedIn campaign answers `already_created` first, since it can still be turned
   on or ended. The picker leaves out both. The create checkpoints are per
   attempt (`linkedin:{ref}:campaign`, then `linkedin:{ref}:a1:campaign`, …): an unclear answer keeps its attempt and
   is never resent; a fresh attempt follows only a definite create refusal, or a campaign that ended without ever
   being held. A refused attempt may leave an empty campaign group or a DRAFT campaign at LinkedIn; neither can
   serve, and the half-made campaign is marked `superseded` and leaves the list.
   Inputs: `POST /api/linkedin-ads` `create_paused` (`campaigns.push`) takes the Wassel campaign, a
   two-decimal lifetime budget, start and end (Riyadh wall time, sent as epoch ms), language (Arabic or English),
   1–10 locations from the LinkedIn typeahead and a Page post link. It creates an ACTIVE campaign group whose total
   budget is the cap, a DRAFT campaign with the same total budget and lifetime pacing, and a DRAFT creative
   sponsoring the post. Each step is checkpointed first (`app_ad_platform_objects`); an unclear answer is never
   resent. The form shows LinkedIn's anti-discrimination notice with its link.
5. **Accept the fee.** Turn-on requires the fee notice, as for Google. At a 0% fee (the owner's "no fee for now") the
   notice and the turn-on dialog drop every fee line and say only who pays and what is held. The same fee notice as
   Google, route `linkedin` (`/api/ads-fee-notice?route=linkedin`, served
   for LinkedIn only while LinkedIn campaigns are on), naming LinkedIn and Wassel as billing admin.
6. **Turn on** (`campaigns.activate`), in order: fee switch and current acceptance; `wasselBillingEnabled`; a fresh
   billing-admin read that says Wassel, with no stop and no `BILLING_HOLD`; the chosen account matches; no outside
   spend; then the wallet hold of budget × (1 + fee) with `payer: 'wassel'`; then the creative's `intendedStatus`
   and the campaign's `status` go `ACTIVE`. A definite refusal restores `PAUSED` and cancels the hold
   (`enable_refused`). That Wassel campaign then cannot turn on again on LinkedIn (its one hold is used), and the
   message says to create a new Wassel campaign (owner decision; Google behaves the same and says so too); an unclear answer keeps the hold and `enable_unclear` (`enable_unconfirmed`), and **Check at
   LinkedIn** (`recheck`) releases it only after three hours with zero reported cost, as for Google.
7. **Outside spend.** Before turn-on, on **Update numbers** and on end-early, `adAnalytics` by account
   (`pivot=CAMPAIGN`, daily, UTC) finds cost on campaigns not in Wassel's registry over the last 30 UTC days,
   starting no earlier than when Wassel was first read back as billing admin. Turn-on refuses with `outside_spend`;
   sync pauses those campaigns with Wassel's token and writes `app_linkedin_ads_outside_spend_events` (name, cost,
   window, clear date, pause outcome). An unreadable report fails closed.
8. **Settle, pause, end.** Sync reads the campaign's daily `costInLocalCurrency`, upserts `app_ad_insights_daily`,
   settles through `recordDailySpend` (over budget pauses the campaign) and `closeDueHolds`. **End and return unused
   money** pauses, marks the early-close request, settles now, and leaves the hold for `app_ad_hold_close`, which
   this release's migration lets LinkedIn use like Google: after 24 hours the cost is read again and the remainder
   released; the campaign then reads `ENDED`.
9. **Wassel-only pause helper.** When the client's token is gone, Wassel's own billing-admin token may read campaign
   status and reports and send only `{"patch":{"$set":{"status":"PAUSED"}}}`, on an account where Wassel was read
   back as billing admin at least once (`permitsLinkedinWasselFallback`); a report by campaign must name a campaign
   registered under that account. This stays allowed after a later read says Wassel is no longer billing admin, or
   after a stop: it can only read and pause, and LinkedIn itself refuses Wassel's token once Wassel is removed.
   It never creates or turns anything on.
10. **Stop Wassel paying** (`ads.linkedin_billing_admin`, confirmed). Offered whenever Wassel was read back as billing
    admin and no stop is recorded, whatever the latest read or the billing switch says, and still after the client
    disconnects LinkedIn (it acts on the billing-admin row, by ad account). It pauses every Wassel campaign (falling
    back to Wassel's status-only pause), requests early close on every open hold so unused money returns after the
    24-hour late-cost window, pauses outside campaigns with spend, and records a sticky `stop_requested`. Unconfirmed
    pauses are listed by campaign name. **Check again** stays after a stop: its read is kept in `last_read`, and the
    first read without Wassel sets `removed_confirmed_at` ("Done: Wassel is no longer billing admin"); a read with
    Wassel still there says "Still billing admin: remove it in Campaign Manager". The stop itself is never cleared.

## Switches and environment

All default to off. An off route answers 503 before sign-in, any database read or any LinkedIn call, and the
screens render nothing.

| Setting | Effect |
| --- | --- |
| `config/linkedin-ads-wassel-pays.json` `campaignsEnabled` + `config/ad-platforms.json` `linkedin.adsEnabled` + `APP_LINKEDIN_ENABLED=true` + `APP_LINKEDIN_ADS_CAMPAIGNS_ENABLED=true` | `/api/linkedin-ads`, the ads scopes, "Your LinkedIn campaigns", create/pause/end/sync, the `linkedin` fee route. |
| `billingAdminGuideEnabled` + a valid `APP_LINKEDIN_ADS_BILLING_ADMIN_PERSON` | The B24 billing-admin steps, "Check again" and "Stop Wassel paying". (Choosing the ad account comes with `campaignsEnabled`.) |
| `wasselBillingEnabled` + `APP_LINKEDIN_ADS_BILLING_ENABLED=true` | Turn-on with the hold, the Wassel-token pause, stop paying. **Off until the preconditions above hold.** |
| `APP_LINKEDIN_ADS_WASSEL_ACCESS_TOKEN` | Wassel's billing-admin member token; secret, never logged or returned. |
| `APP_LINKEDIN_ADS_BILLING_ADMIN_NAME` | Display name shown in the B24 steps. |
| `config/ads-fee-notice.json` `enabled`; `config/ads-billing.json` + `APP_ADS_HOLDS_ENABLED` | As for Google. |
| `config/social-connect.json` `linkedin.enabled`, `APP_CONNECT_ENABLED`, `APP_LINKEDIN_CLIENT_ID/SECRET` | The LinkedIn sign-in itself (unchanged). |

Permissions: `campaigns.view`, `campaigns.push`, `campaigns.activate`, `ads.fee_notice_accept` (as Google),
`marketing.connections_manage` (choose the ad account), and the new `ads.linkedin_billing_admin` (check and stop),
seeded by migration `20261117300000_linkedin_wassel_pays.sql` to the roles that manage connections. The route also
requires the `paid_ads` module. **20261117300000 is applied to TEST through the 17 Nov release
(connector-2026-11-17T15:00:45.212Z-b8d912fa1874); not applied to production.** TEST's ledger was already past this
number, so it was applied out of order there.

## Refusal codes (LinkedIn-specific)

`linkedin_campaigns_disabled`, `billing_admin_guide_disabled`, `billing_admin_not_configured`,
`billing_admin_unavailable`, `account_not_connected`, `reconnect_for_ads`, `currency_not_sar`,
`account_not_active`, `test_account`, `account_not_listed`, `campaigns_active`, `already_created`, `wassel_not_billing_admin`,
`billing_hold`, `billing_stop_requested`, `outside_spend`, `outside_spend_unavailable`,
`outside_spend_log_unavailable`, `post_required`, `linkedin_unavailable`, plus the shared hold, wallet, request,
permission and module codes listed for Google. The screens translate every code into plain Arabic and English.

## Follow-ups (spend screens)

- `/m/spend` names Wassel's fee only while the fee switch is on and the fee is above 0 (read through
  `/api/ads-fee-notice`, which spend-only roles may read), or where a row was actually charged one. The monthly
  Google statement shows actual Google cost only.
- Google transparency aggregation returns actual platform cost and delivery totals. Charged Wassel fees are
  reported from the spend statement, with no hypothetical fee calculated from Google spend.
