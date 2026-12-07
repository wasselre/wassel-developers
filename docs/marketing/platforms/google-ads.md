# Google Ads API specification (Search campaigns, reporting, account creation)

Compiled from official Google documentation (developers.google.com/google-ads/api and support.google.com/adspolicy),
read with WebFetch on 2026-11-11. Nothing here comes from a live API call, an account or memory.
Where the docs do not say something, this file says **NOT IN DOCS**. Where a page could not be loaded,
it says **PAGE NOT READABLE**.

Note on method: WebFetch's summariser would not quote long code blocks verbatim. Several Google examples
below are **reconstructed field-for-field from the docs' key/value tree**. Field names and values are the
documented ones. The docs' own `#${RANDOM}` name suffixes are kept as `#RANDOM`. Google's published REST
samples use single-quoted pseudo-JSON with trailing commas; here they are normalised to valid JSON.

---

## OAuth

Read 2026-11-15 from these official pages:

- https://developers.google.com/identity/protocols/oauth2/web-server
- https://developers.google.com/google-ads/api/docs/oauth/overview
- https://developers.google.com/google-ads/api/rest/examples
- https://developers.google.com/google-ads/api/rest/design/json-mappings
- https://developers.google.com/google-ads/api/reference/rpc/v26/CustomerService#listaccessiblecustomers
- https://developers.google.com/google-ads/api/reference/rpc/v26/ListAccessibleCustomersResponse
- https://developers.google.com/identity/openid-connect/openid-connect (B13 round 1)
- https://developers.google.com/google-ads/api/reference/rpc/v26/Customer (B13 round 1)
- https://developers.google.com/google-ads/api/reference/rpc/v26/SearchGoogleAdsResponse (B13 round 1)

The v26 REST-reference URLs `.../rest/reference/rest/v26/customers/listAccessibleCustomers` and the v25
equivalent returned 404. The working v26 RPC reference and REST examples above are the sources used. The API
version is **v26** (`v26.1` is the minor release; the REST path segment is `/v26/`), as selected in §1.

Wassel uses the web-server flow for managing a user's Google Ads accounts. Client credentials come only from
`APP_GOOGLE_ADS_CLIENT_ID` and `APP_GOOGLE_ADS_CLIENT_SECRET`. **No developer token is required or sent.**
Google retired developer tokens on 2026-09-09; the header is "optional and ignored" today and Google says
rejecting it "will come later, in a future major version" (§2), so B13 round 1 dropped the header and the
`APP_GOOGLE_ADS_DEVELOPER_TOKEN` variable entirely. Access belongs to the Google Cloud project that owns the
OAuth client.

### Authorize

Redirect the user to `https://accounts.google.com/o/oauth2/v2/auth` with exactly these query fields:
`client_id`, `redirect_uri`, `response_type=code`, `scope=https://www.googleapis.com/auth/adwords openid`, `state`,
`code_challenge`, `code_challenge_method=S256`, `access_type=offline`, and `prompt=consent`. Offline access
and consent ask Google to return a refresh token for subsequent server-side calls. The PKCE verifier is
derived again from the signed callback nonce and is not stored or exposed in the authorize URL.

### Exchange and refresh

Code exchange: `POST https://oauth2.googleapis.com/token` with
`Content-Type: application/x-www-form-urlencoded` and form fields `client_id`, `client_secret`, `code`,
`code_verifier`, `grant_type=authorization_code`, and `redirect_uri`. This replaces the older v3 refresh-only
endpoint previously recorded below.

Refresh: the same endpoint and content type, with `client_id`, `client_secret`, `refresh_token`, and
`grant_type=refresh_token`. Refresh responses normally omit `refresh_token`; the existing one is retained.
A replacement, if supplied, is stored instead.

The response fields consumed are `access_token`, `refresh_token`, `expires_in` (seconds), and optional
space-separated `scope`; `token_type` is not needed. A successful initial exchange must contain a nonempty
refresh token. Google's published token example is:

```json
{
  "access_token": "1/fFAGRNJru1FTz70BzhT3Zg",
  "expires_in": 3920,
  "token_type": "Bearer",
  "scope": "https://www.googleapis.com/auth/drive.metadata.readonly https://www.googleapis.com/auth/calendar.readonly",
  "refresh_token": "1//xEoDL4iW3cxlI7yDbSRFYNG01kVKM2C-259HOF2aQbI"
}
```

The published refresh response has `access_token`, `expires_in`, `scope`, and `token_type`, but no
`refresh_token`. Tests use these documented shapes with the requested Ads scope. OAuth errors carry `error`
and optional `error_description`/`error_uri`; `invalid_grant` means the code or refresh token is invalid,
expired, revoked, or does not match the client/redirect. Testing-mode consent can expire refresh tokens after
seven days. HTTP failure, `error`, absent access token, or an initial response without refresh token produces
only a safe `token_exchange_failed`; provider details and tokens are never reflected or logged.

### Accessible customers

After exchange, request `GET https://googleads.googleapis.com/v26/customers:listAccessibleCustomers` with
`Authorization: Bearer ACCESS_TOKEN` and `Content-Type: application/json` (no developer token). There is no query, body, manager ID, or customer ID in this request.
`ListAccessibleCustomersResponse.resource_names[]` contains resource names of customers directly accessible
to the authenticating user. REST's canonical JSON mapping converts that protobuf field name to `resourceNames`
on the wire (§3). Each value must be `customers/<digits>`; the digits become one registry `customer` external
ID per row. An example reconstructed from the official response schema and REST mapping (not a live response) is:

```json
{
  "resourceNames": ["customers/1234567890", "customers/9876543210"]
}
```

Failure, an invalid list, or an empty list does not create a
provisional user-id connection. Google Ads errors use `code`, `message`, and `details[]` (§8); common
authentication errors include `invalid_grant`, `OAUTH_TOKEN_INVALID`, and
`ACCESS_TOKEN_SCOPE_INSUFFICIENT`. These details are not reflected to the browser.


### The Google login: one stored grant per Google user (B13 round 1)

Source: https://developers.google.com/identity/openid-connect/openid-connect (read 2026-11-15).

