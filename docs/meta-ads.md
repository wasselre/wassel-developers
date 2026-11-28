# Meta advertising

Each company runs its Meta ads from its own deployment, against its own ad account. This file covers which account that is, how a campaign is created paused, how an existing campaign is changed, and what has to pass before money is spent. The step-by-step ad set and ad workflow is in [meta-workflow.md](meta-workflow.md). The Connect login is in [social-connections.md](social-connections.md), and the provider contract is in [marketing/platforms/meta.md](marketing/platforms/meta.md).

## Which ad account

The company's accounts are rows of `app_social_connections`, one registry per company database. A row holds the platform, kind (`business`, `ad_account`, `page`, `ig_account` …), the external ID, the health and the mode. Tokens are never in the row: they sit in that company's Vault, and only the service role reads them (`app_social_connection_token`).

- **Wassel-managed** (`mode = wassel_managed`): a child business and ad account provisioned under Wassel's business manager (`scripts/fleet/ads-accounts.mjs`, `api/_lib/ads/provisionCore.mjs`; still dry-run only). The registry needs exactly one connected `business` row and one connected `ad_account` row whose parent is that business. `resolveMetaConnectionConfig` (`api/_lib/meta/managed.ts`) then binds the deployment to that ad account and reads the business token from Vault.
- **Client-owned** (`mode = client_owned`): Pages and Instagram accounts found through the company's own Facebook login (Connect), and, with the B7 picker switch on (`metaAdAccountPickerEnabled`), the ad account, Page and Instagram account the company chose on `/m/connections` ([social-connections.md](social-connections.md)). Wassel never holds money for a client-owned ad account, because the company pays Meta directly.
- With no managed registry rows (and, with the picker on, no live client Meta login), the deployment falls back to its environment (`META_AD_ACCOUNT_ID` and the other `META_*` names below). An incomplete or broken managed registry fails closed instead of falling back.
- **The environment account is Wassel's own** (B7 round 1, owner-accepted judgment call): `metaConnectionMode` takes the mode from the registry, and an environment account with no registry row counts as Wassel-managed. So turning a Meta campaign on, or raising its budget, now needs the wallet holds switched on: `config/ads-billing.json` `holdsEnabled: true` **and** env `APP_ADS_HOLDS_ENABLED=true`. While either is off, Meta turn-on is refused with `managed_holds_disabled`. Before this change that account held nothing.

`guardMetaAdAccountEgress` (`api/_lib/meta/egress.ts`) runs before every other Meta allowlist. Any Graph URL naming `act_<id>` is refused unless it is the company's registered managed ad account (or, with no registry, the environment's account).

## Creating a campaign paused

Open a saved campaign and choose **Create paused campaign in Meta**. Saving a campaign locally sends nothing to Meta. The request carries only `{action, campaign_id}`; status, assets, budgets, names and objectives come from the saved record. Meta receives a parent campaign with `status=PAUSED`, the housing declaration and the saved objective (`isPausedCampaignPayload`).

Migration `20261007100044_meta_paused_campaigns.sql` keeps one receipt per local campaign with an immutable snapshot. A service-only RPC records the attempt before the HTTP call and claims the create once. A timeout or unclear answer is only rechecked, never sent again. A definite validation, auth or permission rejection may be retried by hand, at most five times. Creating and retrying need `campaigns.push`; reading needs `campaigns.view`.

## Changing an existing campaign

Marketing → Paid ads changes objects already in the company's synced ads (`app_meta_objects`): pause, turn on, rename or set a lifetime budget (`api/_lib/meta/management.ts`). Each change is one row of `app_meta_changes`, opened before Meta is called and read back afterwards. An unclear result stays open as `uncertain` and blocks a second change until it is rechecked. A change Meta still has not applied 15 minutes later is marked `not_applied`.

| Action | Permission | Switch |
| --- | --- | --- |
| Pause, rename | `campaigns.push` | `APP_META_MANAGE_ENABLED` |
| Turn on | `campaigns.activate` | `APP_META_MANAGE_ENABLED` and `APP_META_SPENDING_ENABLED` |
| Lifetime budget | `campaigns.budget` | `APP_META_MANAGE_ENABLED` and `APP_META_SPENDING_ENABLED` |
| Recheck | `campaigns.view` | none |

## Budgets

Only lifetime budgets with an end date are supported. A daily budget is refused when it is sent. A campaign whose campaign or ad sets use a daily budget can still be paused, but it cannot be turned on: change it at Meta to a lifetime budget with an end date first. Before turning on or raising a budget, `readCampaignFacts` checks that:

- the account is the connected one and uses SAR;
- the budget sits on the campaign or on its ad sets, not on both;
- every ad set has a future end date.

One budget change, and one ad set, can carry at most SAR 50,000 of lifetime budget.

## What has to pass before money is spent

Turning on and raising a budget go through these checks, on the platform lifetime budget being asked for (`beforeActivate`, `beforeBudgetIncrease` in `api/_lib/ads/billing.ts`). The Meta campaign has to match exactly one local campaign first. Nothing reaches Meta when a check refuses.

