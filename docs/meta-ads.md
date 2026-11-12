# Meta advertising

Each company runs its Meta ads from its own deployment, against its own ad account. This file covers which account that is, how a campaign is created paused, how an existing campaign is changed, and what has to pass before money is spent. The step-by-step ad set and ad workflow is in [meta-workflow.md](meta-workflow.md). The Connect login is in [social-connections.md](social-connections.md), and the provider contract is in [marketing/platforms/meta.md](marketing/platforms/meta.md).

## Which ad account

The company's accounts are rows of `app_social_connections`, one registry per company database. A row holds the platform, kind (`business`, `ad_account`, `page`, `ig_account` …), the external ID, the health and the mode. Tokens are never in the row: they sit in that company's Vault, and only the service role reads them (`app_social_connection_token`).

- **Wassel-managed** (`mode = wassel_managed`): a child business and ad account provisioned under Wassel's business manager (`scripts/fleet/ads-accounts.mjs`, `api/_lib/ads/provisionCore.mjs`; still dry-run only). The registry needs exactly one connected `business` row and one connected `ad_account` row whose parent is that business. `resolveMetaConnectionConfig` (`api/_lib/meta/managed.ts`) then binds the deployment to that ad account and reads the business token from Vault.
- **Client-owned** (`mode = client_owned`): Pages and Instagram accounts found through the company's own Facebook login (Connect). Wassel never holds money for them, because the company pays Meta directly.
- With no managed registry rows, the deployment falls back to its environment (`META_AD_ACCOUNT_ID` and the other `META_*` names below). An incomplete or broken managed registry fails closed instead of falling back.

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

Turning on and raising a budget go through the same checks, judged on the platform lifetime budget being asked for (`beforeActivate`, `beforeBudgetIncrease` in `api/_lib/ads/billing.ts`). The Meta campaign has to match exactly one local campaign first. Nothing reaches Meta when a check refuses.

1. **Designs still match the project.** If a design's facts changed since approval (`app_marketing_object_stale`), turning on and raising are refused.
2. **Pre-flight** (`assertPreflight`, below).
3. **Wallet hold** for a Wassel-managed account (below).

The Paid ads dialog runs the same pre-flight in the browser (`CampaignSpendCheck.tsx`). It shows what is missing, lets a campaign manager (`campaigns.manage`) record the campaign's licence, and sends the campaign for Wassel review at the amount being asked for. The server decides again either way.

### Pre-flight

`src/lib/marketingCompliance/preflight.ts` holds the rules, and `api/_lib/marketingCompliance/assertPreflight.ts` loads the facts and enforces them.

- **REGA licence**, required for property ads, with no override. It must be 7 to 12 digits.
  - For a post, the licence comes from the content's licence field or the project card (`records.data.rega_ad_licence`), and the number must appear in the caption (or the picture must be marked as carrying it).
  - For a campaign, the licence comes from the campaign manager's confirmation in `app_campaign_rega` (licence and "shown in the ads"), falling back to the project card.
- **Banned phrases**: the built-in list (such as guaranteed returns) plus the company's own.
- **Wassel review**, for a company's first campaign and for any campaign of SAR 5,000 or more. A company cannot loosen either rule: its stored threshold can only be lower. An approval covers only the amount it was given for, so a larger budget needs a new one. Only a system owner who holds `ads.review` can decide, and never on their own request. The queue is `/m/ad-reviews`.
- **Landing page**: the link must be a public HTTPS address. With the switch on, the server also sends one HEAD request with manual redirects and an 8-second timeout, and refuses an unreachable page.

### Wallet hold

For a Wassel-managed ad account, the wallet holds budget × (1 + the `ads_spend` margin in the price list) before Meta is called. The margin is 30% today, and it is frozen on the hold when the hold opens. No VAT is added on top: tax is collected when the wallet is topped up. A larger budget holds only the difference, at the hold's frozen margin. A client-owned account, or an account with no registry row, holds nothing. If Meta refuses a turn-on, the hold is cancelled and the money is released. Settlement is in [ad-attribution.md](ad-attribution.md#settlement).

## Switches today

| Switch | Today |
| --- | --- |
| `config/meta-ads.json` `connectionChecksEnabled`, `pausedCampaignCreationEnabled`, `pausedWorkflowEnabled`, `managementEnabled` | On |
| `config/meta-ads.json` `writesEnabled` (generic writes; `scripts/audit-isolation.mjs` requires false) | Off |
| `config/ads-billing.json` `holdsEnabled`, `settlementEnabled`, plus env `APP_ADS_HOLDS_ENABLED` | Off |
| `config/marketing-compliance.json` `landingPageChecksEnabled`, plus env `APP_MARKETING_LANDING_CHECK_ENABLED` | Off |
| `config/marketing-compliance.json` `aiPolicyReadingEnabled` (advisory only) | Off |
| `config/social-connect.json` `connectEnabled`, `platforms.meta.enabled`, plus env `APP_CONNECT_ENABLED` | Off |
| `config/social-adapters.json` `metaOrganicEnabled`, plus env `APP_META_ORGANIC_ENABLED` | Off |

Everything added for social and ads is off. Turning on a Wassel-managed campaign also needs the holds switch, so spending stays refused there until the wallet capability is switched on.

Server environment names only, never values: `META_APP_ID`, `META_APP_SECRET`, `META_SYSTEM_USER_TOKEN`, `META_AD_ACCOUNT_ID`, `META_PAGE_ID`, `META_INSTAGRAM_ID`, `META_INSTAGRAM_HANDLE`, `META_GRAPH_VERSION`, `APP_META_DRAFTS_ENABLED`, `APP_META_WORKFLOW_ENABLED`, `APP_META_MANAGE_ENABLED`, `APP_META_SPENDING_ENABLED`, `APP_ADS_HOLDS_ENABLED`, `APP_MARKETING_LANDING_CHECK_ENABLED`. Each company sets its own in its own deployment. Tokens and secrets stay in the server's secret store or Vault, never in `VITE_` variables, source, the browser or API responses.

## Modules and permissions

- `paid_ads`: `/api/meta`, the review queue and the spend statement, the `ads.*` keys (`ads.review`, `ads.spend_view`) and the Meta, ad-platform, billing and compliance configs.
- `social_publishing`: organic posting (`publishing.*`, bundle.social and the social adapters).
- `marketing`: the workspace itself, `campaigns.*` and `marketing.connections_manage`. One connections page serves organic and ad accounts, and each login then needs the service modules its scopes serve (`api/_lib/connect/modules.ts`).

Migration `20261112301000_social_ads_modules.sql` assigns those three keys to their modules.

## Statement

`/m/spend` (permission `ads.spend_view`, RPC `app_ad_spend_statement`) shows each campaign's platform spend and Wassel's fee as separate lines, with their total. It is read-only and does not need the wallet capability.

## Checks

`node scripts/meta-ads/test-database.mjs`, `node scripts/meta-ads/check-native.mjs` and the focused tests beside `api/_lib/meta/*`, `api/_lib/ads/billing.ts` and `api/_lib/marketingCompliance/`. `node scripts/meta-ads/check-live.mjs` uses Meta's `validate_only` and creates nothing. Run it only where that company's Meta server settings are.
