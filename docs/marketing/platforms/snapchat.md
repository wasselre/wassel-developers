# Snapchat (Snap OAuth, Public Profile API, Marketing API) — implementation spec

Status: reference spec for the code writer. Every item was read from Snap's official documentation on
**developers.snap.com** on **2026-11-11**, with access and TEST prerequisites rechecked on **2026-11-22**. See the [current submission and evidence plan](../../app-review/snapchat.md). Each section lists its source URLs. **"NOT IN DOCS"** means
the pages read did not say it. **"PAGE NOT READABLE"** means the page did not load. Do not guess either
kind. Where two official statements disagree, both are recorded as a **CONFLICT**.

How the pages were read:
- Pages were read with WebFetch.
- WebFetch summarises and would not return long code blocks verbatim. So every JSON or curl example
  below was copied from the same public page rendered in the desktop app's browser pane. No sign-in,
  no API call and no account was used.
- `developers.snap.com/api/marketing-api/...` URLs serve the same pages as `developers.snap.com/marketing-api/...`.

---

## 0. Hosts and versions

| API | Base | Version |
|---|---|---|
| OAuth | `https://accounts.snapchat.com/login/oauth2/...` | — |
| Marketing (Ads) API | `https://adsapi.snapchat.com/v1/` | **v1** |
| Public Profile API | `https://businessapi.snapchat.com/v1/...` (public read endpoints: `/public/v1/...`) | **v1** |

Auth header on every call: `Authorization: Bearer <access_token>`.

---

## 1. Snap OAuth

Sources (read 2026-11-11):
- https://developers.snap.com/api/marketing-api/Ads-API/authentication
- https://developers.snap.com/api/marketing-api/Ads-API/quick-start
- https://developers.snap.com/api/marketing-api/Public-Profile-API/GetStarted

### 1.1 Create the OAuth app
- Snap Business Manager → **Business Details**. Only an **Organization Admin** sees the app dashboard.
- Accept the Snap Developer Terms and the Snap Business Tools Terms, then create the app with a name and a `redirect_uri`.
- `client_secret` is **shown once**. Keep it on the server.
- The Public Profile page warns that an app made in the **Developer Portal** will not work with the Public Profile API. Its client ID must come from the Business Dashboard / Business Details app.

### 1.2 Authorize
`GET https://accounts.snapchat.com/login/oauth2/authorize`
- `client_id` (required)
- `redirect_uri` (required; URL-encoded; must match the registered one)
- `response_type=code` (required)
- `scope` (required; **space-separated**)
- `state` (optional; returned unchanged)

Documented example: `https://accounts.snapchat.com/login/oauth2/authorize?response_type=code&client_id={client_id}&redirect_uri={redirect_uri}&scope=snapchat-marketing-api&state=...`

The callback carries `code` (one-time) and `state`, only on approval.

Scopes:

| Scope | Access |
|---|---|
| `snapchat-marketing-api` | Read and write Marketing API |
| `snapchat-offline-conversions-api` | Conversions API |
| `snapchat-profile-api` | Public Profile API |

Multiple scopes: `scope=snapchat-marketing-api snapchat-offline-conversions-api`.

### 1.3 Token exchange and refresh
`POST https://accounts.snapchat.com/login/oauth2/access_token` (form parameters)
- Code: `grant_type=authorization_code`, `client_id`, `client_secret`, `code`, `redirect_uri` (required on every `/access_token` call since 2019-10-01, and must equal the authorize value).
- Refresh: `grant_type=refresh_token`, `client_id`, `client_secret`, `refresh_token`.

Code-exchange response (documented):
```json
{
  "expires_in": 3600,
  "token_type": "Bearer",
  "refresh_token": "32eb12f037712a6b60404d6d9c170ee9ae4d5b9936c73dd03c23fffff1213cb3",
  "access_token": "0.MGQCxyz123"
}
```
Refresh response (documented):
```json
{
  "access_token": "0.MGQCxyz123",
  "token_type": "Bearer",
  "expires_in": 3600,
  "refresh_token": "32eb12f037712a6b60404d6d9c170ee9ae4d5b9936c73dd03c23fffff1213cb3",
  "scope": "snapchat-marketing-api"
}
```
- Access token: **3600 s**. Refresh-token lifetime and rotation: **NOT IN DOCS**. Store whatever `refresh_token` each response returns.
- An expired token returns HTTP 401 with `WWW-Authenticate: Bearer error="invalid_token"` and `error_description="The access token expired"`.
- **CONFLICT:** the Public Profile Getting Started page uses `/login/oauth2/token` in its authorized-endpoint example. The Authentication page uses `/login/oauth2/access_token`. Use `/access_token`, the endpoint the authentication reference documents.

---

## 2. Public Profile API (organic posting)

Sources (read 2026-11-11):
- https://developers.snap.com/api/marketing-api/Public-Profile-API/GetStarted
- https://developers.snap.com/api/marketing-api/Public-Profile-API/Introduction
- https://developers.snap.com/api/marketing-api/Public-Profile-API/Profiles
- https://developers.snap.com/api/marketing-api/Public-Profile-API/ProfileAssetManagement
- https://developers.snap.com/api/marketing-api/Public-Profile-API/PartnershipRoles
- https://developers.snap.com/api/marketing-api/Public-Profile-API/FAQ

