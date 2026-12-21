# Social and ad account Connect

The Connect flow links a company's social and ad accounts without putting platform tokens in the browser. It is built to the published provider references in `docs/marketing/platforms/`; no live provider verification has been performed.

## Flow

1. `POST /api/connect/start` requires the Marketing permission `marketing.connections_manage`. It returns an authorize URL with a ten-minute signed state containing the deployment origin, platform, random 128-bit nonce, expiry and user id.
2. The provider returns to `https://connect.wassel.re/callback/<platform>`. The stateless relay in `infra/connect-relay/` verifies the signature, expiry, platform and HTTPS company origin, then redirects to the company's `/api/connect/callback`. It stores nothing and does not log OAuth parameters.
3. The company callback verifies the state and exact deployment origin again, burns the nonce through `app_connect_nonce_use`, exchanges the code, discovers the provider identity/customers, and writes through `upsertConnection`. Tokens go to the company Vault through the connections registry; the browser never receives them. A replay cannot exchange a code or write a connection again.
4. The callback redirects to `/marketing/connections?connected=<platform>` or a safe `?error=<code>`. Provider error descriptions, codes and state are never reflected into that page address.

Meta's documented exchange is a GET with its four documented query fields. TikTok, Snapchat and LinkedIn use POST form exchange; Google and X use their documented PKCE form exchanges. Meta stores a business token row and runs Page and Instagram discovery after the exchange. Where a token response has no account id, the signed user id is a provisional registry key and cannot authorize account-specific provider paths. TikTok uses its documented `open_id`.

`discoverAccounts` calls the documented `GET /<version>/me/accounts`, then `GET /<version>/<page-id>?fields=instagram_business_account{id,username}` for each Page (the username names the Instagram account). It registers each Page and linked Instagram business account with the Page token in Vault. Refused or partially granted scopes and a missing `CREATE_CONTENT` Page task mark the affected rows `needs_reconnect` and name the missing grants. A Page without a linked Instagram account stays connected with a plain linking hint; a failed Instagram lookup is not presented as "not linked".