1. **Designs still match the project.** If a design's facts changed since approval (`app_marketing_object_stale`), turning on and raising are refused.
2. **Pre-flight** (`assertPreflight`, below), when turning on. A budget raise changes neither the copy nor the landing page, so it skips it.
3. **Wallet hold** for a Wassel-managed account (below).

The Paid ads dialog runs the same pre-flight in the browser when turning on (`CampaignSpendCheck.tsx`), and explains the hold and the daily-budget limit. The server decides again either way.

### Pre-flight

`src/lib/marketingCompliance/preflight.ts` holds the rules, and `api/_lib/marketingCompliance/assertPreflight.ts` loads the facts and enforces them.

- **No REGA licence check and no Wassel review** (owner, 13 November 2026). Wassel's terms make each client responsible for its own licences, and Wassel does not approve its clients' ads. Migration `20261112301100_ads_no_licence_or_review.sql` stopped `app_marketing_compliance_context` from returning licence, first-campaign and review facts. The old review and licence records (`app_ad_reviews`, `app_campaign_rega`, `mos_content.rega_ad_licence`) are kept but no longer used, and `ads.review` opens nothing.
- **Banned phrases**: the built-in list (such as guaranteed returns) plus the company's own.
- **Landing page**: the link must be a public HTTPS address. With the switch on, the server also sends one HEAD request with manual redirects and an 8-second timeout, and refuses an unreachable page.

### Wallet hold

For a Wassel-managed ad account, the wallet holds budget × (1 + the `ads_spend` margin in the price list) before Meta is called. The margin is 30% today, and it is frozen on the hold when the hold opens. No VAT is added on top: tax is collected when the wallet is topped up. A larger budget holds only the difference, at the hold's frozen margin. A client-owned account holds nothing; the environment account with no registry row is Wassel-managed and is held like one. If Meta refuses a turn-on, the hold is cancelled and the money is released. Settlement is in [ad-attribution.md](ad-attribution.md#settlement).

## Switches today

| Switch | Today |
| --- | --- |
| `config/meta-ads.json` `connectionChecksEnabled`, `pausedCampaignCreationEnabled`, `pausedWorkflowEnabled`, `managementEnabled` | On |
| `config/meta-ads.json` `writesEnabled` (generic writes; `scripts/audit-isolation.mjs` requires false) | Off |
| `config/ads-billing.json` `holdsEnabled`, `settlementEnabled`, plus env `APP_ADS_HOLDS_ENABLED` | Off |
| `config/marketing-compliance.json` `landingPageChecksEnabled`, plus env `APP_MARKETING_LANDING_CHECK_ENABLED` | Off |
| `config/marketing-compliance.json` `aiPolicyReadingEnabled` (advisory only) | Off |
| `config/social-connect.json` `connectEnabled`, `platforms.meta.enabled`, plus env `APP_CONNECT_ENABLED` | Off |
| `config/social-adapters.json` `metaOrganicEnabled`, plus env `APP_META_ORGANIC_ENABLED` | On in config since 28 Nov for the TEST recordings; off without the env flag and while automatic publishing is off |

Everything added for social and ads is off. Turning on a Wassel-managed campaign also needs the holds switch, so spending stays refused there until the wallet capability is switched on. That now includes the environment's own Meta account (above): **Meta turn-on needs `holdsEnabled` and `APP_ADS_HOLDS_ENABLED=true`.**

Server environment names only, never values: `META_APP_ID`, `META_APP_SECRET`, `META_SYSTEM_USER_TOKEN`, `META_AD_ACCOUNT_ID`, `META_PAGE_ID`, `META_INSTAGRAM_ID`, `META_INSTAGRAM_HANDLE`, `META_GRAPH_VERSION`, `APP_META_DRAFTS_ENABLED`, `APP_META_WORKFLOW_ENABLED`, `APP_META_MANAGE_ENABLED`, `APP_META_SPENDING_ENABLED`, `APP_ADS_HOLDS_ENABLED`, `APP_MARKETING_LANDING_CHECK_ENABLED`. Each company sets its own in its own deployment. Tokens and secrets stay in the server's secret store or Vault, never in `VITE_` variables, source, the browser or API responses.

## Modules and permissions

- `paid_ads`: `/api/meta`, the spend statement, the `ads.*` keys (`ads.spend_view`; `ads.review` is retired) and the Meta, ad-platform, billing and compliance configs.
- `social_publishing`: organic posting (`publishing.*`, bundle.social and the social adapters).
- `marketing`: the workspace itself, `campaigns.*` and `marketing.connections_manage`. One connections page serves organic and ad accounts, and each login then needs the service modules its scopes serve (`api/_lib/connect/modules.ts`).

Migration `20261112301000_social_ads_modules.sql` assigns those three keys to their modules.

## Statement

`/m/spend` (permission `ads.spend_view`, RPC `app_ad_spend_statement`) shows each campaign's platform spend and Wassel's fee as separate lines, with their total. It is read-only and does not need the wallet capability.

## Checks

`node scripts/meta-ads/test-database.mjs`, `node scripts/meta-ads/check-native.mjs` and the focused tests beside `api/_lib/meta/*`, `api/_lib/ads/billing.ts` and `api/_lib/marketingCompliance/`. `node scripts/meta-ads/check-live.mjs` uses Meta's `validate_only` and creates nothing. Run it only where that company's Meta server settings are.