The authorize request adds the `openid` scope, so the token response also carries an `id_token`, a JWT about
the user signed by Google. Google says an ID token received directly from its token endpoint over HTTPS,
authenticated with the client secret, can be trusted without the usual validation, and that any other
component it is passed to must validate it. Wassel reads only its `sub` claim ("unique among all Google
Accounts and never reused", at most 255 case-sensitive ASCII characters) on the initial exchange and passes
the token nowhere. `email` and `profile` are not requested, so no email address is received or stored. An
initial exchange without a usable `sub` stores nothing.

The registry stores **one `login` row per `sub`** (`account_kind = 'login'`, migration `20261112301600`)
holding the access/refresh bundle. Each customer is a child row (`parent_external_id = sub`) **with no token
of its own**; adapters resolve its token through the login (`api/_lib/connect/freshToken.ts`), the registry
permit (`app_social_connection_permits`) follows a customer to its login, disconnecting the login
disconnects its customers, and B12's erase of the login erases them too. Renewal therefore happens once per
grant. A Wassel-managed customer row (provisioning) is never taken over by a client's login.

### Each customer's name, manager flag and currency (B13 round 1)

Sources: https://developers.google.com/google-ads/api/rest/examples,
https://developers.google.com/google-ads/api/reference/rpc/v26/Customer and
https://developers.google.com/google-ads/api/reference/rpc/v26/SearchGoogleAdsResponse (read 2026-11-15).

For each listed customer, Wassel sends (five at a time, 15-second timeout each):

```
POST https://googleads.googleapis.com/v26/customers/CUSTOMER_ID/googleAds:search
Authorization: Bearer ACCESS_TOKEN
Content-Type: application/json

{"query": "SELECT customer.id, customer.descriptive_name, customer.manager, customer.currency_code FROM customer"}
```

No `login-customer-id` header: the REST examples say that when an individual client account is accessed
directly you can "omit the `login-customer-id` header", and every id here came from
`listAccessibleCustomers`, which lists directly accessible customers. `Customer` fields: `id` (int64, a JSON
string under the REST mapping), `descriptive_name` ("Optional, non-unique descriptive name"), `manager`
("Whether the customer is a manager"), `currency_code` ("The currency in which the account operates").
`SearchGoogleAdsResponse.results[]` holds `GoogleAdsRow`s; Wassel reads `results[0].customer.id`,
`.descriptiveName`, `.manager` and `.currencyCode`. The egress permit (`permitsConnectAccountDiscovery`)
allows only this POST on `/v26/customers/<digits>/googleAds:search`, and only while Connect and Google Ads
are switched on. **Accepted decision (RV-6, 2026-11-15):** this global egress permit admits the read-only
`googleAds:search` for any customer id while Connect and Google Ads are on, not only registered ones; accepted
because search is read-only and every mutation goes through the registry-checked Google Ads adapter.

The customer is stored with display name `"<descriptive name> (123-456-7890)"`, or the dashed id when it has
no name. A customer whose search fails (for example a cancelled account) is still listed by its dashed id,
marked unreadable ("Google did not share this account's details. Reconnect, or contact Wassel if this
continues."), and cannot be chosen. A team-disconnected customer stays disconnected for the 30 days its record
exists; customers disconnected together with their Google sign-in come back with the next sign-in.
A temporary renewal failure is reported as "Google could not be reached; this will be retried." and never as a
reconnect.

**Manager accounts:** Wassel marks them "manager, not usable for campaigns" and does not list their client
accounts. This was chosen over walking `customer_client` because it is the simpler correct option: a
manager cannot run campaigns itself, and every account listed is opened directly, so no
`login-customer-id` is ever needed. A client whose only access is through a manager adds the person's
Google login to the client account directly (or a later round adds `customer_client`).

**The campaign account:** on `/m/connections` the client chooses one listed, non-manager, readable customer
as "the account Wassel runs Google campaigns on" (`/api/connect/google-ads-account`, Marketing
`marketing.connections_manage`, `paid_ads` module; stored in `app_google_ads_campaign_account`). A switch is
refused while Google campaigns hold wallet money. B14/B18 read this choice.

**Adding one customer back:** a revoked client-owned customer under "Disconnected earlier" has "Add this account
back" when the person can manage connections, `/api/connect/google-ads-account` is served and the `paid_ads` module
is on. The action only marks it to come back, then opens the normal Google sign-in. Any Google sign-in that lists
the customer revives it; one that does not leaves it revoked and says that login cannot open it. The customer stays
revoked between marking it and that sign-in. A callback error clears the mark through the service-only unmark action,
so a later unrelated sign-in cannot revive it accidentally. After the 30-day deletion, a Google sign-in that still
opens the account lists it again as new; it is not used for campaigns until chosen.

**Note for B14:** the Google Ads adapter takes the customer from the campaign's `settings.customer_id`
(`ad_account_id`); the route and adapter now enforce that a client-owned customer is the chosen, connected,
readable, non-manager campaign customer, with SAR taken from that customer and required for campaign creation.
A choice whose customer is not connected counts as no choice. The stored pointer remains available to the
`campaigns_active` guard, so a switch is still refused while Google campaigns hold wallet money.

### Renewal (B13 round 1)

Every adapter asks `freshConnectionToken` for the token. When the login's access token has expired or has
less than five minutes left, it is renewed with the stored refresh token through the refresh request above,
under a 30-second lease so only one worker renews at a time (`app_social_connection_refresh_begin`), and
stored by swapping only the Vault secret and expiry (`app_social_connection_replace_token`; a failed store is
retried once). Each token request times out after 15 seconds, inside the lease. Only `invalid_grant` counts as
refused. For a Google login (board E9, `826b411b`, 2 Dec 2026), Wassel then deletes the stored key and marks the
login revoked through `app_social_connection_disconnect`, which also revokes its customer rows and starts the
30-day purge clock (`revoked_at`). If that can't be saved, the login is marked `needs_reconnect` with "Consent was
revoked or has expired. Reconnect to keep using this account." Other platforms keep that marking.

**Daily check (board E9 timer, Saad's yes 6 Dec 2026).** `GET /api/connect/google-signin-check`
(`api/_lib/connect/googleSigninCheck.ts`) renews every connected Google login that still holds a key, at most 25
per run, the ones checked longest ago first. It uses a two-day margin, so a one-hour Google token is always
renewed. This finds a grant the person removed in their Google Account's third-party connections within a day,
not only at the next campaign call. A refused renewal takes the path above. A healthy one only gets a new access
token: the refresh token stays, and `app_social_connection_replace_token` moves `last_checked_at`. The route is
machine-only:
- it needs `Authorization: Bearer <CRON_SECRET>` and GET;
- it is served only while Connect and Google Connect are on, in a company with the marketing module;
- it answers and logs counts only (`google_signin_check {"checked","healthy","needs_reconnect","unavailable"}`).

It runs only where a company's Cloud Scheduler job calls it once a day. Only TEST has that job (6 Dec 2026). No
other company gets one without its own yes.

Google documents `POST https://oauth2.googleapis.com/revoke` with `Content-Type:
application/x-www-form-urlencoded` and the token in the form-body `token` parameter (source:
https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke, read 2026-11-16). HTTP 200 means
revoked and 400 reports an error; revoking an access token with an associated refresh token revokes that refresh
token too, and revocation can take time to take full effect. The revoke flow is built for a client-owned Google
login: Wassel reads the stored refresh token (or access token when none exists), completes the local disconnect
first, then makes this request best effort with a five-second timeout. The token is never put in the URL.
Disconnecting one customer does not revoke the shared login grant, and a provider failure or timeout never blocks
or reverses the local disconnect; while enabled, the response reports `providerRevoked: true|false`.

Provider revocation is **off** under `GOOGLE_REVOKE_ON_DISCONNECT_ENABLED` in
`api/_lib/connect/providerRevoke.ts`. Every company uses the shared "Wassel Marketing" Google OAuth client, so
revoking a grant when one company disconnects would also remove other companies' grants for the same Google user. It is
safe to enable only with a separate OAuth client per company, or when revocation is limited to a Google user for
whom no other company holds a grant. Until then, the person can remove access in their Google Account.

---

## 1. API version

Source: https://developers.google.com/google-ads/api/docs/release-notes (read 2026-11-11)
Source: https://developers.google.com/google-ads/api/docs/sunset-dates (read 2026-11-11)

- **Latest: v26.1, released 2026-10-28** (a minor release with no breaking changes). The REST path segment is `/v26/`.
- v26 was released 2026-10-14 (a major release with breaking changes). Both v26 and v26.1 have a planned sunset of **November 2027**.

| Version | Released | Planned sunset |
|---|---|---|
| v23 / v23.1 / v23.2 / v23.3 | 2026-01-28 to 2026-06-24 | February 2027 |
| v24 / v24.1 | 2026-04-22 / 2026-05-13 | May 2027 |
| v24.2 | 2026-06-24 | June 2027 |
| v25 / v25.1 / v25.2 | 2026-07-22 to 2026-09-23 | August 2027 |
| v26 / v26.1 | 2026-10-14 / 2026-10-28 | November 2027 |

"the sunset could occur at any point in that month."

---

## 2. Authentication and headers

Source: https://developers.google.com/google-ads/api/rest/auth (read 2026-11-11)
Source: https://developers.google.com/google-ads/api/docs/get-started/make-first-call (read 2026-11-11)

- **OAuth 2.0 scope: `https://www.googleapis.com/auth/adwords`.** It is the same for the user flow and service accounts.
- Refresh an access token (see the OAuth section above for the complete web-server contract):

```
curl \
  --data "grant_type=refresh_token" \
  --data "client_id=CLIENT_ID" \
  --data "client_secret=CLIENT_SECRET" \
  --data "refresh_token=REFRESH_TOKEN" \
  https://oauth2.googleapis.com/token
```

- Headers:
  - `Authorization: Bearer ACCESS_TOKEN`: required on every call.
  - `login-customer-id: MANAGER_CUSTOMER_ID`: required when a manager account calls a client account. Use digits only, without hyphens. Omit it when authenticating directly as the client.
  - `linked-customer-id: ADVERTISER_CUSTOMER_ID`: for partners acting on a linked account.
  - `Content-Type: application/json`

Example call headers (from the docs). Listing accessible customers uses no manager or client account ID and no developer token:

```
GET /v26/customers:listAccessibleCustomers HTTP/1.1
Host: googleads.googleapis.com
Authorization: Bearer ACCESS_TOKEN
Content-Type: application/json
```

### Developer token: RETIRED (sunset 2026-09-09)

Source: https://developers.google.com/google-ads/api/docs/api-policy/developer-token (read 2026-11-11)
Source: https://developers.google.com/google-ads/api/docs/api-policy/access-levels (read 2026-11-11)

- Developer tokens "were sunset on **September 9, 2026**."
- **Access now belongs to the Google Cloud project** that owns your OAuth client ID and secret (or your service account).
- The `developer-token` header: "You can continue sending developer tokens in your API call headers, but this is optional and ignored by the API servers." Rejection of the header "will come later, in a future major version", so **do not send it**. No Wassel request sends it (B13 round 1 removed it from the Connect customer list).
- New sign-up happens "directly in the Google Cloud Console without requiring a Google Ads manager account." Do not apply through the old API Center (those requests are not processed). The App Conversion Tracking API is the only exception: it still uses a developer token.
- Old tokens' access was auto-transferred based on activity in the 90 days before the sunset. A token approved but never used is dead and returns `CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION`.
- Known issues on the page today:
  1. Brand-verified projects are rejected for Basic or Explorer access when the Cloud project is on the **Free Trial** or has a suspended or disabled billing account. The workaround is a paid tier.
  2. Some upgrades made after 2026-09-09 still return `AUTHORIZATION_ERROR` on production calls. A fix is rolling out. The workaround is to apply for Explorer with a new Cloud project.
- Consent screen gotcha (from common-errors): if the OAuth consent screen is in `Testing`, **refresh tokens expire after 7 days**.

### Access levels (per Google Cloud project)

| Level | Accounts | Daily limit | Notes |
|---|---|---|---|
| Test | test accounts only | 15,000 operations/day | granted automatically when you enable the Google Ads API |
| Explorer | test and production | 2,880/day production; 15,000/day test | **excludes account creation**, user management, planning services and billing. Apply on the API Overview page; it is "usually reviewed automatically" |
| Basic | test and production | 15,000/day | requires Explorer plus **brand verification** |
| Standard | test and production | unlimited | manual audit, "typical review time is 10 business days" |

Daily limits use a sliding 24-hour window. System rate limits apply at every level.

---

## 3. REST endpoints (v26)

Source: https://developers.google.com/google-ads/api/rest/examples (read 2026-11-11)
Source: https://developers.google.com/google-ads/api/rest/common/mutate (read 2026-11-11)

Base: `https://googleads.googleapis.com/v26/`

| Operation | Method and path |
|---|---|
| List accessible customers | `GET /v26/customers:listAccessibleCustomers` |
| Create client account | `POST /v26/customers/{MANAGER_CUSTOMER_ID}:createCustomerClient` |
| Campaign budgets | `POST /v26/customers/{CUSTOMER_ID}/campaignBudgets:mutate` |
| Campaigns | `POST /v26/customers/{CUSTOMER_ID}/campaigns:mutate` |
| Grouped (atomic, multi-resource) | `POST /v26/customers/{CUSTOMER_ID}/googleAds:mutate` |
| GAQL search (paged) | `POST /v26/customers/{CUSTOMER_ID}/googleAds:search` |
| GAQL search stream | `POST /v26/customers/{CUSTOMER_ID}/googleAds:searchStream` |
| Ad group criteria (keywords) | `POST /v26/customers/{CUSTOMER_ID}/adGroupCriteria:mutate`. This follows the documented `{resource-collection}:mutate` pattern; **the exact path is NOT IN DOCS on the pages read** (the REST reference URL returned 404: PAGE NOT READABLE) |

Mutate body: `operations[]`, each holding one of `create` (no resourceName), `update` (with resourceName) plus `updateMask` (a comma-separated list of fields), or `remove` (a resourceName, which sets the status to REMOVED). `partialFailure` is supported by some services.
`validateOnly` and `responseContentType`: **NOT IN DOCS** on the mutate page.
Response: "a successful create response includes the resourceName". **No response JSON example is in the docs.**

JSON field names are lowerCamelCase. GAQL query text stays snake_case, but results come back in lowerCamelCase
(source: https://developers.google.com/google-ads/api/rest/design/json-mappings, read 2026-11-11).
Whether int64 micros are encoded as JSON strings: **NOT IN DOCS** on that page. The getting-started sample
shows `"amountMicros": "50000000"` (a string), while the REST examples page shows `500000` (a number).

---

## 4. CustomerService.CreateCustomerClient

Source: https://developers.google.com/google-ads/api/docs/account-management/create-account (read 2026-11-11)

- `POST https://googleads.googleapis.com/v26/customers/{MANAGER_CUSTOMER_ID}:createCustomerClient`. The path uses the **parent manager's** ID.
- Body `customerClient` fields:
  - `descriptiveName` (mutable)
  - `currencyCode` (ISO 4217, **immutable**)
  - `timeZone` (e.g. `America/New_York`, **immutable**)
- The docs' curl example sends `"descriptiveName": "Account created with CustomerService #RANDOM"`, `"currencyCode": "USD"` and `"timeZone": "America/New_York"`.
- Response: `CreateCustomerClientResponse` with "the `resource_name` (`customers/{new_customer_id}`)". **No JSON response sample is in the docs.**
- `login-customer-id` is needed only when the parent manager is reached through an ancestor manager.
- **Eligibility:** "available only to advertisers who have spent more than $1,000 USD and are in good standing with Google Ads policies."
- **Access level:** the access-levels page says **Explorer excludes account creation**, so Basic or higher is needed for production.
- Errors: `TOO_MANY_ACCOUNTS`, `TOO_MANY_ACCOUNTS_AT_MANAGER`, `MAX_DEPTH_EXCEEDED`, `CREATION_DENIED_INELIGIBLE_MCC`. `email_address` and `access_role` in the request work only for allowlisted accounts; other accounts must invite users through `CustomerUserAccessInvitationService`.
- A new account may return `CUSTOMER_NOT_FOUND` for a few minutes. Wait about 5 minutes, then retry every 30 seconds (from common-errors).

---

## 5. CampaignBudgetService

Source: https://developers.google.com/google-ads/api/docs/campaigns/budgets/create-budgets (read 2026-11-11)
Source: https://developers.google.com/google-ads/api/docs/campaigns/search-campaigns/getting-started (read 2026-11-11)

- `amount_micros`: "an average daily budget". `period` defaults to `DAILY`.
- **Campaign total (lifetime-like) budget:** "set the budget period to CUSTOM_PERIOD and set total_amount_micros."
  - **Search is allowed.** The listed types are Demand Gen, Performance Max, **Search**, Standard Shopping and YouTube.
  - "you can only set a campaign total budget for campaigns with a set start and end date". Use `Campaign.start_date_time` and `Campaign.end_date_time` in the format `yyyy-MM-dd HH:mm:ss`.
  - Omitting the end causes `CampaignError.END_DATE_TIME_REQUIRED_FOR_TOTAL_BUDGET`.
  - `explicitly_shared` must be `false` with `total_amount_micros`.
- `explicitly_shared` "defaults to `true` if omitted in a `create` operation". Set it to `false` for a one-campaign budget.
- `delivery_method`: the samples use `STANDARD`. A definition is NOT IN DOCS on this page.
- A REST sample for total budgets is **NOT IN DOCS** ("a direct REST code sample for this step isn't provided here").
- Micros: 1,000,000 micros equal 1 unit of the account currency. Google's sample uses `50000000` for 50 units. The metrics reference page was too large to reach the `cost_micros` entry today, so the unit definition is **NOT IN DOCS (on the portion read)**.

Budget create (reconstructed field-for-field from the REST examples' key tree):

```json
{
  "operations": [
    {
      "create": {
        "name": "My Campaign Budget #RANDOM",
        "amountMicros": 500000
      }
    }
  ]
}
```

---

## 6. Search campaign, ad group, keywords, responsive search ad

Source: https://developers.google.com/google-ads/api/rest/examples (read 2026-11-11)
Source: https://developers.google.com/google-ads/api/docs/campaigns/search-campaigns/getting-started (read 2026-11-11)
Source: https://developers.google.com/google-ads/api/docs/responsive-search-ads/create-responsive-search-ads (read 2026-11-11)

Required or notable fields (from the getting-started mutate-order table):
- **Campaign:**
  - `name`
  - `status` (`PAUSED` or `ENABLED`)
  - `advertising_channel_type: SEARCH`
  - **`contains_eu_political_advertising`** (`DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING` or `CONTAINS_EU_POLITICAL_ADVERTISING`)
  - `network_settings` (`target_partner_search_network` only for Google partner accounts; otherwise false or omitted)
  - a bidding strategy (e.g. `manual_cpc`, `maximize_conversions`, `target_cpa`; the samples use `targetSpend: {}`)
  - `campaign_budget`
- **AdGroup:** `name`, `type: SEARCH_STANDARD`, `status`, and optionally `cpc_bid_micros` (Manual CPC).
- **AdGroupCriterion (keyword):** `status`, `keyword.text`, and `keyword.match_type` (`EXACT`, `PHRASE` or `BROAD`). `negative` is immutable (remove and re-add to flip it). The resource name is `customers/{customer_id}/adGroupCriteria/{ad_group_id}~{criterion_id}`. A keyword text length limit is NOT IN DOCS on the pages read. Policy violations can fail the create; see the policy-exemption docs.
- **Responsive search ad:**
  - 3 to 15 headlines of at most 30 characters each, and 2 to 4 descriptions of at most 90 characters each. Duplicates fail with `AssetError.DUPLICATE_ASSET`.
  - Optional pins: `HEADLINE_1` to `HEADLINE_3`, `DESCRIPTION_1` and `DESCRIPTION_2`.
  - At least one `final_urls` entry is required.
  - `path1` and `path2` take at most 15 characters each, and `path2` requires `path1`.
  - Updating headlines with a field mask replaces the whole list.
- Guidance from the sample: "Set the campaign to PAUSED when creating it to prevent the ads from immediately serving." Then "Set to ENABLED once you've added targeting and the ads are ready to serve."

Grouped atomic create (reconstructed field-for-field from the REST examples' key tree) is `POST /v26/customers/{CUSTOMER_ID}/googleAds:mutate`
with headers `Content-Type: application/json`, `login-customer-id: {MANAGER_CUSTOMER_ID}` and `Authorization: Bearer {OAUTH2_ACCESS_TOKEN}`.
**The published example sends no developer-token header.**

```json
{
  "mutateOperations": [
    {
      "campaignBudgetOperation": {
        "create": {
          "resourceName": "customers/CUSTOMER_ID/campaignBudgets/-1",
          "name": "My Campaign Budget #RANDOM",
          "deliveryMethod": "STANDARD",
          "amountMicros": 500000,
          "explicitlyShared": false
        }
      }
    },
    {
      "campaignOperation": {
        "create": {
          "resourceName": "customers/CUSTOMER_ID/campaigns/-2",
          "status": "PAUSED",
          "advertisingChannelType": "SEARCH",
          "geoTargetTypeSetting": {
            "positiveGeoTargetType": "PRESENCE_OR_INTEREST",
            "negativeGeoTargetType": "PRESENCE_OR_INTEREST"
          },
          "name": "My Search campaign #RANDOM",
          "campaignBudget": "customers/CUSTOMER_ID/campaignBudgets/-1",
          "targetSpend": {}
        }
      }
    },
    {
      "adGroupOperation": {
        "create": {
          "resourceName": "customers/CUSTOMER_ID/adGroups/-3",
          "campaign": "customers/CUSTOMER_ID/campaigns/-2",
          "name": "My ad group #RANDOM",
          "status": "PAUSED",
          "type": "SEARCH_STANDARD"
        }
      }
    },
    {
      "adGroupAdOperation": {
        "create": {
          "adGroup": "customers/CUSTOMER_ID/adGroups/-3",
          "status": "PAUSED",
          "ad": {
            "responsiveSearchAd": {
              "headlines": [
                { "pinned_field": "HEADLINE_1", "text": "An example headline" },
                { "text": "Another example headline" },
                { "text": "Yet another headline" }
              ],
              "descriptions": [
                { "text": "An example description" },
                { "text": "Another example description" }
              ],
              "path1": "all-inclusive",
              "path2": "deals"
            },
            "finalUrls": ["https://www.example.com"]
          }
        }
      }
    }
  ]
}
```

- The published example uses `pinned_field` in snake_case inside otherwise camelCase JSON. It is kept as published. The JSON-mapping rule says the field would be `pinnedField`, so test both.
- **The published example omits `containsEuPoliticalAdvertising`**, which the getting-started table lists as required. Include it: `"containsEuPoliticalAdvertising": "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING"`.
- Temporary negative IDs (`-1`, `-2`, `-3`) link new resources within one request.
- A keyword criterion example is **NOT IN DOCS** on the REST examples page. Following the documented fields and the mutate pattern, add an `adGroupCriterionOperation.create` with `adGroup`, `status`, and `keyword: {text, matchType}`.

### Default targeting in Wassel's create (board E8c, 2 December 2026)

Google: "Without location targeting, your ads would show in all regions worldwide" ([location targeting](https://developers.google.com/google-ads/api/docs/targeting/location-targeting), read 2026-12-02). The customer pays for those clicks under the customer-pays decision, so every Search campaign Wassel creates carries a default, in the same atomic `googleAds:mutate` as the paused campaign (`GOOGLE_DEFAULT_TARGETING` in `api/_lib/ads/adapters/google.ts`):

- **Location:** Saudi Arabia, `campaignCriterionOperation.create` `{campaign: "customers/{ID}/campaigns/-2", location: {geoTargetConstant: "geoTargetConstants/2682"}}`, with the campaign's `geoTargetTypeSetting` `{positiveGeoTargetType: "PRESENCE", negativeGeoTargetType: "PRESENCE"}`: people in Saudi Arabia, not people only searching about it.
- **Languages:** none. Until 3 December 2026 the create also sent Arabic (`languageConstants/1019`) and English (`…/1000`). Google removed campaign-level language targeting from Search campaigns in late September 2026 ([Google Ads developer blog, 13 August 2026](https://developers.google.com/ads/blog/posts/2026/08/google-ads-language-targeting-changes); also [Search Engine Land](https://searchengineland.com/google-ads-is-removing-language-targeting-from-search-campaigns-484831)). Search ads now match on the language of the ad and landing page and the searcher's language preferences. Existing language criteria are still returned but do nothing, and Google asks API callers to stop sending them for new Search campaigns (it documents `ContextError.OPERATION_NOT_PERMITTED_FOR_CONTEXT` for adding one). The 2 Dec dry-run campaign 24582402405 still carries the two inert criteria; Google Ads shows its language as "—".
- **Networks:** Google Search only, the campaign's `networkSettings` `{targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false, targetPartnerSearchNetwork: false}` (no search partners, no Display Network).

The location criterion follows the campaign operation it points at (temporary id `-2`) and comes before the ad group. The campaign is still created `PAUSED`. There is no country or language picker yet; Saudi Arabia only is the default. Bidding is unchanged (`targetSpend: {}`, no per-click ceiling); a top price per click is a separate decision.

### Whole days only for start and end (live refusal, 2 December 2026)

The first real create on TEST (customer 300-022-3874, 2 Dec 15:09 UTC) was refused. A `validateOnly: true` copy of the same request named the only cause:

- `DATE_RANGE_ERROR_END_TIME_MUST_BE_THE_END_OF_A_DAY`: "The date time string must end with 23:59:59 to indicate the end of the day." The form sent `2026-12-16 00:00:00`.
- A second check with a start of `15:30:00` gave `DATE_RANGE_ERROR_START_TIME_MUST_BE_THE_START_OF_A_DAY` ("must end with 00:00:00").

With `startDateTime` `2026-12-09 00:00:00` and `endDateTime` `2026-12-15 23:59:59` the whole request (budget, campaign, Saudi Arabia, the two language criteria then still sent, ad group, keywords, ad) validated with `200 {}`.

So Google runs a campaign in whole days of the customer's time zone. `schedule()` in `api/_lib/ads/adapters/google.ts` narrows the chosen times to the whole days inside them, so a campaign never runs outside what the person chose:

- A start after 00:00:00 moves to 00:00:00 the next day.
- An end other than 23:59:59 moves back to 23:59:59 the day before. An end of 12:00 am is the same moment, one second earlier.
- Less than one whole day is refused before anything is sent.

The durable `ends_at` follows the sent end (for example `2026-12-15T20:59:59Z` for Riyadh). The form's pickers are unchanged: 12:00 am to 12:00 am gives exactly the chosen days.

### Enable (mutate status to ENABLED)
The REST examples document update with `updateMask`. Reconstructed from the key tree (that example renames; set `status` the same way):

```json
{
  "operations": [
    {
      "update": {
        "resourceName": "customers/CUSTOMER_ID/campaigns/CAMPAIGN_ID",
        "name": "A changed campaign name #RANDOM"
      },
      "updateMask": "name"
    }
  ]
}
```

For activation, the documented pattern gives `"update": {"resourceName": "...", "status": "ENABLED"}, "updateMask": "status"`.
A dedicated status example is **NOT IN DOCS**.

---

## 7. Reporting: GoogleAdsService search with GAQL

Source: https://developers.google.com/google-ads/api/rest/examples (read 2026-11-11)
Source: https://developers.google.com/google-ads/api/docs/query/date-ranges (read 2026-11-11)
Source: https://developers.google.com/google-ads/api/docs/reporting/overview (read 2026-11-11)

- `POST /v26/customers/{CUSTOMER_ID}/googleAds:search` with body `{"query": "...", "page_token": "PAGE_TOKEN"}`. This call is paged.
- `searchStream` streams the "entire dataset over a single connection".
- The make-first-call sample POSTs `{"query": "SELECT campaign.id, campaign.name, campaign.network_settings.target_content_network FROM campaign ORDER BY campaign.id"}` to `googleAds:searchStream`.
- REST examples query fields: `campaign.name`, `campaign_budget.amount_micros`, `campaign.status`, `campaign.optimization_score`, `campaign.advertising_channel_type`, `metrics.clicks`, `metrics.impressions`, `metrics.ctr`, `metrics.average_cpc`, `metrics.cost_micros`, `campaign.bidding_strategy_type`, with `FROM campaign WHERE segments.date DURING LAST_7_DAYS AND campaign.status != 'REMOVED'`.
- Date filters:
  - `segments.date BETWEEN 'YYYY-MM-DD' AND 'YYYY-MM-DD'`, or comparison operators (`YYYYMMDD` also works).
  - `DURING` accepts only literals: `TODAY`, `YESTERDAY`, `LAST_7_DAYS`, `LAST_14_DAYS`, `LAST_30_DAYS`, `LAST_BUSINESS_WEEK`, `THIS_MONTH`, `LAST_MONTH`, `THIS_WEEK_SUN_TODAY`, `THIS_WEEK_MON_TODAY`, `LAST_WEEK_SUN_SAT`, `LAST_WEEK_MON_SUN`.
  - **Ranges are evaluated in the account's `customer.time_zone`**, not UTC.
  - Daily segmentation reaches back about 37 months.
- Whether selecting `segments.date` requires a date filter: **NOT IN DOCS** on the date-ranges page.
- A response JSON example: **NOT IN DOCS** (the reporting overview and REST examples include none). Per the JSON-mapping rule, results come back in lowerCamelCase, e.g. `results[].metrics.costMicros`.

Wassel's daily query, built only from documented fields and syntax:

```sql
SELECT campaign.id, segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks
FROM campaign
WHERE segments.date BETWEEN '2026-11-01' AND '2026-11-10'
```

---

## 8. Error format

Source: https://developers.google.com/google-ads/api/docs/get-started/handle-errors (read 2026-11-11)
Source: https://developers.google.com/google-ads/api/docs/get-started/common-errors (read 2026-11-11)

REST error (reconstructed field-for-field from the docs' key tree):

```json
{
  "code": 3,
  "message": "Request contains an invalid argument.",
  "details": [
    {
      "@type": "type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure",
      "errors": [
        {
          "errorCode": { "requestError": "REQUIRED_FIELD_MISSING" },
          "message": "Required field is missing",
          "location": {
            "fieldPathElements": [
              { "fieldName": "ad_group", "index": 0 },
              { "fieldName": "name" }
            ]
          }
        }
      ],
      "requestId": "unique_request_id_12345"
    }
  ]
}
```

As shown in the docs, the numeric `code` sits at the top level and there is no `status` string. Log `requestId` for support.

Common errors:
- `CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION`: a Test-access project called a production account (v24 and earlier returned `ACTION_NOT_PERMITTED`).
- `USER_PERMISSION_DENIED`: `login-customer-id` is missing.
- `CLIENT_CUSTOMER_ID_INVALID`: the ID still has hyphens.
- `CUSTOMER_NOT_ENABLED`, `CUSTOMER_NOT_FOUND` (a new account), `NOT_ADS_USER`, `ACCESS_TOKEN_SCOPE_INSUFFICIENT`, `OAUTH_TOKEN_INVALID`, `GOOGLE_ACCOUNT_COOKIE_INVALID`.
- `invalid_grant`: the refresh token expired or was revoked (7 days in Testing consent mode).
- Retry guidance is NOT IN DOCS on these pages; it is in the separate "Understand API errors" guide, not read today.

---

## 9. Test manager accounts

Source: https://developers.google.com/google-ads/api/docs/best-practices/test-accounts (read 2026-11-11)

- Sign in with a Google Account **not linked** to a production manager. Use **Create a test manager account**, choose **New Google Ads Account** and confirm the red **Test account** label.
- Client accounts created inside the test manager are automatically test accounts. Check with `customer.test_account = true`.
- Use the test client ID as `customer_id` and the test manager ID as `login-customer-id`.
- They work with **Test access**, so no production approval is needed. Explorer is needed for `validate_only` against production.
- Limits:
  - "serving metrics---like impressions, conversions, or cost data---are empty."
  - There is no billing, so ads never serve or charge.
  - Bid simulations, conversion uploads and billing cannot be tested.
  - Up to 50 test accounts per test manager.
  - Accounts inactive for a year are deleted.
  - Test and production hierarchies cannot interact.

---

## 10. Third-party policy (Wassel manages ads for customers)

Source: https://support.google.com/adspolicy/answer/6086450 (read 2026-11-11)
Source: https://support.google.com/adspolicy/answer/16489093 (read 2026-11-11), the transparency requirements linked from 6086450

From 6086450:
- Be "honest and transparent about your company, services, associated costs, and expected results."
- "use a separate account for each end-advertiser that you manage."
- Prohibited: "harassing, abusive, or untrustworthy tactics"; false, misleading or unrealistic claims; and a sustained pattern of violations, e.g. verifying a customer's account as your own or enabling circumvention.

From 16489093 (transparency):
- If your terms include a monthly report, it must contain "data on costs, clicks, and impressions at the Google advertising account level". **Costs must be the exact amount Google charged, excluding your fees.**
- Any other cost or performance reports must cover Google products specifically.
- Deliver reports in an easily accessible way (email, website), or let customers sign in to their accounts.
- **Management fee:** if you charge one separately, disclose it clearly, notify new customers in writing before their first purchase, and list it on all invoices.
- If 80% or more of customers spend under $1,000 USD per month, share "Advertiser guide: Working with third parties", link it visibly on your website, and notify customers at sale and renewal.
- On request, give customers their Google Ads customer IDs.

What this means for Wassel: one Google Ads client account per developer company. The customer-facing report must
show Google cost (from `metrics.cost_micros`), clicks and impressions per account, kept separate from any Wassel fee,
and the customer ID must be shown or available on request.

---

## 11. Gotchas for Wassel

1. **There is no developer token any more.** Access is tied to the Google Cloud project that owns the OAuth client. Do not build developer-token storage and do not send the header.
2. **Explorer access cannot create accounts.** `createCustomerClient` needs Basic or higher (Basic needs brand verification) **and** an advertiser with more than $1,000 USD spend in good standing.
3. The Cloud project must not be on the Free Trial, or Basic and Explorer approval is rejected (a known issue).
4. With the consent screen in Testing, refresh tokens die after 7 days. Publish the consent screen to production.
5. Search **can** use a campaign total budget (`CUSTOM_PERIOD` plus `total_amount_micros`), but only with start and end date-times and `explicitly_shared: false`.
6. `contains_eu_political_advertising` is required on Search campaigns, yet missing from Google's own REST example.
7. Create everything `PAUSED`, then update `status: ENABLED` with `updateMask: status`.
8. `login-customer-id` uses digits only. Forgetting it returns `USER_PERMISSION_DENIED`.
9. GAQL dates are in the account time zone. Cost comes in micros of the account currency.
10. Test accounts return **empty metrics**, so reporting cannot be verified there.
11. Micro values appear as JSON strings in one Google sample and as numbers in another. Accept both.

---

## Verification and access needed for a live test

1. **Connect.** The `wassel-marketing` project has Basic access and TEST has the OAuth client settings. The app requests `adwords` and `openid`. Use a directly accessible Google Ads test advertiser and an authorized test identity.
2. **Public OAuth.** The app is External and In production with verified branding published. Follow the [verification package](../../app-review/google-ads.md) for the separate sensitive `adwords` review and real consent and account-selection demonstration.
3. **Campaigns.** The project's Basic access (which covers everything Explorer allowed) supports paused Search campaign creation and reporting on eligible existing accounts. Wassel's own campaign gates also need a reviewed TEST activation. Google test accounts support paused campaign creation and do not return serving metrics.
4. **Funded billing.** The project satisfies the Basic access requirement. Verify the manager's monthly invoicing, eligible SAR payments account and independent payer credential before any funded test. Confirm any account-creation eligibility if the workflow needs `createCustomerClient`. Standard access is for usage that needs more than 15,000 operations per rolling 24 hours.
5. **Advertiser transparency.** Use one Ads account per advertiser, obtain applicable fee acknowledgement and keep Google cost, clicks and impressions separate from any Wassel fee.

[Google Ads access levels](https://developers.google.com/google-ads/api/docs/api-policy/access-levels) ·
[Google Ads test accounts](https://developers.google.com/google-ads/api/docs/best-practices/test-accounts) ·
[Billing API requirements](https://developers.google.com/google-ads/api/docs/billing/overview)


---

## 12. Ads writes (B14, B18) — read 2026-11-16

These are the only additional Google facts used by the Wassel-pays implementation. They come from the official
material listed below, not from a live account. Request and response names are the v26 protobuf fields under the
lowerCamelCase REST JSON mapping in §3. No developer token is sent (§2). `{MANAGER}` is the configured ten-digit
manager id, `{CLIENT}` is the chosen connected client customer, and `{MANAGER_LINK_ID}` and `{ID}` are numeric ids
returned by Google. They are placeholders, not account values.

Sources:

- https://developers.google.com/google-ads/api/docs/account-management/linking-manager-accounts
- https://developers.google.com/google-ads/api/docs/billing/billing-setups
- https://developers.google.com/google-ads/api/docs/billing/account-budgets
- https://developers.google.com/google-ads/api/reference/rpc/v26/BillingSetupService/MutateBillingSetup
- https://developers.google.com/google-ads/api/reference/rpc/v26/PaymentsAccountService/ListPaymentsAccounts
- https://developers.google.com/google-ads/api/reference/rpc/v26/CustomerClientLinkService/MutateCustomerClientLink
- https://developers.google.com/google-ads/api/reference/rpc/v26/CustomerManagerLinkService/MutateCustomerManagerLink
- HTTP bindings and resource fields: https://github.com/googleapis/googleapis/tree/master/google/ads/googleads/v26/services
  (`billing_setup_service.proto`, `payments_account_service.proto`, `customer_client_link_service.proto`,
  `customer_manager_link_service.proto`) and
  https://github.com/googleapis/googleapis/tree/master/google/ads/googleads/v26/resources

### Manager access-token exchange

Use the refresh contract in §2 with the manager user's credentials, never the client customer's token:

- Method/path: `POST https://oauth2.googleapis.com/token`; no query string.
- Header: `Content-Type: application/x-www-form-urlencoded`.
- Form body: `grant_type=refresh_token`, `refresh_token=APP_GOOGLE_ADS_MANAGER_REFRESH_TOKEN`,
  `client_id=APP_GOOGLE_ADS_CLIENT_ID`, `client_secret=APP_GOOGLE_ADS_CLIENT_SECRET`.
- Response: `access_token` and numeric `expires_in` seconds from the documented refresh response; an optional new
  `refresh_token` is not required. Wassel caches the access token until five minutes before expiry and applies a
  15-second timeout. Tokens, secrets and provider error details are not returned or logged.

### Manager invites the client: MutateCustomerClientLink

The linking guide says: "Account linking must be initiated by the manager account and accepted by the client
account."

- Method/path: `POST https://googleads.googleapis.com/v26/customers/{MANAGER}/customerClientLinks:mutate`.
- Headers: `Authorization: Bearer <manager access token>`, `login-customer-id: {MANAGER}`,
  `Content-Type: application/json`; no query string.
- Body, using the documented `operation.create` field:

```json
{
  "operation": {
    "create": {
      "clientCustomer": "customers/{CLIENT}",
      "status": "PENDING"
    }
  }
}
```

- Response field read: `result.resourceName`, with resource form
  `customers/{MANAGER}/customerClientLinks/{CLIENT}~{MANAGER_LINK_ID}`. Wassel accepts the suffix only when it is
  digits and the manager/client path ids match; it persists `pending` until readback.
- **NOT IN DOCS:** a REST JSON response example for this method. The field above comes from the RPC response proto,
  not a captured REST example.
- **NOT IN DOCS:** exact error strings for an already-existing link. Wassel therefore handles **any** non-2xx invite
  by reading the link with the GAQL below before failing or retrying; it does not match error prose or blindly send
  another invite.

### Client accepts: MutateCustomerManagerLink

- Method/path: `POST https://googleads.googleapis.com/v26/customers/{CLIENT}/customerManagerLinks:mutate`.
- Headers: `Authorization: Bearer <client access token>` obtained through the existing renewable connection,
  `login-customer-id: {CLIENT}`, `Content-Type: application/json`; no query string.
- Body, using the documented `operations[]`, `updateMask`, and `update.resourceName` fields:

```json
{
  "operations": [
    {
      "updateMask": "status",
      "update": {
        "resourceName": "customers/{CLIENT}/customerManagerLinks/{MANAGER}~{MANAGER_LINK_ID}",
        "status": "ACTIVE"
      }
    }
  ]
}
```

- Response field read: `results[].resourceName`. The returned resource must match the update resource, and Wassel
  still records `active` only after the manager-link GAQL readback. `REFUSED` and `INACTIVE` are the other statuses
  used by the documented update operation. `:moveManagerLink` is not used or permitted.
- **NOT IN DOCS:** a REST JSON response example for this method. The field above comes from the RPC response proto,
  not a captured REST example.

### List usable payments accounts: ListPaymentsAccounts

`ListPaymentsAccounts` returns "all payments accounts associated with all managers between the login customer ID
and specified serving customer."

- Method/path: `GET https://googleads.googleapis.com/v26/customers/{CLIENT}/paymentsAccounts`; no query string or
  request body.
- Headers: `Authorization: Bearer <manager access token>`, `login-customer-id: {MANAGER}`. The GET has no JSON body
  and therefore needs no JSON Content-Type header.
- Response field read: `paymentsAccounts[]`, whose documented fields include `resourceName`, `paymentsAccountId`
  (16 digits), `name`, `currencyCode`, `paymentsProfileId` (12 digits), `secondaryPaymentsProfileId`, and
  `payingManagerCustomer`. Resource form:
  `customers/{CLIENT}/paymentsAccounts/{payments_account_id}`.
- Wassel selects exactly one entry whose dashed `paymentsAccountId` equals the configured value, whose
  `payingManagerCustomer` is `customers/{MANAGER}`, whose `currencyCode` is `SAR`, and whose resource is exactly the
  corresponding client resource. A missing or ambiguous match refuses with `payments_account_missing`.
- **NOT IN DOCS:** a REST JSON response example for this method. The fields above come from the resource and RPC
  response protos, not a captured REST example.

### Create a setup on that existing account: MutateBillingSetup

BillingSetup documentation distinguishes `paymentsAccount`, for an existing payments account, from
`paymentsAccountInfo`, which creates a **new** payments account. Wassel never sends the latter.

- Method/path: `POST https://googleads.googleapis.com/v26/customers/{CLIENT}/billingSetups:mutate`.
- Headers: `Authorization: Bearer <manager access token>`, `login-customer-id: {MANAGER}`,
  `Content-Type: application/json`; no query string.
- Body, using the documented `operation.create`, `paymentsAccount`, and `startTimeType` fields:

```json
{
  "operation": {
    "create": {
      "paymentsAccount": "customers/{CLIENT}/paymentsAccounts/{payments_account_id}",
      "startTimeType": "NOW"
    }
  }
}
```

- Response field read: `result.resourceName` in the form `customers/{CLIENT}/billingSetups/{ID}`. Wassel records the
  numeric setup id and `pending`, then reads the actual status; a mutate response does not by itself prove payer
  approval.
- Documented statuses are `PENDING`, `APPROVED_HELD` (monthly invoicing only), `APPROVED`, and `CANCELLED`. The
  BillingSetup resource also exposes output-only `id` and `status`; `startDateTime` is future-only, `startTimeType`
  allows only `NOW`, and `NOW` is the only acceptable start if the customer has no approved setup.
- **NOT IN DOCS:** a REST JSON response example for this method. The field above comes from the RPC response proto,
  not a captured REST example.
- **NOT IN DOCS:** whether a client that already has its own approved billing setup can switch to a manager payments
  account with `NOW`. This must be established with Google before relying on that transition. Wassel rechecks rather
  than assuming approval.

### Stop Wassel paying: BillingSetup removal and its boundary

Before changing billing, Wassel skips ENDED, REMOVED and confirmed-paused `ending` campaigns, pauses every other
registered Wassel campaign and every ENABLED outside campaign through the manager helper, and audits the outside
outcomes. One unconfirmed pause does not stop the other attempts. Wassel records sticky `stop_requested`, reports the
unconfirmed campaign ids/names, and does not read or mutate BillingSetup in that case. After all pauses are confirmed,
it reads the BillingSetup again rather than relying on the status saved before those pauses. For a `PENDING` setup, or
an `APPROVED` setup whose `startDateTime` is still in the future, the documented remove operation is used:

- Method/path: `POST https://googleads.googleapis.com/v26/customers/{CLIENT}/billingSetups:mutate`.
- Headers: `Authorization: Bearer <manager access token>`, `login-customer-id: {MANAGER}`,
  `Content-Type: application/json`; no query string.
- Body:

```json
{
  "operation": {
    "remove": "customers/{CLIENT}/billingSetups/{ID}"
  }
}
```

- Response field read: `result.resourceName`, which must equal the removed resource before Wassel records its local
  `cancelled` state. No `paymentsAccountInfo` or invented cancellation field is sent.
- **NOT IN DOCS:** a REST JSON response example for this remove operation. The request and response fields come from
  the v26 RPC and resource protos.

For an active `APPROVED` setup, **NOT IN DOCS: an API operation that terminates the setup**. Wassel sends no billing
mutation in that case. It records the internal `stop_requested` state, blocks every later turn-on and setup attempt,
and tells the operator to end the setup in Google Ads billing settings or through Google support. This internal
state is not a claimed Google BillingSetup status. An `APPROVED_HELD` setup likewise receives no invented removal;
its operator next step is to review it in Google. A stop after client-token revocation can still read through the
active manager link, but any billing mutation still requires the selected, connected client customer.

### Billing readback and campaign-spend GAQL

All these calls use `POST https://googleads.googleapis.com/v26/customers/{CUSTOMER}/googleAds:search`, a body
`{"query":"..."}`, and `Content-Type: application/json`. They have no query string. The response follows the
search result mapping in §7: `results[]` contains the selected resource and metric fields in lowerCamelCase. Search
pagination, when requested, uses the existing `pageToken` request field and `nextPageToken` response field. Invalid,
missing, or unreadable results fail closed.

1. **Manager-link readback.** Path customer `{MANAGER}`; headers `Authorization: Bearer <manager access token>` and
   `login-customer-id: {MANAGER}`:

```sql
SELECT customer_client_link.client_customer, customer_client_link.manager_link_id, customer_client_link.status
FROM customer_client_link
WHERE customer_client_link.client_customer = 'customers/{CLIENT}'
```

   Read `results[].customerClientLink.clientCustomer`, `.managerLinkId`, and `.status`. Map `PENDING`, `ACTIVE`,
   `REFUSED`, `INACTIVE` to lower-case storage values; any other value becomes `failed` with its raw enum retained
   only in the server-side detail, not shown as a provider credential or token.

2. **Billing-setup readback.** Path customer `{CLIENT}`; headers `Authorization: Bearer <manager access token>` and
   `login-customer-id: {MANAGER}`:

```sql
SELECT billing_setup.id, billing_setup.status, billing_setup.payments_account,
       billing_setup.start_date_time, billing_setup.end_date_time, billing_setup.end_time_type
FROM billing_setup
```

   Read `results[].billingSetup.id`, `.status`, `.paymentsAccount`, `.startDateTime`, `.endDateTime`, and
   `.endTimeType`. Only setups whose payments resource exactly equals the selected Wassel resource are considered;
   there is no fallback to the client's own or another payments account. If only another resource is present, the
   stored billing state is `none` with detail "The account is billed to another payments account." Wassel is payer
   only when the manager link is active, that exact setup is `APPROVED`, its start wall time has arrived, and it has
   `endTimeType = FOREVER` or an end wall time later than now. Compare `yyyy-MM-dd HH:mm:ss` strings in Asia/Riyadh;
   the account time zone is assumed to be Asia/Riyadh because the chosen-customer record has no time-zone field.
   Missing or invalid schedule fields fail closed. This readback happens on demand and again immediately before
   every turn-on. The selected setup's `startDateTime` is persisted for the outside-spend window below. A previously
   recorded `stop_requested` remains sticky across readbacks.

3. **Campaign-status recheck after an unclear enable.** Path customer `{CLIENT}`; use the client connection's access
   token and existing registry-bound campaign search permit, with the same headers as the outside-spend read below:

```sql
SELECT campaign.id, campaign.status
FROM campaign
WHERE campaign.id = {CAMPAIGN_ID}
```

   Exactly one matching `ENABLED` or `PAUSED` result updates the durable status. Any other answer leaves it unchanged.
   `ENABLED` keeps the wallet hold. `PAUSED` releases an open hold only when the durable state before this readback
   was `enabling` or `enable_unclear`, the hold has been open for at least three hours, no spend was previously
   settled, and a fresh daily-spend read using (6) from the hold's opening Riyadh day through today (without the
   ordinary sync's 90-day cap) returns zero cost on every row. The daily rows are upserted whether their cost is
   zero or positive. Any positive cost keeps the hold, runs the normal `recordDailySpend` settlement with
   over-budget pause and `closeDueHolds`, and reports `hold_kept: true`. Zero-spend cancellation reports
   `hold_released` only when `cancelHold` returned `ok === true`; every other outcome reports `hold_kept`. A
   previously `ENABLED` campaign's hold is never released merely because its unsettled ledger says zero. An unclear
   status or spend read keeps the hold. A definite enable refusal instead restores durable `PAUSED` and cancels the
   new hold; an unclear enable keeps `enable_unclear`, answers `enable_unconfirmed` with `hold_kept: true`, and never
   sends a second ENABLED mutate. The screen exposes this read as **Check at Google** for
   `enabling`/`enable_unclear`.

4. **Account-wide outside-spend guard before turn-on and every sync.** Path customer `{CLIENT}`. The query is built
   from the documented campaign, segment and metric fields and `BETWEEN` syntax in §7:

```sql
SELECT campaign.id, campaign.name, segments.date, metrics.cost_micros
FROM campaign
WHERE segments.date BETWEEN 'YYYY-MM-DD' AND 'YYYY-MM-DD'
```

   Read `results[].campaign.id`, `.campaign.name`, `.segments.date`, and `.metrics.costMicros`, following every
   result page. The second date is today in Asia/Riyadh. The first is the later of today minus 29 Riyadh days and
   the date portion of the selected BillingSetup's `startDateTime`; if that start is still in the future, there is
   no report to inspect. This explicit range includes today; `DURING LAST_30_DAYS` excludes today and is not used.
   Normally this read uses the client token and existing registry-bound campaign permit, with
   `login-customer-id` only when that account supplies one. If the client token or choice is unavailable, the read
   instead uses `Authorization: Bearer <manager access token>` and `login-customer-id: {MANAGER}` through the stored
   active manager link.

   Aggregate each non-Wassel campaign's positive cost over the window. Before turn-on, any such cost refuses with
   `outside_spend` before a wallet hold or enable mutate, and supplies the campaign names, aggregate cost micros and
   clear dates. A campaign's block clears on the day after its latest positive-cost day leaves the rolling window
   (latest spend date plus 30 days); past spend cannot be undone. A missing, incomplete or invalid report fails
   closed.

   Single-hold sync runs this check before reading or settling that hold. Batch sync runs it once for every affected
   customer before any settlement. On finding outside cost during sync, Wassel pauses each outside campaign through
   the manager token and active manager link, using `login-customer-id: {MANAGER}` and the documented §6 operation:

```json
{
  "operations": [
    {
      "update": {
        "resourceName": "customers/{CLIENT}/campaigns/{CAMPAIGN_ID}",
        "status": "PAUSED"
      },
      "updateMask": "status"
    }
  ]
}
```

   It records `app_google_ads_outside_spend_events` with the customer, campaign id and name, aggregate cost, window,
   clear date, whether pause was confirmed, detail and creation time. Failure of a pause is recorded, not presented
   as success. The permission-checked read RPC returns only the chosen customer's audit rows to `campaigns.view`.

5. **Other running campaigns before billing setup.** Before listing payments accounts or creating a BillingSetup,
   read path customer `{CLIENT}` with the client-token read or the same active-manager fallback as (4):

```sql
SELECT campaign.id, campaign.name, campaign.status
FROM campaign
WHERE campaign.status = 'ENABLED'
```

   Read `results[].campaign.id`, `.name`, and `.status`. Any `ENABLED` campaign whose id is absent from Wassel's
   durable registry produces `other_campaigns_running` with its names; no payments-account list or billing mutation
   follows. This is a setup-time check, not a scheduler.

6. **Daily Wassel-campaign settlement.** Same client path, token, headers and registry-bound permit as (4), with the
   same active-manager fallback when the client connection is gone. The documented query shape is in §7; Wassel
   substitutes the actual Riyadh-day bounds:

```sql
SELECT campaign.id, segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks
FROM campaign
WHERE segments.date BETWEEN 'YYYY-MM-DD' AND 'YYYY-MM-DD'
```

   Read `campaign.id`, `segments.date`, `metrics.costMicros`, `metrics.impressions`, and `metrics.clicks`. Convert
   cost micros from the SAR customer to SAR, write the existing daily-insight rows, settle through the existing
   wallet RPCs, and close due holds. The sync range starts at the hold's opening Riyadh day, ends today, and is
   limited to 90 days.

Campaign creation, paused/ENABLED status changes and their durable checkpoints retain the exact documented v26
`campaigns:mutate`, `campaignBudgets:mutate`, ad-group, criterion and ad operations in §§5–6. The lifetime budget is
represented by `CUSTOM_PERIOD` and `totalAmountMicros`, and the request customer is resolved only from the chosen
connected campaign account. The ad group and ad remain enabled inside a paused campaign, as §6 documents; that is
not an enabled serving campaign. Pause, status and spend reads may fall back to the manager token and
`login-customer-id: {MANAGER}` through the stored active manager link when the client token or choice is gone.
Create and ENABLE never use that fallback: they still require the chosen, connected client customer. Every
manager-token `campaigns:mutate` goes through one helper that builds only
`{operations:[{update:{resourceName:"customers/{CLIENT}/campaigns/{ID}",status:"PAUSED"},updateMask:"status"}]}`.
The manager permit receives and validates that exact body, including its customer resource, and refuses ENABLED,
name/budget changes and additional root, operation or update fields.

Ending a campaign early requires a confirmed pause, then sets the hold's idempotent `early_close_requested_at` marker,
performs the outside-spend check and current daily settlement, and records durable internal status `ending`. It does
not close the hold in that action. An unclear pause performs no marker or sync; later failures keep the hold. Due-hold
closing selects the marked hold after 24 hours, syncs Google's latest cost with recursive closing disabled, then calls
`app_ad_hold_close`; only that successful close records durable `ENDED`. Before 24 hours the closing RPC returns
`early_close_not_due` and changes nothing, so spend reported after pause and before close is still settled. Normal
end-plus-three-day closing is unchanged. `ending` and `ENDED` are local Wassel states, not Google CampaignStatus
values, and provider PAUSED or ENABLED readbacks cannot reopen them. Activation refuses both states.

### Account-budget boundary

The account-budget source says account budgets "must point to one of the account's billing setups" and "only one
active account budget is allowed per customer."

- **Not built:** `AccountBudgetProposal` or any account-level budget proposal call.
- **NOT IN DOCS:** whether an account budget applies to this manager-payments arrangement without monthly invoicing.
- Consequence: each Wassel campaign has its own total-budget cap, but Wassel does **not** claim a hard account-wide
  cap. The outside-spend GAQL above is a turn-on/sync guard; it is not a scheduler or a substitute for an account
  budget. `wasselBillingEnabled` must remain off until either a confirmed AccountBudgetProposal capped to open
  holds or a scheduled account-wide spend check is running, **and** Google has answered whether account budgets
  apply to a manager payments account. No such scheduler or proposal is built here.

BillingSetup is excluded by Explorer access (§2); Basic access suitable for billing is an owner prerequisite. No
request or response in this section was observed against a live Google account.

## 13. Campaign edits: budget, keywords, ad text (6 December 2026)

Built for TEST on 6 December 2026 (Saad's go). All three edits work only on a Search campaign Wassel created
(one CUSTOM_PERIOD budget of its own, one ad group, one responsive search ad), while it is paused or on and before its
last whole day ends. They use the customer's own Google sign-in, never Wassel's manager login, and none of them turns
a campaign on or off. Code: `api/_lib/ads/adapters/google.ts` (Google calls), `api/_lib/googleAds/campaigns.ts`
(rules and change log), `/api/google-ads` actions `edit_view`, `budget_change`, `keywords_add`, `keyword_status`,
`keyword_remove`, `ad_edit`; screen `src/pages/Marketing/paidAds/GoogleCampaignEdit.tsx` ("Edit" on each row of
"Your Google campaigns").

| Edit | Request | Permission | Read back |
|---|---|---|---|
| Change budget | `POST campaignBudgets:mutate`, `update { resourceName: customers/<c>/campaignBudgets/<b>, totalAmountMicros }`, `updateMask: totalAmountMicros` | `campaigns.budget` | `campaign_budget.total_amount_micros` |
| Add keywords | `POST adGroupCriteria:mutate`, `create { adGroup, status: ENABLED, keyword { text, matchType } }` | `campaigns.push` | keyword present and ENABLED |
| Pause / turn on a keyword | same service, `update { resourceName: customers/<c>/adGroupCriteria/<g>~<k>, status }`, `updateMask: status` | `campaigns.push` | keyword status |
| Remove a keyword | same service, `remove: customers/<c>/adGroupCriteria/<g>~<k>` | `campaigns.push` | keyword gone |
| Edit the ad text | `POST ads:mutate`, `update { resourceName: customers/<c>/ads/<a>, responsiveSearchAd { headlines, descriptions } }`, `updateMask: responsiveSearchAd.headlines,responsiveSearchAd.descriptions` | `campaigns.push` | same ad id with the new texts |

- **Budget id.** The paused create now reads `campaign.campaign_budget` (falling back to the atomic create's first
  answer, `campaignBudgetResult`) and keeps the budget id in `app_ad_platform_objects.budget_external_id`
  (migration `20261206180000`). A campaign made earlier has it looked up once, on its first edit, and saved. Every
  edit still reads `campaign.campaign_budget` first: if the campaign now spends from another budget, a shared budget
  or a daily one, Wassel refuses (`budget_changed_outside`, `budget_not_campaign_total`) and sends nothing.
- **Limits, same as create.** Budget: positive SAR, at most two decimals. Keywords: up to 80 characters, match type
  EXACT, PHRASE or BROAD, 1–20 per campaign, never the same text and match type twice, and the last keyword can't be
  removed (pause it instead). Ad: 3–15 distinct headlines of up to 30 characters, 2–4 distinct descriptions of up to 90.
- **Money.** A budget can't change while a Wassel wallet hold for that campaign is open (`budget_hold_open`); turn-on
  is off everywhere today, so no campaign has one.
- **Change log.** Each edit writes a row in `app_ad_platform_changes` before anything is sent (one open change per
  campaign), then finishes it as confirmed, rejected or uncertain with what Google showed before. A row Google never
  answered stops blocking after five minutes and stays as uncertain. The edit screen lists the last ten.
- **Ad review.** AdService updates the ad in place (same ad id); Google reviews the new text again before the ad can
  show, and the screen says so. A refusal shows Google's own error code and message (`google_reason`).
- **Egress.** `permitsAdPlatform` now also allows `adGroupCriteria:mutate` and `ads:mutate` for the registered
  customer (`campaignBudgets:mutate` was already reviewed).
- **Refused fields (6 December 2026).** When Wassel refuses a create or edit value before sending anything to Google,
  the answer names the field (`{"code":"invalid_request","field":"campaign_id"}`; fields: `campaign_id`,
  `lifetime_budget`, `start_date_time`, `end_date_time`, `keywords`, `headlines`, `descriptions`, `final_url`). The
  screen says which field in English or Arabic and marks it in the form. A badly shaped request (unknown keys) has no
  field.
- **Campaign ids.** Create accepts any Wassel campaign id in the database's uuid shape (8-4-4-4-12 hex, any version
  digit), as the Meta routes do. Before this, ids outside RFC versions 1–5 (the TEST fixture
  `17dd3101-ec27-885a-…`) were refused with a vague message.

## 14. Create refusals and total-budget dates (7 December 2026)

- **Google's reason is kept.** When Google refuses the paused create (an explicit 4xx answer, not an unclear one), the
  refused row in `app_ad_platform_objects` keeps Google's own words in `refusal_reason` (migration
  `20261207110000_google_ads_create_refusal_reason.sql`, at most 300 characters), in the same one-line form as the
  edits' `google_reason`: `CODE: message`, joined with ` · `. Two extras are kept with the words when Google sends them:
  the smallest total budget for the dates (`BudgetPerDayMinimumErrorDetails.minimumBudgetTotalAmountMicros`, as
  `(minimum total: 450.00 SAR)`) and the ad-policy topics (`PolicyFindingDetails`, as `(policy: TOPIC)`), or else the
  field Google points at (`location.fieldPathElements`, as `(field: end_date_time)`). In the atomic create one refusal
  makes every later operation fail with `RESOURCE_NOT_FOUND`; those knock-on errors and repeats are left out (kept only
  when they are all Google said), so the cause fits in the line. Rows kept earlier on 7 Dec still hold them; the screen
  skips them the same way, and a last part cut off by the 240-character cap. The create answer carries it as
  `google_reason`; the list carries it per refused row.
- **On screen.** The create form and "Your Google campaigns" say it in plain words in English and Arabic where Wassel
  knows the code (`BUDGET_BELOW_PER_DAY_MINIMUM`, `DURATION_TOO_LONG_FOR_TOTAL_BUDGET`, `CANNOT_SET_DATE_TO_PAST`,
  `START_DATE_AFTER_END_DATE`, the two whole-day codes, the too-far and too-early date codes,
  `DUPLICATE_CAMPAIGN_NAME`, `CAMPAIGN_BUDGET_PERIOD_NOT_AVAILABLE`, `MONEY_AMOUNT_LESS_THAN_CURRENCY_MINIMUM_CPC`,
  `POLICY_FINDING`, and `UNKNOWN`: Google's code for an error newer than v26, said as a date refusal when it points
  at a date field), and show Google's own words otherwise. A refused row with Google's words is marked "Refused by
  Google"; one without (refused before 7 Dec, like Campaign E and the fixture, or stopped by Wassel's own egress check
  before sending) is marked "Not created" and says no reason was kept. Neither has actions.
- **Read after create.** If Google accepted the create but the read that finds the new campaign fails, the row is
  now 'uncertain' (the campaign may exist at Google), not 'refused'.
- **One create per Wassel campaign.** The create's request key is per Wassel campaign, so a refused Wassel campaign
  can't be sent to Google again; the message says to create a new Wassel campaign to try again.
- **Total-budget dates in the form: 4 to 90 whole days.** Google's help says a campaign total budget runs "between 3
  and 90 days" (https://support.google.com/google-ads/answer/10486938), but Google counts full 24-hour days. Live on
  TEST on 7 Dec 2026, with the same text and a 500 SAR total budget, 2 and 3 whole days (00:00:00 to 23:59:59, one
  second short of 72 hours) were refused with `UNKNOWN: The error code is not in this version.` (v26 has no name for
  the error) and 4 whole days were created paused. The 90-day maximum was not tried live. v26 also has
  `CampaignError.DURATION_TOO_LONG_FOR_TOTAL_BUDGET` and `DateRangeError.CANNOT_SET_DATE_TO_PAST`. Before sending,
  the form counts the whole days the server will send (same narrowing as `schedule()` above,
  `src/lib/googleAds/schedule.ts`) and refuses fewer than 4 or more than 90 under the End field, and a first day
  before today in Riyadh under the Start field. It shows the whole days under the dates.
- **The create route checks the whole days too (7 December 2026).** `createInput` in `api/_lib/googleAds/http.ts` counts
  the whole days with the same `googleWholeDays` and refuses fewer than 4 or more than 90 before anything is read or
  sent: 400 `invalid_request` with `field: end_date_time`, `rule: total_budget_days`, `whole_days`, `min_days` and
  `max_days`. So a request that skips the form no longer reaches Google and no longer uses up its Wassel campaign's one
  create. The screen shows the form's own sentence under End (`googleTotalBudgetDaysText`, shared by both) and, above
  the form, the same sentence with "Nothing was sent to Google." The route does not check a past start; Google refuses
  that with `CANNOT_SET_DATE_TO_PAST`, which the screen explains.