X reads `GET https://api.x.com/2/users/me` and registers the returned user id and username as one `profile` row holding the token bundle. Google stores **one `login` row per Google user** (the OpenID `sub` from the token response's `id_token`; the `openid` scope is requested for it) holding the token bundle, then reads `GET https://googleads.googleapis.com/v26/customers:listAccessibleCustomers` and each customer's name, manager flag and currency (`POST .../v26/customers/<id>/googleAds:search`, google-ads.md). Customers are tokenless child rows under the login (`app_google_ads_login_customers_replace`, migration `20261112301600`), stored as `"<name> (123-456-7890)"`. Discovery completes before any registry write; a failed or empty result creates no connection and redirects with `account_discovery_failed` (the request failed), `no_accessible_customers` (Google listed none) or `x_profile_failed`. No developer token is required or sent (retired by Google on 2026-09-09).

X and Google refresh tokens are stored with the access token in a versioned JSON value in the existing Vault secret. Every adapter takes one server-side step before using the token, `freshConnectionToken(client, connectionId)` (`api/_lib/connect/freshToken.ts`): it resolves the row holding the token (a Google customer's login), and when the access token has expired or has less than five minutes left it renews it through `refreshPlatformConnection(client, id)`. Renewal is single-flight: `app_social_connection_refresh_begin` gives one worker a 30-second lease and tells others to wait (they then use the renewed token); `app_social_connection_replace_token` swaps only the Vault secret, expiry and scopes for the lease holder, keeping identity, mode, parent, connected_by and health; a failed store is retried once. Only `invalid_grant` marks the row `needs_reconnect` with a plain detail ("Consent was revoked or has expired. Reconnect to keep using this account."). Because the server renews, the connections page shows an X or Google row with a past expiry as connected while its health is `connected`.

The client chooses the one Google Ads account campaigns use on `/m/connections` (`GET`/`POST /api/connect/google-ads-account`, Marketing `marketing.connections_manage` to choose and `campaigns.view` to read, `paid_ads` module; served while Connect and Google Ads are on). Manager accounts are listed as "manager, not usable for campaigns" and cannot be chosen; their client accounts are not listed. A switch is refused while Google campaigns hold wallet money. B14/B18 read `app_google_ads_campaign_account`.

`POST /api/connect/disconnect` requires `marketing.connections_manage` and a registry UUID. Its service-only RPC deletes the Vault token, marks the row revoked and maintains `revoked_at`; reconnecting or reviving clears that clock. Migration `20261112302100` (live on TEST, release `connector-2026-11-16T20:14:14.037Z-2325be126965`; production companies pending; confirm the first nightly run, an `app_platform_data_deletions` `retention_purge` row or `cron.job_run_details`, before giving Meta the 30-day answer) adds the daily `app-connection-purge` job in the always-on core module: after 29 days it deletes eligible revoked client-owned rows and their revoked client-owned children through the shared erase helper, so nightly deletion is within 30 days. Live and Wassel-managed members stay untouched; a revoked child of a live parent has its own clock. A team-disconnected customer stays disconnected for the 30 days its record exists. Re-add and unmark keep its revocation clock. After the 30-day deletion, a Google sign-in that still opens the account lists it again as new; it is not used for campaigns until chosen. Meta holds wait only for campaigns linked to the deleted ad account, Google holds only for the selected customer or its login, with per-platform waiting when the campaign/account link is unavailable. Each held set/platform is logged at most once per UTC day; completed runs log one row per platform. Financial records stay. `/marketing/connections` lists the accounts without token fields, offers management only to that permission, and allows read-only viewing with `campaigns.view`. Disconnect requires an in-app confirmation. `requestPartnerAccess` in `api/_lib/connect/discovery/meta.ts` only prepares the `POST /<page-id>/agencies` request; it is explicitly **NOT VERIFIED API**, always a dry run, and never sends a request.

The registry receives scopes and expiry as before; no undocumented registry fields are used. Other platforms retain their raw Vault access-token values.

## Switches and environment

Since 2026-11-16, `config/social-connect.json` ships with `connectEnabled: true`, `metaAdAccountPickerEnabled: true`, and Meta, Google Ads and TikTok enabled for the TEST platform-review recordings (`docs/marketing/test-switch-on.md`). X Connect is on since 2026-11-29 for the X-R1 recording (Connect only; X posting and X Ads stay off). Snapchat and LinkedIn remain off. A route and token exchange require the global config switch, and provider work also requires its platform switch plus `APP_CONNECT_ENABLED=true` and credentials.

New server variables used by the company deployment:

- `APP_CONNECT_ENABLED`: runtime enable flag; must be exactly `true`.
- `APP_CONNECT_STATE_SECRET`: HMAC-SHA256 key shared with the relay. Use at least 32 random bytes. It also derives the Google and X PKCE verifier from the nonce, so no verifier is stored or put in state.
- `APP_META_CLIENT_ID`, `APP_META_CLIENT_SECRET`, `APP_META_CONFIG_ID`: Facebook Login for Business app and configuration. The configuration carries the scopes listed in `api/_lib/connect/platforms.ts`.
- `APP_TIKTOK_CLIENT_ID`, `APP_TIKTOK_CLIENT_SECRET`: TikTok Login Kit client key and secret.
- `APP_SNAPCHAT_CLIENT_ID`, `APP_SNAPCHAT_CLIENT_SECRET`: Snap Business Dashboard OAuth app credentials.
- `APP_GOOGLE_ADS_CLIENT_ID`, `APP_GOOGLE_ADS_CLIENT_SECRET`: Google web OAuth client credentials.
- `APP_LINKEDIN_CLIENT_ID`, `APP_LINKEDIN_CLIENT_SECRET`: LinkedIn OAuth client credentials.
- `APP_X_CLIENT_ID`, `APP_X_CLIENT_SECRET`: X confidential web app credentials.
- `APP_META_ORGANIC_ENABLED`: direct Meta organic publishing flag; must be exactly `true` together with `config/social-adapters.json` `metaOrganicEnabled: true`.

Direct Meta organic publishing is off by default under both `metaOrganicEnabled: false` and the unset environment flag. `permitsMetaOrganic` allows only the documented Graph paths and registered, connected accounts, and the adapter durably checkpoints container and publication IDs so an unclear answer never creates another object. Instagram remains on `"instagram": "bundle"`; selecting `"instagram": "meta"` is a separate owner configuration change and does not by itself enable the capability. Facebook remains on `"facebook": "none"`.

### TikTok and Snapchat direct adapters

`config/ad-platforms.json` ships with `organicEnabled: false` and `adsEnabled: false` for TikTok, Snapchat, Google Ads, LinkedIn and X. It also has `tiktokAuditPassed: false`, `tiktokSandboxEnabled: false`, `snapchatAllowlisted: false` and `xAdsApproved: false`. A direct TikTok or Snapchat adapter additionally requires its own environment flag, exactly `true`:

- `APP_TIKTOK_ENABLED`
- `APP_SNAPCHAT_ENABLED`

`APP_GOOGLE_ADS_ENABLED`, `APP_LINKEDIN_ENABLED` and `APP_X_ENABLED` are reserved for their separately reviewed direct adapters and do not enable TikTok or Snapchat. `permitsAdPlatform` checks the reviewed HTTPS host, method, path and query keys, both capability switches and the registered account; adapters repeat the registry check when the account ID is carried in a JSON body. These implementations follow the published spec files only; no live provider verification has been performed. Every durable ad create is recorded in `app_ad_platform_objects` before the provider request, so an unclear answer does not authorize another create. Daily reporting belongs in `app_ad_insights_daily`.

The selected organic adapters remain `"tiktok": "bundle"` and `"snapchat": "bundle"` in `config/social-adapters.json`; the direct implementations are not selected by default. TikTok's posting panel reads actual `creator_info` through the existing permission-checked `/api/instagram` route, never exposes a token, and does not itself send or schedule a post. Before audit approval, privacy is forced to `SELF_ONLY`, the account must be private, no more than five distinct posting users may post in 24 hours, and branded content is refused. After approval, the person must explicitly choose a returned privacy option. Direct upload is one chunk up to 64 MiB; multi-chunk upload, post deletion and organic metrics are refused where the reviewed contract is incomplete.

Snapchat organic publishing requires both the capability and `snapchatAllowlisted`; otherwise it answers `AdapterNotEnabled` and the account screen says «بانتظار موافقة سناب». Media is encrypted with AES-256-CBC and has a 24-hour provider lifetime. Arabic and emoji are refused in Story overlays because only Latin, Greek and Cyrillic letters, digits, punctuation and whitespace are accepted. Spotlight currently requires the documented `en_US` locale; the app does not invent an Arabic locale default. Story/Spotlight status reads, cancellation and organic metrics are undocumented and refused.

TikTok sandbox support uses `sandbox-ads.tiktok.com` only when `tiktokSandboxEnabled` is also true. TikTok deprecates that environment on **2026-12-01**, so it remains off by default and is not a production-approval substitute. Ad creation supports linked-account Spark identities and lifetime SAR budgets. Spark `AUTH_CODE` authorized-post field mapping is a spec gap and is refused; Custom Identity is not used. Campaign budget updates are also refused until the update fields are added to the reviewed spec. HTTP 200 responses still require a successful TikTok body code.

Snapchat ad creation requires an actual SAR ad account; SAR support is unresolved in the published account-currency contract. The adapter refuses any other account currency and never substitutes one. Provisioning for housing must explicitly set account-level `regulations.restricted_delivery_signals: true`; this cannot be reversed once true. Campaign creation also sends that flag. Campaigns, ad squads and ads start paused, lifetime budgets use micro-currency, and `swipes` map to clicks in reports with the last three days reread. Activation and budget increases use the existing advertising-billing holds.

Google Ads, LinkedIn organization organic publishing and X organic publishing now have reviewed direct implementations behind the same off-by-default switches. LinkedIn and X remain `"none"` in `config/social-adapters.json` until the owner selects them. Google creates one atomic paused Search campaign with a CUSTOM_PERIOD total budget, ready ad group, keywords and responsive Search ad; activation goes through advertising billing and the campaign's durable end-date checkpoint. Account provisioning remains dry-run only, with the Phase 0 execution refusal unchanged. Google v26 requests send OAuth and the manager `login-customer-id` where applicable, never a developer token.

LinkedIn uses version 202610 organization Posts and Images APIs. While LinkedIn ads is switched on (`config/linkedin-ads-wassel-pays.json`, `docs/marketing/wassel-pays.md`), the LinkedIn sign-in also requests `rw_ads` and `r_ads_reporting`; because LinkedIn invalidates earlier tokens when the scope set changes, a company whose Page was connected before must reconnect LinkedIn once, and Connections asks it to. X uses OAuth 2 user tokens, single-request image upload and `POST /2/tweets`; video/chunked upload, status and deletion are refused where not in the reviewed contract. X charges the existing `x_post` or `x_post_link` price-list service through `app_meter_record` before sending, using the stable reference `x_post:<post reference>`. An unavailable meter or failed durable checkpoint prevents the post. Neither implementation hard-codes a price. Unclear create responses are never retried blindly.

The spend screen's Google section reads `app_google_ads_insights`, whose database permission is `ads.spend_view`, independently of the broader campaign-row read policy. Monthly rows show the Google customer ID, exact Google cost, clicks and impressions, with Wassel's 30% fee as a separate amount. Google cost never includes that fee, and no VAT is added on this statement. Migration `20261112300900_google_ads_transparency.sql` adds that function and the durable campaign end timestamp.

The relay uses `APP_CONNECT_ENABLED` and `APP_CONNECT_STATE_SECRET` as above, plus:

- `CONNECT_ALLOWED_ORIGINS`: optional comma-separated additional canonical HTTPS origins. `https://company.app.wassel.re`-style origins are accepted automatically. HTTP, userinfo, non-default ports, paths, queries and fragments are always refused.

Do not put any platform client secret on the relay. Only the company deployment exchanges a code or reads the token Vault.

Marketing preflight has a separate outbound landing-page capability. `APP_MARKETING_LANDING_CHECK_ENABLED=true` is required together with `config/marketing-compliance.json` `landingPageChecksEnabled: true`; either switch alone leaves it off. When enabled, the server makes only a HEAD request with manual redirects through `guardedFetch` to the already validated public HTTPS landing URL. When off, the UI warns that reachability was not checked. AI policy reading remains advisory only and is off under `aiPolicyReadingEnabled`.

## Advertising wallet billing

`config/ads-billing.json` ships with both `holdsEnabled` and `settlementEnabled` set to `false`. Holds require `holdsEnabled: true` together with `APP_ADS_HOLDS_ENABLED=true`; daily settlement additionally requires `settlementEnabled: true`. The environment flag must be exactly `true`. Wassel-managed activation refuses while holds are off, while an existing client-owned Meta account keeps its paused/managed behavior subject to the pre-flight (copy and landing page) and lifetime-budget checks.

The hold is the lifetime budget multiplied by 1 + the `ads_spend` margin in the price list (30% today, `app_private.ads_margin_factor()`), frozen on the hold when it opens (`app_ad_holds.margin_factor`). Each daily settlement charges the cumulative platform spend times that factor. No VAT is added in this ledger. `/m/spend` reads `app_ad_spend_statement` with `ads.spend_view`; that read-only statement does not require either wallet switch.

- **Who is held:** only Wassel-managed ad accounts, and only on platforms whose spend Wassel imports (Meta today). A client-owned account pays the platform directly and nothing is held.
- **Downward revisions:** the wallet is never settled below what it already charged (contract v1 cannot lower a settled total). The difference is kept on `app_ad_holds.revised_down_sar` and returned by the close, for Wassel to credit.
- **Final close:** runs after every Meta insights import (`closeDueHolds`), for holds whose campaign ended at least 3 days ago. When nothing more is owed, the rest of the hold is released; otherwise it is final-settled. A hold is cancelled when Meta refuses the turn-on.
- **Daily budgets:** Wassel turns on and raises lifetime budgets only. A campaign with a daily budget made before this change can be paused but not turned on until it is changed at Meta to a lifetime budget with an end date; the turn-on dialog says so.
- **No licence check or Wassel review** (owner, 13 November 2026): Wassel does not approve its clients' ads or check their REGA licences; each client answers for its own licences under Wassel's terms. Turning on passes the copy and landing-page pre-flight; raising a budget changes only the hold.

New server variable:

- `APP_ADS_HOLDS_ENABLED`: enables wallet-backed advertising holds only when the configuration switch is also on.

## Published-spec limits

- **Google Ads:** B13 documents and implements the web-server PKCE authorize/exchange flow (with `openid` for the login identity), refresh, v26 accessible-customer discovery and each customer's details in `docs/marketing/platforms/google-ads.md`. Re-adding a revoked customer through a new Google sign-in is built, including clearing the mark after a callback error. Provider-side token revocation on disconnect is built but off: the shared OAuth client means revoking one company's grant could remove other companies' grants for that Google user, so the person removes Wassel's access in their Google Account instead. The old exchange spec gap is removed. This is built from the published specification and fake-fetch contracts, not observed live; Google-approved app access and all connect switches remain required.
- **X:** B13 completes the confidential-client PKCE exchange, refresh, and `/2/users/me` identity discovery documented in `docs/marketing/platforms/x.md`. The verifier is derived from the signed nonce for both X and Google, under the original `x-pkce:` label (nonces are unique, so Google shares it). Provider-side revocation on disconnect is not built. This is built from the published specification and fake-fetch contracts, not observed live; X app approval and all connect switches remain required.

All providers require owner-approved apps, redirect registration and any platform review described in their reference files. Enabling a switch does not assert that those approvals exist.

## Checks

```bash
npx vitest run api/_lib/connect src/lib/isolation/socialConnect.test.ts infra/connect-relay/api/index.test.ts
npx tsc -p tsconfig.api.json --noEmit
npx tsc -p infra/connect-relay/tsconfig.json --noEmit
```

Tests use forged, expired, cross-company and replay fixtures and fake provider responses only. They make no real platform calls.

## Wassel-managed ad-account plans

`node scripts/fleet/ads-accounts.mjs plan|apply|remove --company <slug> [--platform meta|tiktok|snapchat|google_ads|linkedin|x] [--execute]` prints a safe, structured dry-run. Without `--execute`, `apply` is also only a plan. `remove` describes provider offboarding and registry disconnects; it never performs them. A complete recorded account produces no new provider operations or registry writes. Plans never serialize environment variables, raw registry rows, token-secret names, or tokens.

`--execute` first requires `ADS_ACCOUNTS_EXECUTE=yes`. Even then, Phase 0 execution refuses with `owner approval required: Phase 0 approvals not in place` before reading company credentials. In-app execution additionally requires `APP_CONNECT_ENABLED=true` and the platform switch in `config/social-connect.json`. Connect is on for Meta, Google Ads, TikTok and (since 2026-11-29) X for the TEST recordings; Snapchat and LinkedIn remain off. The Phase 0 execution refusal is unchanged. The pure provider-request builders in `api/_lib/ads/provisionCore.mjs` use only the reviewed platform specifications. X account creation remains blocked by a specification gap. An unclear provider response must not be retried as a create request; reconcile the provider object and registry first so an account is never created twice.

The fleet command reads the selected company's registry using that company's own Supabase service key. Parent IDs and settings below are not secrets. Access tokens named here are credentials: keep them in server/fleet secret storage, never in committed environment files or output, and write account tokens only through the service-only Vault RPC. `ADS_PROVIDER_TOKEN_EXPIRES_AT` optionally records the exact ISO expiry of an out-of-band provider token; omit it only for a genuinely non-expiring token.

- `ADS_ACCOUNTS_EXECUTE`: exact `yes` requests execution; the Phase 0 owner-approval refusal still applies.
- Meta: `META_PARENT_BUSINESS_ID`, `META_PARENT_USER_TOKEN` (the user token documented for child-business creation), `META_PARENT_SYSTEM_USER_TOKEN`, `META_SHARED_PAGE_ID`, `META_ADS_TIMEZONE_ID` (the documented numeric timezone ID; do not guess it), `META_ADS_CURRENCY`, `META_GRAPH_VERSION`, `META_APP_ID`, and `META_APP_SECRET`. The plan covers the two-tier child business, system user, installed app, child ad account, assignment, and generated system-user token. The generated token belongs only in Vault.
- TikTok: `TIKTOK_BUSINESS_CENTER_ID`, `TIKTOK_BUSINESS_CENTER_TYPE`, `TIKTOK_ADS_ACCESS_TOKEN`, `TIKTOK_ADS_CURRENCY`, `TIKTOK_ADS_TIMEZONE`, `TIKTOK_CUSTOMER_INDUSTRY_ID` (a selectable ID from TikTok's `/bc/industry/get/`; the old numeric industry field retires 1 Feb 2027), `TIKTOK_REGISTERED_AREA`, and `TIKTOK_COMPANY_WEBSITE` for agency qualification. The documented `qualification_info` is included only for agency/self-service-agency Business Centers, not direct Business Centers.
- Snapchat: `SNAPCHAT_ORGANIZATION_ID`, `SNAPCHAT_ADS_ACCESS_TOKEN`, `SNAPCHAT_FUNDING_SOURCE_IDS` (existing funding-source IDs), `SNAPCHAT_ADS_CURRENCY`, and `SNAPCHAT_ADS_TIMEZONE`. SAR is not in the documented ad-account currency list, so the executor must not silently substitute it.
- Google Ads: `GOOGLE_ADS_MANAGER_CUSTOMER_ID`, `GOOGLE_ADS_ACCESS_TOKEN`, `GOOGLE_ADS_CURRENCY`, and `GOOGLE_ADS_TIMEZONE`. Creation uses `CreateCustomerClient` under the manager and sends no developer token.
- LinkedIn: `LINKEDIN_ORGANIZATION_ID`, `LINKEDIN_ADS_ACCESS_TOKEN`, `LINKEDIN_ADS_CURRENCY`, and `LINKEDIN_API_VERSION`. The ad-account ID comes from the `x-restli-id` response header.
- X: `X_ADS_ACCOUNT_PARENT_ID` and `X_ADS_ACCESS_TOKEN` are reserved names only. Production ad-account creation is not documented and has no executable request.

`scripts/fleet/lib/adsOnboarding.mjs` exports the `ads-accounts` onboarding step after `ai-billing`. It always requests a plan for `ctx.slug`, including when `ctx.dryRun` is false. The onboarding coordinator owns its import in `new-company.mjs`; importing the fleet command does not run its CLI entry point.

A healthy managed Meta business and its linked, healthy, unexpired ad-account row take precedence over the legacy environment binding. The business row's token is read through `connectionToken` and never copied into the shared asset binding or returned connection status. Missing registry tables/rows alone retain the old environment behavior. A single business row discovered during Connect, with no managed ad-account rows, also retains the environment fallback: discovery alone is not a managed ad-account configuration. Partial, ambiguous, expired, unhealthy, or unreadable managed configurations fail closed. The outer Meta ad-account egress guard checks this company's registry before the older route and mutation allowlists; only an environment fallback with no managed rows uses `META_AD_ACCOUNT_ID`.

## Meta: choosing the client's own ad account, Page and Instagram account (B7)

**Built to the published spec, not observed live.** Spec: `docs/marketing/platforms/meta.md` §3.1 (read 2026-11-13).
Switch: `config/social-connect.json` `metaAdAccountPickerEnabled` (shipped `true` since 2026-11-16 for the TEST recordings), on top of `connectEnabled`,
`platforms.meta.enabled` and `APP_CONNECT_ENABLED=true`. With the switch off nothing below runs or is served, and
campaign routes use `loadMetaConfig()` exactly as before.

- **Scopes:** `META_REQUIRED_SCOPES` no longer contains `leads_retrieval`; it returns with instant-form leads (B11). It holds the ten permissions of the login configuration; `read_insights` is added (`metaRequiredScopes`) only while Facebook post results are offered (`metaFacebookPostResultsEnabled`).
- **At the Meta callback:** `discoverMetaAdAccounts` asks `GET /me?fields=client_business_id`. With a portfolio id
  (business integration system user token) it reads that portfolio's name and its `owned_ad_accounts` and
  `client_ad_accounts`; without one it lists `/me/businesses` (at most 25) and reads each. Fields:
  `id,account_id,name,account_status,currency,funding_source`; `limit=100`, cursor `after`, at most 5 pages per list.
  `permitsMetaDiscovery` allows exactly these GET forms, only with the switch on, and the node and edge reads only for
  portfolio ids Meta named at this login. Missing `business_management` or `ads_management` is a failed read.
- **The global fetch guard (fixed 28 Nov):** every read also passes the deployment's global guard
  (`api/_lib/networkIsolation.ts`), which knows only the address (`permitsMetaDiscoveryEgress`). It admits a portfolio
  or ad-account read only while discovery, after its own per-login check, is sending that exact address; any caller in
  that deployment sending the same address in that moment passes too, and nothing else does. A portfolio Meta did not
  name stays refused at both layers, and a call to `permitsMetaDiscovery` without portfolios is still refused. Before the fix the guard refused them all, and every Connect saved "Ad accounts could
  not be read" (`api/_lib/__tests__/metaDiscoveryEgress.test.ts`). A login saved then is keyed by the signed user id;
  the next Connect whose ad accounts are read saves the portfolio's row, and `app_meta_login_supersede` disconnects the
  old one.
- **What is stored:** the business row is keyed to the client portfolio id when Meta gives one (else the signed user
  id); a client login never takes over a Wassel-managed business or ad account (`managed_row_protected`, redirect
  `managed_business`). A successful read replaces `app_meta_ad_account_choices`; the chosen account follows the new
  token when Meta lists it ACTIVE, and is disconnected when Meta lists it inactive or a complete list leaves it out
  (a list cut short by the caps disconnects nothing). A failed read keeps the list and the chosen account, moves its
  token copy to the new login (`app_meta_login_refresh`) and puts "Ad accounts could not be read" on the login, shown
  in Arabic on the page. The Pages and Instagram accounts found are recorded per login (`app_meta_login_assets`; when
  the Pages could not be read, the earlier ones carry over). Older client Meta logins are then disconnected
  (`app_meta_login_supersede`). When nothing is chosen yet and the choice is unambiguous (one ACTIVE account, no
  Wassel-managed account; one Page with one Instagram account), it is chosen automatically.
- **Choosing (`/m/connections`, `GET`/`POST /api/connect/ad-accounts`):** reading needs Marketing
  `marketing.connections_manage` or `campaigns.view`; choosing needs `marketing.connections_manage`; both need the
  `paid_ads` module (the page also hides the picker without it). `app_meta_ad_account_choose` takes an advisory lock,
  accepts only `account_status = 1`, refuses while a Wassel-managed Meta ad account is registered, and refuses a switch
  with `campaigns_active` (409, with the campaign names) while a campaign in `app_meta_objects` is running or paused with
  budget left, or a paused creation is in flight. It copies the portfolio's system-user token into the ad account's own
  Vault secret and registers it as `platform='meta', account_kind='ad_account', mode='client_owned'`. One client-owned
  Meta ad account is in use at a time; a switch shows the undo bar, and undo chooses the earlier account again.
  `app_meta_campaign_identity_choose` records the Page and an Instagram account linked to that Page, both found
  through the same login.
- **Campaigns:** `campaignMetaConfig` (`api/_lib/meta/managed.ts`) is used by paused campaign creation, the workflow,
  management, the ads adapter and the insights import. With the switch on, `readManagedMetaRegistry` keeps a live
  Wassel-managed account first (revoked rows ignored). With none, a live client Meta login means the chosen ad account
  with its own token copy, and the chosen Page and Instagram account (never `META_PAGE_ID` / `META_INSTAGRAM_ID`);
  nothing chosen answers `choice_required` (409), never the environment account. Two chosen accounts, an unhealthy
  login, Page or Instagram account, or an expired token fail closed. No live client login keeps the environment
  fallback. The Meta egress guard follows the same registry.
- **Billing (`metaConnectionMode`):** the mode comes from the same registry. The environment account with no registry
  row is Wassel's own and counts as Wassel-managed: a hold is required, so activation is refused while holds are off.
  A client-owned account is held nothing (B8 and B23 decide payment).
- **Switch blockers (BW-11, BW-12):** with the picker on, the insights import records each object's ad account
  (`app_meta_objects.ad_account_id`, `app_meta_objects_set_account`, under the import's lease). Campaigns of another
  known account that are running or paused with budget left block a switch, also after that account was disconnected;
  objects imported before (`ad_account_id` NULL) never block. The disconnect confirmation for a Meta login or ad account
  names them and warns that they keep spending in Meta with nothing in Wassel managing them.
- **Operator step, clearing old blockers:** after a switch the import no longer reads the earlier account, so its
  campaigns' state is frozen. Once the company confirms in Meta Ads Manager that those campaigns are stopped, clear them
  on that company's database (service role, reviewed): `UPDATE public.app_meta_objects SET ad_account_id = NULL WHERE
  ad_account_id = 'act_<earlier id>' AND level = 'campaign';`
- **Disconnect:** disconnecting the client's Meta business also disconnects the account chosen through it.
- **Data deletion (with B12, `20261112301300`):** the chosen client ad account carries the person of the Meta login it
  was chosen through (`app_social_connection_identities`): `app_meta_ad_account_choose`, `app_meta_ad_account_choices_replace`
  and `app_meta_login_refresh` copy it, and the callback calls `app_meta_login_identity_follow` right after B12's
  `linkMetaIdentity`. So a Meta deletion request for that person deletes the login, the chosen account and its Vault
  copy and completes, and a request for anyone else completes with nothing held instead of `unverified`. This file
  (`20261112301500`) must apply after `20261112301300`.
- **To prove it live:** a Meta Business app with Facebook Login for Business, a configuration issuing business
  integration system user tokens with `business_management`, `ads_management` and `ads_read`, a test client portfolio
  with an ad account and a Page linked to an Instagram professional account, then connect on the test company with the
  switch on and choose them.

## Setup item (to add when onboarding ships)

The setup catalog does not exist on this branch yet. When `src/lib/setup/items.ts` and `src/lib/setup/items/index.ts` ship, add `src/lib/setup/items/socialAds.ts` with:

```ts
import { registerSetupItems } from '../items';

registerSetupItems([{
  key: 'marketing_connect_accounts',
  kind: 'marketing',
  order: 40,
  required: false,
  labelAr: 'اربط حسابات التواصل والإعلانات',
  labelEn: 'Connect your social and ad accounts',
  hintAr: 'اربط حساباتك لتجهيز النشر والإعلانات.',
  hintEn: 'Connect your accounts to prepare publishing and advertising.',
  link: '/marketing/connections',
  module: 'social_publishing',
}]);
```

Then add `import './socialAds';` to `src/lib/setup/items/index.ts`. Migration `20261112300800_social_setup_check.sql` supplies the real connected-account check and a guarded setup row for when the setup table exists.