### 2.1 Access and allowlist
- **The Public Profile API is allowlist-only.** Create the OAuth app (1.1), then **email your Snap contact the OAuth client ID** and the intended use. Never send the secret.
- A 403 `AUTHORIZATION_PERMISSION_DENIED` usually means one of: the client ID is not allowlisted, an authorized endpoint was called without the right token, or the creator has not enabled data sharing.
- The access docs direct applicants to their Snap contact. If no contact is assigned, ask [Snap Partner & Ad Support](https://businesshelp.snapchat.com/s/global-partner-form?language=en_US) or Ads Manager Help to route the request.
- Which profile role may post Stories or Spotlight: NOT IN DOCS. The Partnership Roles page covers only creator-partner roles, and role management needs **Profile Admin**.
- Rate limits for the Public Profile API: NOT IN DOCS.
- Snap documents public reads, authorized profile reads and partner Content Management writes. A successful profile read does not verify Story or Spotlight write entitlement. Confirm the client entitlement and role with Snap, then test the specific write on an authorized profile.

### 2.2 Find the business's profile_id
- `GET https://businessapi.snapchat.com/v1/organizations/{organization_id}/public_profiles` (the user must be an org member; `limit` defaults to 10), or
- `GET https://businessapi.snapchat.com/v1/public_profiles/my_profile` (token with `snapchat-profile-api`).

The profile's `id` is the `profile_id`.

### 2.3 Media upload (Public Profile; differs from Ads media)
1. **Encrypt the file with AES-256-CBC** using a random 32-byte key and a 16-byte IV. Documented commands:
   ```
   $ key=`openssl rand -hex 32`
   $ iv=`openssl rand -hex 16`
   $ openssl enc -aes-256-cbc -nosalt -e -in video.mp4 -out video.enc.mp4 -K $key -iv $iv
   ```
   Files over 32 MB are split into ≤ 32 MB parts (`split -b 32m ...`).
2. **Create media:** `POST https://businessapi.snapchat.com/v1/public_profiles/{profile_id}/media`.
   - Body: `type` (`VIDEO` | `IMAGE`), `name`, `key` (base64), `iv` (base64).
   - **A media object expires 24 h after creation.**
   ```bash
   curl --request POST 'https://businessapi.snapchat.com/v1/public_profiles/62d2298b-925b-4953-9cb0-b3a492d51d0c/media'\
       --header 'Authorization: Bearer <ACCESS_TOKEN>'\
       --data-raw "{ \"type\":\"VIDEO\", \"name\":\"my-video\", \"key\":\"${key64}\", \"iv\": \"${iv64}\" }"
   ```
   ```json
   {
     "request_id": "ecfe244d-0b1b-4787-9919-4ee7dd275a0a",
     "request_status": "SUCCESS",
     "media_id": "abed133c-0b1b-3676-8808-3dd6cc164909",
     "add_path": "/us/v1/public_profiles/62d2298b-925b-4953-9cb0-b3a492d51d0c/media/abed133c-0b1b-3676-8808-3dd6cc164909/multipart-upload",
     "finalize_path": "/us/v1/public_profiles/62d2298b-925b-4953-9cb0-b3a492d51d0c/media/abed133c-0b1b-3676-8808-3dd6cc164909/multipart-upload"
   }
   ```
   Error fields on these calls: `debug_message`, `display_message`, `error_code`.
3. **ADD:** `POST https://businessapi.snapchat.com/{add_path}`, multipart form `action=ADD`, `file`, `part_number` (1–35).
   - Parts may upload in parallel. Files up to 1 GB.
   ```bash
   curl --request POST 'https://businessapi.snapchat.com/us/v1/public_profiles/62d2298b-925b-4953-9cb0-b3a492d51d0c/media/123c1688-3725-452e-ade2-d89645cd2486/multipart-upload' \
   --header 'Authorization: Bearer <ACCESS_TOKEN>' \
   --header 'Content-Type: multipart/form-data' \
   --form 'action="ADD"' \
   --form 'file=@"video.enc.mp4aa"' \
   --form 'part_number="1"'
   ```
   Response: `{"request_id": "47ed85dd-0ca7-449e-94a0-d48486fcc56e", "request_status": "SUCCESS"}`
4. **FINALIZE:** `POST https://businessapi.snapchat.com/{finalize_path}`, form `action=FINALIZE`.
   Response: `{"request_id": "ef9f6253-0c07-4c1d-8779-de4281bde83a", "request_status": "SUCCESS"}`

### 2.4 Post a Story
`POST https://businessapi.snapchat.com/v1/public_profiles/{profile_id}/stories`
- Media constraints: **.mp4**, **5–300 s** (a long video posts as several Snaps), any resolution. **9:16 is required when a link or caption is attached.** Use the media within 24 h.
- Body:
  - `media_id` (required)
  - `customized_ttl` (`{"ttl": "ONE_DAY"|"TWO_DAYS"|"THREE_DAYS"|"ONE_WEEK"}`; default 24 h)
  - `link` (full http/https URL)
  - `link_sticker_placement` (`{"center_x":0–1,"center_y":0–1}`)
  - `link_sticker_text` (≤ 40 characters)
  - `captions` (one item: `{"text": 1–250 characters, "center_y": 0–1}`)
- **Caption and link-sticker text accept only Latin, Greek or Cyrillic letters, digits and punctuation (no emoji). Arabic text is not accepted there.** Spotlight `description` has no such script rule stated.
```bash
curl -X POST  \
  -d '{"media_id": "123c1688-3725-452e-ade2-d89645cd2486", "link": "https://www.example.com/happyhoneybears"}' \
  -H "Content-Type: application/json"  \
  -H "Authorization: Bearer <ACCESS_TOKEN>" \
 https://businessapi.snapchat.com/v1/public_profiles/76da494b-76bc-4bbb-bb27-c5a66fb0d1ab/stories
```
```json
{
  "request_id": "5007083c-cef7-4638-bea7-1b8a6d5b7281",
  "request_status": "SUCCESS"
}
```
- Error codes: `MEDIA_EXPIRED`, `MEDIA_POSTING_ALREADY_IN_PROGRESS` (don't retry), `VALIDATION_ERROR_INVALID_LINK`, `VALIDATION_ERROR_LINK_NOT_ACCEPTED`, `VALIDATION_ERROR_LINK_STICKER_REQUIRES_LINK`, `VALIDATION_ERROR_INVALID_LINK_STICKER_PLACEMENT`, `VALIDATION_ERROR_LINK_STICKER_REQUIRES_OVERLAY`, `VALIDATION_ERROR_INVALID_CAPTION`.
- The Story response returns **no story or snap id**.
- Scheduling: the page mentions "Scheduled posts get the sticker when they go live", but no scheduling parameter is documented (NOT IN DOCS).

### 2.5 Post a Spotlight
`POST https://businessapi.snapchat.com/v1/public_profiles/{profile_id}/spotlights`
- Constraints: .mp4, 5–300 s, 9:16 with a link or caption.
- Body: `media_id` (required), `locale` (**required**, e.g. `en_US`), `description` (≤ 160 characters, hashtags allowed), `link`, `link_sticker_placement`, `link_sticker_text`, `captions`.
- `skip_save_to_profile` is no longer supported. Snapchat decides whether the Spotlight shows on the profile.
```bash
curl -X POST  \
  -d '{"media_id":"123c1688-3725-452e-ade2-d89645cd2486", "description":"hello #world", "locale":"en_US", "link":"https://www.example.com/happyhoneybears"}' \
  -H "Content-Type: application/json"  \
  -H "Authorization: Bearer <ACCESS_TOKEN>" \
 https://businessapi.snapchat.com/v1/public_profiles/76da494b-76bc-4bbb-bb27-c5a66fb0d1ab/spotlights
```
```json
{
  "request_id": "5007083c-cef7-4638-bea7-1b8a6d5b7281",
  "spotlight_id": "W7_EDlXWTBiXAEEniNoMPwAAYZmJ2cHZmeGd6AYKzgDcrAYKzgDaiAAAAAA",
  "request_status": "SUCCESS"
}
```
- Extra error code: `VALIDATION_ERROR_INVALID_SPOTLIGHT_LINK`.
- Whether `ar_SA` is an accepted locale: NOT IN DOCS.
- The same page also documents Saved Stories (create and delete), Delete a Spotlight, Lenses and Sharing Policies. Those were not extracted field by field here.

---

## 3. Marketing API

### 3.1 Conventions
Sources (read 2026-11-11):
- https://developers.snap.com/api/marketing-api/Ads-API/api-patterns
- https://developers.snap.com/api/marketing-api/Ads-API/monetary-values

- Create: `POST /v1/{parents}/{id}/{entities}`. Update: `PUT` on the same path with the **entire object**; omitted defaults reset. Patch one: `PATCH .../{entities}/{id}` with `Content-Type: application/json-patch+json` and RFC 6902 ops `replace`, `add`, `remove`, `test`, on Creative, Ad, Ad Squad and Campaign. Delete: `DELETE /v1/{entities}/{id}`. **Deletes are permanent.**
- Bodies wrap a plural array (`{"campaigns":[{...}]}`). Responses carry `request_status`, `request_id`, and per item `sub_request_status` plus a singular object. **Partial success is possible.**
- Item errors: `sub_request_error_reason`, formatted `"Error code: <code>, message: <message> : [<context>]"`.
- Status case varies between examples (`"SUCCESS"` and `"success"`). Compare without regard to case.
- Pagination: `limit` 50–1000, `paging.next_link` (with a cursor). Paginated calls are sorted by creation.
- Batch limits per request: Campaign, Ad Squad and Ad 30; Creative and Media 10; Organization and Ad Account 15.
- Timestamps: ISO 8601, e.g. `2018-04-04T00:59:02.774Z`.
- **Money: micro-currency. 1.00 of the account currency = 1,000,000.** (Examples: $0.50 → 500,000; $123.45 → 123,450,000.) Rounding rules: NOT IN DOCS.

### 3.2 Rate limits and errors
Sources (read 2026-11-11):
- https://developers.snap.com/api/marketing-api/Ads-API/rate-limits
- https://developers.snap.com/api/marketing-api/Ads-API/errors
- https://developers.snap.com/api/marketing-api/Ads-API/measurement

- **20 requests/s average per app; 10 requests/s average per access token.** Over that: HTTP 429.
- Per-endpoint limits and rate-limit headers: NOT IN DOCS.
- HTTP codes:

| Code | Meaning |
|---|---|
| 400 | Bad Request |
| 401 | Unauthorized |
| 403 | Forbidden |
| 404 | Not Found |
| 405 | Method Not Allowed |
| 406 | Not JSON |
| 410 | Gone |
| 418 | Teapot |
| 429 | Too Many Requests |
| 500 | Server error (retry) |
| 503 | Maintenance (retry) |

- The errors page has no JSON error body. Documented error shapes:
  - Request level: the `request_status: "ERROR"` envelope (3.1).
  - PATCH codes: E1165 (malformed patch), E1166 (patch could not be applied), E2023 (immutable field changed). Example:
    ```json
    {
      "request_status": "ERROR",
      "request_id": "UNIQUE_ID",
      "campaigns": [
        {
          "sub_request_status": "ERROR",
          "sub_request_error_reason": "Error code: E1165, message: The patch request does not follow the correct format for JSON Patches : [Patch must not modify the entity ID]"
        }
      ]
    }
    ```
  - Stats responses that are too large (HTTP 400; do not retry, shrink the request):
    ```json
    {
      "request_status": "ERROR",
      "error_code": "E9001",
      "display_message": "Stats response is too large to process. Reduce the request size by using fewer fields or a shorter date range."
    }
    ```

### 3.3 User and organizations
Sources (read 2026-11-11):
- https://developers.snap.com/api/marketing-api/Ads-API/user
- https://developers.snap.com/api/marketing-api/Ads-API/organizations

- `GET /v1/me` returns `me` with `id`, `updated_at`, `created_at`, `email`, `organization_id`, `display_name`, `snapchat_username`, `member_status` and `bitmoji`.
- First call after OAuth: `GET /v1/me/organizations?with_ad_accounts=true`.
  - Each organization has `id`, `updated_at`, `created_at`, `name`, `address_line_1`, `locality`, `administrative_district_level_1`, `country`, `postal_code`, `type`.
  - With `with_ad_accounts=true` it adds `contact_name`, `contact_email`, `contact_phone`, `tax_type`, `accepted_term_version`, `is_agency`, `configuration_settings`, `state`, `roles`, `ad_accounts`, `my_display_name`, `my_invited_email`, `my_member_id`.
- **Organizations cannot be created by API:** "The only way to set up an Organization is to sign up for a Business account with Snap Business Manager."

### 3.4 Ad accounts: can they be created by API?
Source: https://developers.snap.com/api/marketing-api/Ads-API/ad-accounts, read 2026-11-11

**Yes:** `POST https://adsapi.snapchat.com/v1/organizations/{organization_id}/adaccounts`.

Who may call it (role, allowlist, partner status): **NOT IN DOCS**.

Required fields: `advertiser`, `currency`, `funding_source_ids`, `billing_type` (`IO` | `REVOLVING`), `name`, `organization_id`, `timezone`, `type` (`DIRECT` | `PARTNER`).
- `lifetime_spend_cap_micro` is required when `billing_type` is IO. Once set it can be raised or lowered but not removed.
- **`funding_source_ids` must already exist.** Funding sources are assigned in Business Manager; how to list their ids by API is NOT IN DOCS on this page.
- **`currency` allowed values: AUD, DKK, CAD, EUR, GBP, NOK, SEK, USD. SAR is not listed.**
  - The Ad Squads bid table lists SAR (and AED, QAR, KWD). The ability to provision and fund a Saudi account billed in SAR remains unverified for Wassel. Ask Snap for the supported arrangement in S3. Live Wassel activation requires SAR.
- **Housing ads:** set `regulations: {"restricted_delivery_signals": true}` on the account. It is immutable once true, and it must also be set on the campaign. Wassel sells real estate, so this is likely needed.
- **`test: true`** creates a test ad account that "can never serve live ads". It exists so write requests can be exercised.
- Agencies buying for clients set `agency_representing_client: true`. France has extra fields.

Documented request (first example):
```json
{"adaccounts": [{
  "name": "Example Ad Account",
  "type": "PARTNER",
  "status": "ACTIVE",
  "organization_id": "7fdeefec-f502-4ca8-9a84-6411e0a51058",
  "funding_source_ids": ["6ca1687a-f2b4-437d-8554-a85403a714c5"],
  "currency": "USD",
  "billing_type": "IO",
  "billing_center_id": "9b8db2a8-2b48-42f0-858a-88901a782b27",
  "lifetime_spend_cap_micro": "200000000000",
  "timezone": "America/Los_Angeles",
  "advertiser": "Example Advertiser Inc"
}]}
```
- The page's URL uses org `8fdeefec-…` while the body uses `7fdeefec-…`. Keep them consistent.
- The `adaccount` object in the response carries `id`, `created_at`, `updated_at`, `name`, `type`, `status` (ACTIVE or PENDING), `organization_id`, `funding_source_ids`, `currency`, `timezone`, `advertiser`, `advertiser_organization_id`, `billing_center_id`, `billing_type`, `lifetime_spend_cap_micro`, `agency_representing_client`, `client_paying_invoices`.

Get endpoints:
- `GET /v1/organizations/{organization_id}/adaccounts`
- `GET /v1/adaccounts/{ad_account_id}`

### 3.5 Campaigns
Source: https://developers.snap.com/api/marketing-api/Ads-API/campaigns, read 2026-11-11
`POST https://adsapi.snapchat.com/v1/adaccounts/{ad_account_id}/campaigns`

| Attribute | Req | Values |
|---|---|---|
| `name` | R | ≤ 375 characters |
| `ad_account_id` | R | |
| `status` | R | `ACTIVE`, **`PAUSED`** |
| `start_time` | R | ISO 8601 |
| `end_time` | O | After `start_time` |
| `lifetime_spend_cap_micro` | O | ≥ 20,000,000 (= 20.00) |
| `daily_budget_micro` | O | ≥ 20,000,000 |
| `objective_v2_properties.objective_v2_type` | O* | `AWARENESS_AND_ENGAGEMENT`, `SALES`, `TRAFFIC`, `APP_PROMOTION`, `LEADS` |
| `objective` (legacy) | O | `BRAND_AWARENESS` (default) … |
| `buy_model` | O | `AUCTION` (default), `RESERVED` |
| `regulations` | O | `{"restricted_delivery_signals": true}` for housing, credit or employment. It needs the same flag on the ad account first |

**CONFLICT:** `objective_v2_properties` is "O" in the main table and "R" in the editable table, and `pacing_level` also differs between tables. Send `objective_v2_properties`.

Documented request:
```json
{
  "campaigns": [
    {
      "name": "Badger Tunneling Campaign",
      "ad_account_id": "22225ba6-7559-4000-9663-bace8adff5f2",
      "status": "ACTIVE",
      "start_time": "2025-11-22T21:42:02.392Z",
      "buy_model": "AUCTION",
      "creation_state": "PUBLISHED",
      "objective_v2_properties": {
        "objective_v2_type": "AWARENESS_AND_ENGAGEMENT"
      }
    }
  ]
}
```
Wassel's paused draft = `"status": "PAUSED"` plus `"lifetime_spend_cap_micro": <amount × 1,000,000>`.

Documented response:
```json
{
  "request_status": "SUCCESS",
  "request_id": "80366bda-cf18-4969-bf91-843930b9790c",
  "campaigns": [
    {
      "sub_request_status": "SUCCESS",
      "campaign": {
        "id": "7c074b60-3ae7-4975-bc1d-5785cc0be2c8",
        "updated_at": "2025-10-17T20:14:57.012Z",
        "created_at": "2025-10-17T20:14:57.012Z",
        "name": "Badger Tunneling Campaign",
        "ad_account_id": "22225ba6-7559-4000-9663-bace8adff5f2",
        "status": "ACTIVE",
        "objective": "BRAND_AWARENESS",
        "start_time": "2025-11-22T21:42:02.392Z",
        "buy_model": "AUCTION",
        "delivery_status": [
          "INVALID_START_TIME_AFTER_END_TIME",
          "INVALID_START_TIME"
        ],
        "creation_state": "PUBLISHED",
        "objective_v2_properties": {
          "objective_v2_type": "AWARENESS_AND_ENGAGEMENT"
        },
        "pacing_properties_version": 0
      }
    }
  ]
}
```
- Update: `PUT /v1/adaccounts/{ad_account_id}/campaigns` with the **whole object** including `id`.
  - Editable: `name`, `status`, `start_time`, `end_time`, `daily_budget_micro`, `lifetime_spend_cap_micro`, `pacing_level`, `measurement_spec`, `objective_v2_properties`, `shared_properties.target_cost_in_micro`.
- PATCH is supported for campaigns, but the documented campaign PATCH examples change only `/name` and `/measurement_spec`. A `/status` PATCH is documented for **ads** (3.8); for campaigns it is NOT IN DOCS.
- Get: `GET /v1/adaccounts/{id}/campaigns` (`limit`, `sort`, `read_deleted_entities`) and `GET /v1/campaigns/{id}`. Delete: `DELETE /v1/campaigns/{id}`.
- Spend constraints:
  - Ad squad `daily_min_spend_micro` must be ≤ 90 % of the campaign's daily budget, and their sum ≤ the campaign's daily budget. The lifetime rules mirror this with `lifetime_spend_cap_micro`.
  - Campaign daily budget must be ≥ 0.25 × the sum of its ad-squad budgets.

### 3.6 Ad squads
Source: https://developers.snap.com/api/marketing-api/Ads-API/ad-squads, read 2026-11-11
`POST https://adsapi.snapchat.com/v1/campaigns/{campaign_id}/adsquads`

Required:
- `campaign_id`
- `name` (≤ 375)
- `type` (`SNAP_ADS` | `LENS` | `FILTER`)
- `placement_v2` (`config`: `AUTOMATIC` | `CUSTOM`)
- `optimization_goal`
- `bid_strategy` (`AUTO_BID`, `LOWEST_COST_WITH_MAX_BID`, `TARGET_COST`)
- `bid_micro`
- `billing_event` (`IMPRESSION`)
- `targeting.geos[].country_code`
- `delivery_constraint` (`DAILY_BUDGET` | `LIFETIME_BUDGET` | `REACH_AND_FREQUENCY`)
- one of `daily_budget_micro` (**minimum 5,000,000 in every currency**) or `lifetime_budget_micro`

Other details:
- `status` is `ACTIVE` | `PAUSED`.
- Bid range per currency: **SAR 10,000 – 500,000,000 micro**, the same as USD.
- Saudi Arabia (`SA`) appears in the country table (for the CHAT_FEED placement list). The examples use lowercase codes (`"us"`).

Documented request (the docs' curl uses `-D`; the correct flag is `-d`):
```json
{
  "adsquads": [
    {
      "name": "Badger Tunneling Campaign with Brand Safety LIMITED",
      "status": "ACTIVE",
      "campaign_id": "127c9fa9-8059-4a45-b81a-59125053b740",
      "type": "SNAP_ADS",
      "targeting": {
        "regulated_content": false,
        "demographics": [
          {
            "min_age": "18"
          }
        ],
        "geos": [
          {
            "country_code": "us"
          }
        ]
      },
      "targeting_reach_status": "VALID",
      "placement_v2": {
        "config": "AUTOMATIC"
      },
      "billing_event": "IMPRESSION",
      "bid_micro": 20000,
      "auto_bid": false,
      "target_bid": false,
      "bid_strategy": "LOWEST_COST_WITH_MAX_BID",
      "lifetime_budget_micro": 100000000000,
      "start_time": "2023-11-28T14:35:55.000Z",
      "end_time": "2024-02-22T14:35:55.000Z",
      "optimization_goal": "IMPRESSIONS",
      "pixel_id": "7eda10b7-a5fe-4ac6-80f4-417e68d748fb",
      "pacing_type": "STANDARD",
      "brand_safety_config": {
        "inventory_option": "LIMITED_INVENTORY"
      }
    }
  ]
}
```
The response `adsquad` echoes these fields and adds:
- `id`, `updated_at`, `created_at`
- `targeting.enable_targeting_expansion: true` and `targeting.auto_expansion_options` (interest and custom-audience expansion `enabled: true`). **Targeting expansion defaults to on.**
- `delivery_constraint: "LIFETIME_BUDGET"`, `creation_state: "PUBLISHED"`, `delivery_status: ["INVALID_END_TIME","INVALID_EFFECTIVE_INVALID"]`, `skadnetwork_properties: {"status":"NEVER_ENROLLED"}`

### 3.7 Media (Ads) and creatives
Sources (read 2026-11-11):
- https://developers.snap.com/api/marketing-api/Ads-API/media
- https://developers.snap.com/api/marketing-api/Ads-API/creatives

**Ads media** (not encrypted; differs from 2.3):
1. `POST /v1/adaccounts/{ad_account_id}/media`, body `{"media": [{"name":"Media A - Video", "type":"VIDEO","ad_account_id":"8adc3db7-8148-4fbf-999c-8d2266369d74"}]}`. The response `media` object has `id`, `updated_at`, `created_at`, `name`, `ad_account_id`, `type`, `media_status: "PENDING_UPLOAD"`.
2. `POST /v1/media/{media_id}/upload` with **`multipart/form-data`** (`-F 'file=@"/files/MOV_1808.mov";filename="MOV_1808.mov"'`).
   - The response is `{"result": {"id","updated_at","created_at","name","ad_account_id","type","media_status":"READY","file_name"}, "request_status", "request_id"}`.
   - Top Snap video: 1080×1920, mp4 or mov, 3–1800 s, ≤ 32 MB.
3. Over 32 MB, use the chunked flow: `POST /v1/media/{id}/multipart-upload-v2?action=INIT` (form `file_name`, `file_size`, `number_of_parts`).
   - INIT returns `upload_id`, `add_path` and `finalize_path`.
   - `ADD` posts to `https://adsapi.snapchat.com` + `add_path` (form `upload_id`, `file`, `part_number`).
   - `FINALIZE` posts to `https://adsapi.snapchat.com` + `finalize_path` (form `upload_id`).
   - Parts ≤ 32 MB, at most 32 parts, so 1 GB maximum.

**Creative** (web-page swipe = `type: "WEB_VIEW"`, which the Ad uses as `REMOTE_WEBPAGE`):
`POST /v1/adaccounts/{ad_account_id}/creatives`

Documented request:
```bash
curl -X POST \
  -d '{"creatives": [{"ad_account_id": "8adc3db7-8148-4fbf-999c-8d2266369d74", "top_snap_media_id": "a7bee653-1865-41cf-8cee-8ab85a205837", "name": "Creative WV", "type": "WEB_VIEW", "shareable": true, "call_to_action": "VIEW", "web_view_properties": {"url": "http://snapchat.com/ads"}}]}' \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer meowmeowmeow" \
  https://adsapi.snapchat.com/v1/adaccounts/8adc3db7-8148-4fbf-999c-8d2266369d74/creatives
```
Documented response:
```json
{
  "request_status": "success",
  "request_id": "57b0168400ff06efecfdcdc8da0001737e616473617069736300016275696c642d35396264653638322d312d31312d370001010c",
  "creatives": [
    {
      "sub_request_status": "success",
      "creative": {
        "id": "67e4296c-486b-4bf3-877b-f34e8eeb173c",
        "updated_at": "2016-08-14T06:58:12.768Z",
        "created_at": "2016-08-14T06:58:12.768Z",
        "name": "Creative WV",
        "ad_account_id": "8adc3db7-8148-4fbf-999c-8d2266369d74",
        "type": "WEB_VIEW",
        "packaging_status": "PENDING",
        "review_status": "PENDING_REVIEW",
        "shareable": true,
        "call_to_action": "VIEW",
        "top_snap_media_id": "a7bee653-1865-41cf-8cee-8ab85a205837",
        "top_snap_crop_position": "MIDDLE",
        "web_view_properties": {
          "url": "http://snapchat.com/ads"
        }
      }
    }
  ]
}
```
**CONFLICT:** the attribute table marks `headline` (R, ≤ 34 characters) and `profile_properties.profile_id` (R, the Public Profile to attach) as required. The documented example sends neither.
- Send both.
- `brand_name` (≤ 32) becomes optional when a profile is attached.
- `web_view_properties.url` must use SSL and be ≤ 2048 characters. The example's `http://` URL conflicts with this.
- List the profiles available to an ad account with the Public Profile **Sharing Policies** endpoint.

### 3.8 Ads
Source: https://developers.snap.com/api/marketing-api/Ads-API/ads, read 2026-11-11
`POST https://adsapi.snapchat.com/v1/adsquads/{ad_squad_id}/ads`
- Required: `ad_squad_id`, `creative_id`, `name` (≤ 375), `status` (`ACTIVE` | `PAUSED`), `type`.
- `type` must match the creative: `SNAP_AD`↔`SNAP_AD`, `REMOTE_WEBPAGE`↔`WEB_VIEW`, `APP_INSTALL`↔`APP_INSTALL`, `DEEP_LINK`↔`DEEP_LINK`, `STORY`↔`COMPOSITE`, …
- `review_status` (PENDING / APPROVED / REJECTED) is read-only.
```bash
curl -X POST \
  -d '{"ads":[{"ad_squad_id": "23995202-bfbc-45a0-9702-dd6841af52fe", "creative_id":"c1e6e929-acec-466f-b023-852b8cacc18f", "name": "Ad One", "type": "SNAP_AD", "status": "PAUSED"}]}' \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer meowmeowmeow" \
  https://adsapi.snapchat.com/v1/adsquads/23995202-bfbc-45a0-9702-dd6841af52fe/ads
```
```json
{
  "request_status": "success",
  "request_id": "57b018c500ff0d22d3cefd730d0001737e616473617069736300016275696c642d35396264653638322d312d31312d3700010107",
  "ads": [
    {
      "sub_request_status": "success",
      "ad": {
        "id": "e8d6217f-32ab-400f-9e54-39a86a7963e4",
        "updated_at": "2016-08-14T07:07:50.241Z",
        "created_at": "2016-08-14T07:07:50.241Z",
        "name": "Ad One",
        "ad_squad_id": "23995202-bfbc-45a0-9702-dd6841af52fe",
        "creative_id": "c1e6e929-acec-466f-b023-852b8cacc18f",
        "status": "PAUSED",
        "type": "SNAP_AD"
      }
    }
  ]
}
```
Pause an existing ad (documented PATCH):
```bash
curl -X PATCH \
  -H "Authorization: Bearer meowmeowmeow" \
  -H "Content-Type: application/json-patch+json" \
  -d '[{"op": "replace", "path": "/status", "value": "PAUSED"}]' \
  https://adsapi.snapchat.com/v1/adsquads/23995202-bfbc-45a0-9702-dd6841af52fe/ads/e8d6217f-32ab-400f-9e54-39a86a7963e4
```
The response has the same envelope, with `ads[0].ad.status: "PAUSED"`.

### 3.9 Stats
Source: https://developers.snap.com/api/marketing-api/Ads-API/measurement, read 2026-11-11
`GET /v1/{adaccounts|campaigns|adsquads|ads}/{id}/stats`

Parameters:
- `granularity` (R: `TOTAL`, `DAY`, `HOUR`, `LIFETIME`)
- `start_time` / `end_time` (ISO 8601; required for DAY and HOUR, and must fall on the start of an hour)
- `fields` (comma-separated; default `impressions,spend`)
- `breakdown` (`ad` / `adsquad` on campaign stats; `campaign` on ad-account stats)
- `limit` (≤ 200)
- `omit_empty`
- `test` (**`true` returns sample, fake stats**)
- attribution windows
- `async` + `async_format` (csv / excel; the download URL is valid 7 days)

Core metrics:
- `impressions`, `swipes`, `screen_time_millis`, `quartile_1..3`, `view_completion`, `video_views`
- **`spend` (micro-currency)**, `coupon_used_local`, `coupon_used_usd`
- There is **no `clicks` metric. Use `swipes`.**

Metrics are finalized **48 h after the end of the day** in the ad account's time zone. The response gives `finalized_data_end_time` and `conversion_data_processed_end_time`.

Documented request:
```bash
curl "https://adsapi.snapchat.com/v1/campaigns/92e1c28a-a331-45b4-8c26-fd3e0eea8c39/stats?granularity=TOTAL&fields=impressions,swipes,screen_time_millis,quartile_1,quartile_2,quartile_3,view_completion,spend" \
  -H "Authorization: Bearer meowmeowmeow"
```
Documented DAY-granularity response:
```json
{
  "request_status": "success",
  "request_id": "57ad240f000756e8d435a6cd",
  "timeseries_stats": [
    {
      "sub_request_status": "success",
      "timeseries_stat": {
        "id": "7057e31f-b908-4bc7-85dd-88169f53e08d",
        "type": "CAMPAIGN",
        "granularity": "DAY",
        "start_time": "2016-08-05T22:00:00.000-07:00",
        "end_time": "2016-08-07T22:00:00.000-07:00",
        "timeseries": [
          {
            "start_time": "2016-08-05T22:00:00.000-07:00",
            "end_time": "2016-08-06T22:00:00.000-07:00",
            "stats": {
              "impressions": 0,
              "swipes": 0,
              "spend": 0,
              "quartile_1": 0,
              "quartile_2": 0,
              "quartile_3": 0,
              "view_completion": 0,
              "screen_time_millis": 0
            }
          },
          {
            "start_time": "2016-08-06T22:00:00.000-07:00",
            "end_time": "2016-08-07T22:00:00.000-07:00",
            "stats": {
              "impressions": 0,
              "swipes": 0,
              "spend": 0,
              "quartile_1": 0,
              "quartile_2": 0,
              "quartile_3": 0,
              "view_completion": 0,
              "screen_time_millis": 0
            }
          }
        ]
      }
    }
  ]
}
```
- TOTAL granularity returns `total_stats[].total_stat` with `id`, `type`, `granularity` and `stats` (same keys).
- Days are bounded in the account's time zone (offset in the timestamps). Metric values are **numbers**, unlike TikTok's strings.

---

## 4. Access and test prerequisites

1. Inspect the Wassel organization in Business Manager with an Organization Admin. Check its existing OAuth apps, terms acceptance, profile grants, ad accounts and test assets.
2. Use a Business Manager OAuth client with `https://connect.wassel.re/callback/snapchat`. Verify `snapchat-marketing-api` with an authorized Marketing API read. The public Marketing API setup is self-serve.
3. Verify `snapchat-profile-api` separately. The Public Profile API requires allowlisting. Use a business Public Profile the Wassel organization can manage and confirm its Content Management and publishing roles with Snap.
4. For S-R4, use an existing owned ad account only after Snap returns explicit `test: true`. If a fixture must be created, Snap's [test-account example](https://developers.snap.com/marketing-api/Ads-API/ad-accounts#ad-account---setting-up-a-test-ad-account) omits funding source IDs, while the regular account table lists them. The test request uses the normal API host, with the housing flag required by the Wassel draft. Confirm organization and billing center eligibility and get specific authorization before setup. Verify the test flag and account currency before creating any paused objects.
5. Keep activation and wallet billing off. Do not use synthetic stats as provider evidence. For the evidence sequence, current state and approval requirements, see the [Snapchat access plan](../../app-review/snapchat.md).

---

## 5. Ads writes (B14, built 2026-11-17)

What `/api/snapchat-ads` sends, field by field. Everything is behind switches that ship off (section 5.5). Built to
the published docs; **not observed live**. Pages were read on **2026-11-17** as rendered text in the desktop app's
browser pane (no sign-in, no API call), except where a row cites an earlier section of this spec.

Sources read 2026-11-17:
- https://developers.snap.com/api/marketing-api/Ads-API/organizations (`with_ad_accounts=true` response)
- https://developers.snap.com/api/marketing-api/Ads-API/ad-accounts (`test` attribute and the test-account example)
- https://developers.snap.com/api/marketing-api/Ads-API/creatives (Creative type to Call To Actions mapping)
- https://developers.snap.com/marketing-api/Ads-API/media (Fetch all Media in an Ad Account)
- https://developers.snap.com/marketing-api/Public-Profile-API/Profiles (Get Profiles by Organization ID)

### 5.1 The client's ad accounts (S-R4 set-up)

The client's Snapchat login comes from Connect (S-R1, `snapchat-marketing-api` scope). Its access token lasts
3600 s; it is now renewed through the documented refresh (§1.3: `grant_type=refresh_token`, `client_id`,
`client_secret`, `refresh_token`, single-flight lease) before each call.

| # | Request | Fields Wassel uses | Source |
|---|---|---|---|
| S1 | `GET /v1/me/organizations?with_ad_accounts=true` | `organizations[].organization.name` and its `ad_accounts[]`: `id`, `name`, `currency`, `timezone`, `status`, `roles` | Organizations page (2026-11-17), §3.3 |
| S2 | `GET /v1/adaccounts/{ad_account_id}` (no query) | `adaccounts[0].adaccount`: `id`, `name`, `currency`, `timezone`, `status`, **`test`** | §3.4; Ad Accounts page (2026-11-17): "test — Indicates Ad Account is a test ad account, test ad accounts can never serve live ads", and the test-account example's response carries `"test": true`. The current GET-by-ID example uses the plural envelope and omits the test flag. S-R4 requires that the actual account explicitly returns `test: true`. |
| S3 | `GET /v1/adaccounts/{ad_account_id}/media?type=VIDEO` (the "Video" picker) | `media[].media`: `id`, `name`, `type`, `media_status`; only `VIDEO` with `READY` is offered. | Media page (2026-11-17): `type` is a documented filter (IMAGE, LENS_PACKAGE, VIDEO). |
| S4 | `GET https://businessapi.snapchat.com/v1/organizations/{organization_id}/public_profiles?limit=50` (the "Public Profile" picker) | `public_profiles[].public_profile`: `id`, `display_name`. `organization_id` is the one S1 listed the ad account under. One page of 50; `cursor` is not sent. | Profiles page (2026-11-17): "return all Profiles that the user has permission to access in the designated Organization ID"; default `limit` 10. Whether this authorized endpoint needs Snap's Public Profile approval first is NOT CONFIRMED; a refusal is shown as such and the ad cannot be created. |

An added account is a row in `app_ad_platform_accounts` whose token holder is the client's Snapchat login. The
registry permit (`app_social_connection_permits`, migration `20261117300100`) admits that ad account only while
the login is connected with a current token.

### 5.2 Paused campaign → ad squad → creative → ad (S-R4)

The library adapter (`api/_lib/ads/adapters/snapchat.ts`) sends these; the route fixes every value not typed by the
person. Each step is checkpointed and an unclear answer is never re-sent.

| # | Request | Fields | Values Wassel sends | Source |
|---|---|---|---|---|
| W1 | `POST /v1/adaccounts/{id}/campaigns` | `name`, `ad_account_id`, `status`, `start_time`, `end_time`, `lifetime_spend_cap_micro`, `buy_model`, `creation_state`, `objective_v2_properties.objective_v2_type`, `regulations.restricted_delivery_signals` | Wassel campaign name (≤ 375); **`PAUSED`**; Riyadh times as ISO 8601 UTC; lifetime budget × 1,000,000 (**≥ 20,000,000**); `AUCTION`; `PUBLISHED`; `AWARENESS_AND_ENGAGEMENT`; `true` | §3.1, §3.5 |
| W2 | `POST /v1/campaigns/{id}/adsquads` | `name`, `status`, `campaign_id`, `type`, `targeting.regulated_content`, `targeting.demographics[].min_age`, `targeting.geos[].country_code`, `placement_v2.config`, `billing_event`, `bid_micro`, `bid_strategy`, `delivery_constraint`, `lifetime_budget_micro`, `start_time`, `end_time`, `optimization_goal`, `pacing_type`, `brand_safety_config.inventory_option` | **`PAUSED`**; `SNAP_ADS`; `false`; `"18"`; `"sa"`; `AUTOMATIC`; `IMPRESSION`; typed bid × 1,000,000 (0.01–500, i.e. 10,000–500,000,000 micro); `LOWEST_COST_WITH_MAX_BID`; `LIFETIME_BUDGET`; the campaign's lifetime budget; the campaign's times; `IMPRESSIONS`; `STANDARD`; `LIMITED_INVENTORY` | §3.6 example |
| W3 | `POST /v1/adaccounts/{id}/creatives` | `ad_account_id`, `top_snap_media_id`, `name`, `type`, `shareable`, `call_to_action`, `headline`, `profile_properties.profile_id`, `web_view_properties.url` | a media id from S3; campaign name + « — إعلان»; `WEB_VIEW`; `true`; `VIEW`, `MORE`, `BOOK_NOW` or `REQUEST_QUOTE`; headline **≤ 34**; a Public Profile id from S4; an `https` URL | §3.7; Creatives page (2026-11-17), WEB_VIEW row of the Creative type to Call To Actions mapping |
| W4 | `POST /v1/adsquads/{id}/ads` | `ad_squad_id`, `creative_id`, `name`, `type`, `status` | `REMOTE_WEBPAGE` (matches `WEB_VIEW`); **`PAUSED`** | §3.8 |
| W5 | `GET /v1/campaigns/{id}/stats` | `granularity`, `start_time`, `end_time`, `fields`, `limit`, `omit_empty` | `DAY`; the last 30 days (re-reading at least 3 days, as metrics finalise 48 h after the day); `impressions,swipes,spend`; `200`; `false`. `spend` is micro-currency; `swipes` is shown as Snapchat's clicks. | §3.9 |

- **Activation is disabled.** Later lifecycle code adds guarded activate, pause, end and reporting paths. The activation switch stays off. Live activation requires SAR, a non-test account, payer verification and its separate review. The Wassel-paid path fails closed without a trusted payer and control contract (S2/S3).
- **Picked, never typed:** the video and the Public Profile come from S3 and S4; one choice is chosen for the person. Before W1 the route reads both lists again and refuses (`creative_not_found`, nothing sent) an id Snap no longer lists. With none listed, the form says to upload a vertical video in Snap Ads Manager, or create a Public Profile in Business Manager, first. Uploading from Wassel's library is not built.
- **Token retention.** A Snapchat ad account uses its client's `profile` login token. Preserve that holder and the current hold/retention rules when correcting the organic destination lookup.

### 5.3 The `test: true` path (S-R4, for review)

- Snap documents no sandbox; a `test: true` ad account "can never serve live ads" and exists so writes can be exercised (§3.4, §4).
- Snap's account currencies are AUD, DKK, CAD, EUR, GBP, NOK, SEK and USD: **SAR is not listed** (see §3.4 and question S3). Wassel requires `SAR` for live activation. A verified **test** account may draft in its own documented currency. Amounts and numbers are then shown in that currency. Activation and budget changes (money paths in the library) still refuse anything but SAR.
- W1 always sends `regulations.restricted_delivery_signals: true`, which "needs the same flag on the ad account first" (§3.5). So the test account is created with both `"test": true` and `"regulations": {"restricted_delivery_signals": true}` (the flag is permanent once true).
- Snap Ads Manager cannot create a test account. `scripts/marketing/snapchat-test-account.mjs` holds the exact requests: `POST /v1/organizations/{organization_id}/adaccounts` (the Ad Accounts page's test-account example plus the housing flag; `funding_source_ids` only when given), then `POST /v1/adaccounts/{id}/media` and `POST /v1/media/{media_id}/upload` (multipart, ≤ 32 MB, §3.7). It prints them and sends nothing unless `--apply` is given, reads the token only from `SNAP_ACCESS_TOKEN`, never prints it, and stops if Snap's answer lacks `test: true`.
- `stats?test=true` (fake numbers) is not used.

### 5.4 Egress (exact)

`permitsSnapchatAdsSetup` (`src/lib/isolation/tiktokSnapchatAds.ts`) admits only S1 (exactly `with_ad_accounts=true`),
S2 (no query), S3 (exactly `type=VIDEO`) and S4 (exactly `limit=50`), only while the Snapchat campaigns switch is on. W1–W5 pass the existing `permitsAdPlatform`
paths and the registry account check; the route's adapter permit also requires the campaigns switch.

### 5.5 Switches (all off)

- `config/tiktok-snapchat-ads.json` `snapchat.campaignsEnabled`;
- `config/ad-platforms.json` `platforms.snapchat.adsEnabled`;
- env `APP_SNAPCHAT_ENABLED=true` and `APP_SNAPCHAT_ADS_CAMPAIGNS_ENABLED=true`;
- the Snapchat Connect login: `config/social-connect.json` `platforms.snapchat.enabled`, `APP_SNAPCHAT_CLIENT_ID`, `APP_SNAPCHAT_CLIENT_SECRET`;
- `config/tiktok-snapchat-ads.json` `snapchat.activationEnabled` remains off independently of the draft switches;
- migration `20261117300100_tiktok_snapchat_ads.sql` was applied on TEST in the prior reviewed release.
