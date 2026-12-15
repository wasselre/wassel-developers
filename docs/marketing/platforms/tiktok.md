# TikTok (Login Kit, Content Posting API, API for Business) — implementation spec

Status: reference spec for the code writer. Every item was read from TikTok's official documentation
on **2026-11-11**, except section 1.4 (User identity), read on **2026-11-16**. Each section lists its source URLs. **"NOT IN DOCS"** means the pages read did not
say it. **"PAGE NOT READABLE"** means the page did not load. Do not guess either kind. Where two
official statements disagree, both are recorded as a **CONFLICT**.

See the [22 November submission package](../../app-review/tiktok.md) for the freshly
observed console state, credential and scope boundaries, media verification, and
the two evidence paths. The relevant protocol and integration updates are below.

How the pages were read:
- `developers.tiktok.com` pages were read with WebFetch.
- `business-api.tiktok.com/portal/docs` is a JavaScript app. **WebFetch returned only the page title
  ("TikTok API for Business") for every URL tried**, so the content counts as PAGE NOT READABLE by
  WebFetch. The same public pages were then read as rendered text in the desktop app's browser pane.
  No sign-in, no API call and no account was used. Every Business API example below was copied from
  that rendered text.

Placeholders: `{...}` = caller values, copied as the docs write them.

---

## 0. Versions and products

| Item | Value | Source |
|---|---|---|
| Login Kit / Content Posting | **v2** paths: `https://www.tiktok.com/v2/auth/authorize/`, `https://open.tiktokapis.com/v2/...` | sections 1–2 |
| TikTok API for Business | **v1.3**: base `https://business-api.tiktok.com/open_api/v1.3/` | section 3 |
| Business API v2.0 | The docs site now opens on a **v2.0** guide (`/portal/docs/about-the-guide/v2.0`). It says: "At this time, the v2.0 API Reference exclusively documents Reporting endpoints." Campaign, ad group and ad creation are still documented only under v1.3. | https://business-api.tiktok.com/portal/docs/about-the-guide/v2.0 (read 2026-11-11) |
| Two separate developer programs | Login Kit and Content Posting live on **TikTok for Developers** (`developers.tiktok.com`, `client_key`). Ads live on **TikTok API for Business** (`business-api.tiktok.com`, `app_id`). They are separate apps with separate credentials and tokens. | sections 1 and 3 |

**Deprecation banner (on every Business API page read today):** "Starting January 1, 2027, /campaign/create/, /campaign/copy/task/create/, /adgroup/create/, /ad/create/, and /ad/aco/create/ will no longer support creating or copying non-Search Legacy Manual Flow campaigns, or creating ad groups or ads under them, for Sales, App Promotion, and Lead Generation objectives." It tells developers to migrate those workflows to the Upgraded Smart+ APIs. TRAFFIC and the other objectives are not named in it. TikTok's 9 Dec 2026 reminder email lists the retired objectives as PRODUCT_SALES, WEB_CONVERSIONS, APP_PROMOTION and LEAD_GENERATION, and leaves Reach, Traffic, Video Views and Community Interaction untouched. So the campaign form (`src/lib/marketingOS/adPlatforms/tiktok.ts`) offers only Reach, Traffic, Video views and Community interaction, and the adapter (`TIKTOK_RETIRED_OBJECTIVES`, `api/_lib/ads/adapters/tiktok.ts`) refuses the four before any call. Offering them again needs the Upgraded Smart+ APIs.

---

## 1. Login Kit for Web (OAuth v2)

Sources (read 2026-11-11):
- https://developers.tiktok.com/doc/login-kit-web
- https://developers.tiktok.com/doc/oauth-user-access-token-management
- https://developers.tiktok.com/doc/oauth-get-a-user-access-token
- https://developers.tiktok.com/doc/oauth-refresh-a-user-access-token
- https://developers.tiktok.com/doc/oauth-revoke-a-user-access-token
- https://developers.tiktok.com/doc/oauth-error-handling
- `https://developers.tiktok.com/doc/oauth-user-access-token-management-get` returned **HTTP 404** (PAGE NOT READABLE). The other pages above cover it.

### 1.1 Authorize (browser redirect)
`GET https://www.tiktok.com/v2/auth/authorize/` (HTTPS only). The legacy `https://www.tiktok.com/auth/authorize/` is deprecated.

| Param | Type | Notes |
|---|---|---|
| `client_key` | string | From the developer portal |
| `scope` | string | **Comma-separated** (`,`) scopes |
| `redirect_uri` | string | Must match a registered URI |
| `state` | string | Round-trips; verify it (CSRF) |
| `response_type` | string | Always `code` |
| `disable_auto_auth` | int | `0` skips the auth page for valid sessions; `1` always shows it. In the table, not in the URL template |

Documented template: `client_key=<client_key>&response_type=code&scope=<scope>&redirect_uri=<redirect_uri>&state=<state>`

The page's Node example builds the same URL with `scope=user.info.basic` and a cookie-stored `csrfState`.

PKCE for web: **NOT IN DOCS** on the web page. The token page requires `code_verifier` only "for mobile and desktop apps".

**Redirect URI rules:** at most 10; each under 512 characters; absolute and `https`; static, so query parameters are denied (e.g. `?id=1`); no fragment (`#`).

**Callback query parameters:** `code`, `scopes` (comma-separated, granted), `state`, `error`, `error_description`.

### 1.2 Exchange code → token
`POST https://open.tiktokapis.com/v2/oauth/token/` · `Content-Type: application/x-www-form-urlencoded`

Body: `client_key`, `client_secret`, `code` (**URL-decoded** code from the callback), `grant_type=authorization_code`, `redirect_uri` (must equal the authorize value), and `code_verifier` (mobile and desktop only).

Documented curl:
```bash
curl --location --request POST 'https://open.tiktokapis.com/v2/oauth/token/' \
--header 'Content-Type: application/x-www-form-urlencoded' \
--header 'Cache-Control: no-cache' \
--data-urlencode 'client_key=CLIENT_KEY' \
--data-urlencode 'client_secret=CLIENT_SECRET' \
--data-urlencode 'code=CODE' \
--data-urlencode 'grant_type=authorization_code' \
--data-urlencode 'redirect_uri=REDIRECT_URI'
```
Success fields: `access_token`, `expires_in`, `refresh_token`, `refresh_expires_in`, `open_id`, `scope` (comma-separated), `token_type` (`Bearer`). The page gives no success JSON with values. It shows the error body below under its success heading, which looks like a documentation error.

Error body (documented):
```json
{
  "error": "invalid_request",
  "error_description": "Redirect_uri is not matched with the uri when requesting code.",
  "log_id": "202206221854370101130062072500FFA2"
}
```

### 1.3 Refresh and revoke
- Refresh: same URL, form body `client_key`, `client_secret`, `grant_type=refresh_token`, `refresh_token`. The response has the same fields as the exchange.
- **Refresh tokens rotate.** Each refresh returns a new `refresh_token` and the old one stops working. Reusing a replaced token makes later refreshes fail, and the user must re-authorize.
- Revoke: `POST https://open.tiktokapis.com/v2/oauth/revoke/`, form body `client_key`, `client_secret`, `token`. Success returns `{}`.

### 1.4 User identity (read 2026-11-16)

Sources:
- https://developers.tiktok.com/doc/tiktok-api-v2-get-user-info
- https://developers.tiktok.com/bulletin/user-info-scope-migration

Read the signed-in account once with `GET https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url` and `Authorization: Bearer {access_token}`. The exact fields are `open_id`, `display_name`, and `avatar_url`. The `user.info.basic` scope covers these fields after the 2024-02-29 scope migration: it can read only `open_id`, `union_id`, `avatar_url`, `avatar_url_100`, `avatar_large_url`, and `display_name`.

Success has an `error` object whose `code` is `"ok"`; this is not a failure:
```json
{"data":{"user":{"open_id":"…","display_name":"…","avatar_url":"…"}},"error":{"code":"ok","message":"","log_id":"…"}}
```
Connect accepts only `error.code === "ok"`, validates `open_id`, and stores `display_name`. It does not store or log `avatar_url`.

### 1.5 Lifetimes and storage
- The [current Login Kit token guide](https://developers.tiktok.com/docs/en/oauth-user-access-token-management) gives two hours for access and 180 days for refresh. Use the returned `expires_in` and `refresh_expires_in`, in seconds, and persist the rotated refresh token from each successful renewal.
- Call token endpoints from the server only. Store per user: `access_token`, `refresh_token`, `open_id`, `scope` and both expiry times.

### 1.6 OAuth error codes
Keys: `error`, `error_description`, `log_id`. Values: `access_denied`, `invalid_client`, `invalid_grant`, `invalid_request`, `invalid_scope`, `unauthorized_client`, `unsupported_grant_type`, `unsupported_response_type`, `server_error`, `temporarily_unavailable`.

---

## 2. Content Posting API — Direct Post

Sources (read 2026-11-11):
- https://developers.tiktok.com/doc/content-posting-api-get-started
- https://developers.tiktok.com/doc/content-posting-api-reference-query-creator-info
- https://developers.tiktok.com/doc/content-posting-api-reference-direct-post
- https://developers.tiktok.com/doc/content-posting-api-reference-get-video-status
- https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide
- https://developers.tiktok.com/doc/content-sharing-guidelines
- https://developers.tiktok.com/doc/tiktok-api-v2-rate-limit
- https://developers.tiktok.com/doc/tiktok-api-v2-error-handling

### 2.1 Prerequisites
- A registered app with the **Content Posting API** product and the **Direct Post** configuration enabled.
- The `video.publish` scope approved and authorized by the user.
- For `PULL_FROM_URL`: a **verified domain or URL prefix** that hosts the media.

### 2.2 Flow (video)
1. `POST /v2/post/publish/creator_info/query/`
2. `POST /v2/post/publish/video/init/` with `source` = `FILE_UPLOAD` or `PULL_FROM_URL`
3. For FILE_UPLOAD: `PUT` the bytes to `upload_url`
4. Poll `POST /v2/post/publish/status/fetch/` with `publish_id`, or use webhooks

Photos use `/v2/post/publish/content/init/`, with `post_mode` and `media_type` required. The photo body was not read field by field (NOT IN DOCS here).

### 2.3 Query creator info
`POST https://open.tiktokapis.com/v2/post/publish/creator_info/query/` · scope `video.publish` · **20 requests/min per user token**
Headers: `Authorization: Bearer {token}`, `Content-Type: application/json; charset=UTF-8`. No body.

Response (documented; the source is missing a comma after the array, added here):
```json
{
   "data":{
      "creator_avatar_url": "https://lf16-tt4d.tiktokcdn.com/obj/tiktok-open-platform/8d5740ac3844be417beeacd0df75aef1",
      "creator_username": "tiktok",
      "creator_nickname": "TikTok Official",
      "privacy_level_options": ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"],
      "comment_disabled": false,
      "duet_disabled": false,
      "stitch_disabled": true,
      "max_video_post_duration_sec": 300
   },
    "error": {
         "code": "ok",
         "message": "",
         "log_id": "202210112248442CB9319E1FB30C1073F3"
     }
}
```
- `creator_avatar_url` is valid for 2 hours.
- **CONFLICT:** the field table names the request id `logid`, but the example uses `log_id`. Accept both.

Errors (HTTP / `error.code`): 200 `ok`; **200** `spam_risk_too_many_posts`, `spam_risk_user_banned_from_posting`, `reached_active_user_cap`; 401 `access_token_invalid`, `scope_not_authorized`; 429 `rate_limit_exceeded`; 5xx retry. **Some failures come back as HTTP 200, so always check `error.code`.**

### 2.4 `privacy_level` values
- Public accounts: `PUBLIC_TO_EVERYONE`, `MUTUAL_FOLLOW_FRIENDS`, `SELF_ONLY`.
- Private accounts: `FOLLOWER_OF_CREATOR`, `MUTUAL_FOLLOW_FRIENDS`, `SELF_ONLY`.
- The value sent must be one of the returned `privacy_level_options`. Otherwise init fails with `privacy_level_option_mismatch`.

### 2.5 Direct post init
`POST https://open.tiktokapis.com/v2/post/publish/video/init/` · scope `video.publish` · **6 requests/min per user token**
Headers as in 2.3.

`post_info`:

| Field | Type | Required | Notes |
|---|---|---|---|
| `privacy_level` | string | yes | See 2.4 |
| `title` | string | no | Caption, max 2200 UTF-16 runes; hashtags and mentions are parsed |
| `disable_duet` / `disable_stitch` / `disable_comment` | bool | no | |
| `video_cover_timestamp_ms` | int32 | no | Invalid or unset values default to the first frame |
| `brand_content_toggle` | bool | **table says `true` (required)** | Paid partnership promoting a third party |
| `brand_organic_toggle` | bool | no | Promoting the creator's own business |
| `is_aigc` | bool | no, default false | Adds an AI-generated label |

**CONFLICT:** the table marks `brand_content_toggle` as required, but the documented curl example omits it. Send it explicitly (`false` unless the user ticks Branded content).

`source_info`: `source` (`PULL_FROM_URL` | `FILE_UPLOAD`, required); `video_url` (required for PULL_FROM_URL); `video_size` (int64 bytes, required for FILE_UPLOAD); `chunk_size`, `total_chunk_count` (int64; the table does not mark them clearly, the example sends them).

FILE_UPLOAD request body (documented example):
```json
{
  "post_info": {
    "title": "this will be a funny #cat video on your @tiktok #fyp",
    "privacy_level": "MUTUAL_FOLLOW_FRIENDS",
    "disable_duet": false,
    "disable_comment": true,
    "disable_stitch": false,
    "video_cover_timestamp_ms": 1000
  },
  "source_info": {
    "source": "FILE_UPLOAD",
    "video_size": 50000123,
    "chunk_size": 10000000,
    "total_chunk_count": 5
  }
}
```
PULL_FROM_URL request body (documented skeleton on the get-started page):
```json
{
  "post_info": {
    "title": "<caption>",
    "privacy_level": "<one of the creator's privacy options>",
    "disable_duet": false,
    "disable_comment": true,
    "disable_stitch": false,
    "video_cover_timestamp_ms": 1000
  },
  "source_info": {
    "source": "PULL_FROM_URL",
    "video_url": "https://<your-verified-domain>/<video>.mp4"
  }
}
```
Response (documented):
```json
{
  "data": {
    "publish_id": "v_pub_file~v2-1.123456789",
    "upload_url": "https://open-upload.tiktokapis.com/video/?upload_id=67890&upload_token=Xza123"
  },
  "error": {
    "code": "ok",
    "message": "",
    "log_id": "202210112248442CB9319E1FB30C1073F3"
  }
}
```
- `publish_id` is at most 64 characters.
- `upload_url` is at most 256 characters, is returned only for FILE_UPLOAD, and **expires 1 hour after issue**.

Init errors: 400 `invalid_param`; 403 `spam_risk_too_many_posts`, `spam_risk_user_banned_from_posting`, `reached_active_user_cap`, **`unaudited_client_can_only_post_to_private_accounts`**, **`url_ownership_unverified`**, `privacy_level_option_mismatch`; 401 `access_token_invalid`, `scope_not_authorized`; 429 `rate_limit_exceeded`; 5xx retry.

### 2.6 Upload (FILE_UPLOAD only)
`PUT {upload_url}` (the full URL, with its query). The body is the binary chunk. Documented headers:
```
Content-Range: bytes 0-30567099/30567100
Content-Length: 30567100
Content-Type: video/mp4
```
- `Content-Type` is one of `video/mp4`, `video/quicktime`, `video/webm`.
- Chunk rules: each chunk is 5–64 MB. The final chunk may be up to 128 MB. Files under 5 MB go whole (`chunk_size` = size). Files over 64 MB must be chunked. 1–1000 chunks, uploaded **in order**. `total_chunk_count` = floor(`video_size` / `chunk_size`).
- Video: MP4 (recommended), WebM, MOV; H.264 (recommended), H.265, VP8, VP9; 23–60 FPS; 360–4096 px on each side; ≤ 4 GB; ≤ 10 minutes via the API.
- PULL_FROM_URL: HTTPS, no redirects (3xx is invalid for URL prefixes), reachable for the whole download, **timeout 1 hour**. Domain verification (DNS signature) covers the domain and its subdomains; `static.example.com` does not cover `example.com`. Prefix verification matches the exact `https://host/path/` and must use a domain, not an IP.

### 2.7 Status fetch
`POST https://open.tiktokapis.com/v2/post/publish/status/fetch/` · scope `video.upload` or `video.publish` · **30 requests/min per user token**
Body: `{"publish_id": {PUBLISH_ID}}`

Response (documented values):
```json
{
  "data": {
    "status": "FAILED",
    "fail_reason": "picture_size_check_failed",
    "publicaly_available_post_id": [],
    "uploaded_bytes": 10000
  },
  "error": {
    "code": "ok",
    "message": "",
    "log_id": "202210112248442CB9319E1FB30C1073F3"
  }
}
```
- `publicaly_available_post_id` (spelled this way in the API) holds int64 ids. It is filled only for public posts that passed moderation.
- `downloaded_bytes` is returned for PULL_FROM_URL.

`status` values: `PROCESSING_UPLOAD`, `PROCESSING_DOWNLOAD`, `SEND_TO_USER_INBOX` (upload flow only), `PUBLISH_COMPLETE`, `FAILED`.

`fail_reason` values:
- `file_format_check_failed`, `duration_check_failed`, `frame_rate_check_failed`, `picture_size_check_failed`
- `internal` (retryable)
- `video_pull_failed`, `photo_pull_failed` (failed or timed out after 1 h; retry if the URL is valid)
- `publish_cancelled`
- `auth_removed` (don't retry)
- `spam_risk_too_many_posts`, `spam_risk_user_banned_from_posting`, `spam_risk_text`, `spam_risk` (don't retry)

Status errors: 400 `invalid_publish_id`, `token_not_authorized_for_specified_publish_id`; 401 `access_token_invalid`, `scope_not_authorized`; 429; 5xx `internal_error`.

Webhooks: `post.publish.failed`, `post.publish.complete`, `post.publish.inbox_delivered`, `post.publish.publicly_available`, `post.publish.no_longer_publicaly_available`.

### 2.8 Unaudited clients (private-only rule)
- "All content posted by unaudited clients will be restricted to private viewing mode" (get-started page).
- Init is blocked when the target account is not private: `unaudited_client_can_only_post_to_private_accounts`.
- From the sharing guidelines: at most **5 users** may post in a 24-hour window, and every posting account must be private at the time of posting. To make content public later, the owner switches the account to public, then sets each post to "Everyone".
- An audit lifts the restriction. Audited and unaudited clients both have a per-client creator cap and a per-creator cap ("typically around 15 posts per day").

### 2.9 Required UX (audit checklist, from the content sharing guidelines)
- Show the creator nickname. Stop if the creator cannot post now. Check duration against `max_video_post_duration_sec`.
- Privacy is a dropdown of `privacy_level_options` with **no default**. Before audit the only eligible choice is `SELF_ONLY` when TikTok returns it. Require the publisher to select it and reject other audiences before provider submission.
- Comment, Duet and Stitch are unchecked by default and greyed when creator info disables them. Photos show only Comment.
- Disclosure toggle, off by default, with two options:
  - "Your brand" (label "Promotional content"; maps to `brand_organic_toggle`)
  - "Branded content" (label "Paid partnership"; maps to `brand_content_toggle`)
  - When the toggle is on and neither option is chosen, publish is disabled.
  - The [Direct Post reference](https://developers.tiktok.com/docs/en/content-posting-api-reference-direct-post) documents both fields. Enabling `brand_organic_toggle` marks promotion of the creator's own business and `brand_content_toggle` marks promotion of a third party in exchange for value.
- For **Branded content**, allow public or mutual-friend visibility, as returned by TikTok. Require a new manual selection if the previous audience is incompatible.
- Consent line before publish: Music Usage Confirmation; add the Branded Content Policy when Branded content is ticked.
- Show a preview, keep the title editable, add no watermark, and tell the user that processing takes minutes.

### 2.10 Rate limits and general errors
- Per-endpoint limits as listed above. The v2 rate-limit page lists only `/v2/user/info/`, `/v2/video/query/` and `/v2/video/list/` (600 each, per one-minute sliding window).
- Over the limit: HTTP 429 `rate_limit_exceeded`. Increases are requested through the Support Page.
- General error body: `error.code`, `error.message`, `error.log_id`. Codes: `access_token_invalid` 401, `internal_error` 500, `invalid_file_upload` 400, `invalid_params` 400, `rate_limit_exceeded` 429, `scope_not_authorized` 401, `scope_permission_missed` 400.

### 2.11 Developer sandbox (TikTok for Developers)
Source: [Add a Sandbox](https://developers.tiktok.com/docs/en/add-a-sandbox) (read 2026-11-22).
- Up to 5 sandboxes per app and up to 10 target users, each a TikTok account you own. The target signs in and accepts TikTok's Developer Terms. TikTok says adding a target can take up to an hour.
- The documented Content Posting restriction in Sandbox applies to public videos. The Wassel sandbox offers Direct Post and lists `video.publish` when enabled. Prove private posting with the actual sandbox credential, authorized private target, verified media URL and returned `PUBLISH_COMPLETE`.
- App review (https://developers.tiktok.com/doc/app-review-guidelines): an official website with visible Privacy Policy and Terms links, and a demo video of the full flow. First-time submissions must record the video in a sandbox. The demo domain must match the website URL.

---

## 3. TikTok API for Business v1.3 (ads)

### 3.1 Conventions
- Base URL: production `https://business-api.tiktok.com/open_api`, sandbox `https://sandbox-ads.tiktok.com/open_api`. Requests go to `<base_url>/v1.3/<endpoint>/`.
- Header `Access-Token: {token}`, not `Authorization: Bearer`.
- A path without its trailing slash returns 404.
- Every response has `code` (number), `message`, `request_id` and `data`. **`code` 0 is success and 20001 is partial success. An HTTP 200 with a non-zero `code` is a failure.**
- All IDs are **strings** in v1.3.

### 3.2 Advertiser OAuth
Sources (read 2026-11-11, browser pane):
- https://business-api.tiktok.com/portal/docs/generic-authorization/v1.3
- https://business-api.tiktok.com/portal/docs/marketing-api-authorization/v1.3
- https://business-api.tiktok.com/portal/docs?id=1739965703387137 (Obtain a long-term access token)

Steps:
1. In My Apps → App → Basic Information, copy the **Advertiser authorization URL**. The portal generates it; its query format is **NOT IN DOCS**.
2. Up to 10 advertiser redirect URLs, localhost included.
3. The advertiser approves the permissions, agrees to the Platform Service Agreement, and confirms an emailed code. The verification lasts 48 h for the same app.
4. The redirect carries `state`, `code`, `auth_code` and `id`. The docs' example:
   `...?state=your_custom_params&code=3c6dc2...&auth_code=1234c2...&id=1701890905779201`
   - **CONFLICT:** the docs' text says "the code parameter is 1234c21d…", which is the `auth_code` value. Use `auth_code`.
5. `auth_code` is valid for **1 hour** and works once.

Exchange (JSON only):
`POST https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/`
```bash
curl --location -request POST 'https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/' \
--header 'Content-Type: application/json' \
--data '{
    "app_id": "{{app_id}}",
    "secret": "{{secret}}",
    "auth_code": "{{auth_code}}"
}'
```
Optional `return_advertiser_ids` (bool, default true).

Response:
```json
{
  "message": "OK",
  "code": 0,
  "data": {
    "access_token": "xxxxxxxxxxxxx",
    "scope": [
      4
    ],
    "advertiser_ids": [
      "123456789",
      "123456781"
    ]
  },
  "request_id": "2020042715295501023125104093250"
}
```
- An alternative endpoint, `POST /open_api/v1.3/oauth/token/`, takes form or JSON: `client_id`, `client_secret`, `code`, `grant_type=authorization_code`. Its response puts `access_token`, `token_type` (`Bearer`), `advertiser_ids` and `scope` at the top level, not under `data`.
- **The long-term token does not expire.** Revoke it with `/oauth2/revoke_token/`.
- Scope ids map to permissions on the "Permission scope" appendix. That page was not read: NOT IN DOCS here.
- The developer app must be **approved** before authorization ("After your developer application is approved…"). The approval criteria page was not read: NOT IN DOCS here.

### 3.3 Business Center: create an ad account
Source: https://business-api.tiktok.com/portal/docs/create-an-ad-account/v1.3 (id=1739939020318721), read 2026-11-11
`POST /open_api/v1.3/bc/advertiser/create/`
- **Yes, ad accounts can be created by API**, as an **Admin of the Business Center**, in an Agency or Direct BC.
- One account per request. A user can create up to 10,000 accounts across all BCs, and each BC has daily and total quotas by BC type.
- **Saudi Arabia is on the list** of countries where the function is open.
- Required: `bc_id`, `advertiser_info.name` (≤ 100 characters), `.currency` (must match the BC), `.timezone`, `customer_info.company` (≤ 255), `.industry_id` (string; a selectable ID from `/bc/industry/get/`), `.registered_area`.
- **Industry field change (TikTok weekly update, 4 Dec 2026; doc re-read 5 Dec 2026):** the legacy numeric `customer_info.industry` is deprecated on **1 February 2027**. Wassel sends `customer_info.industry_id` (env `TIKTOK_CUSTOMER_INDUSTRY_ID`), taken from `/bc/industry/get/` where `is_selectable` is true. For AGENCY / SELF_SERVICE_AGENCY BCs that reuse a `qualification_id`, the qualification's industry overrides it.
- `qualification_info` is required for AGENCY / SELF_SERVICE_AGENCY BCs (with `promotion_link` = company website) and **must be omitted for DIRECT**.
- `billing_info.tax_field_dict.tax_id` is listed for Saudi Arabia, but marked required only for Brazil and Mexico.
- Optional `budget_info.budget_mode`: `UNLIMITED`, `MONTHLY_BUDGET` (default), `DAILY_BUDGET`, `CUSTOM_BUDGET`.

Documented request:
```bash
curl --location --request POST 'https://business-api.tiktok.com/open_api/v1.3/bc/advertiser/create/' \
--header 'Access-Token: {{Access-Token}}' \
--header 'Content-Type: application/json' \
--data '{
    "bc_id": "{{bc_id}}",
    "advertiser_info": {
        "currency": "USD",
        "name": "{{name}}",
        "timezone": "America/Los_Angeles"
    },
    "customer_info": {
        "company": "{{company}}",
        "industry_id": "{{industry_id}}",
        "registered_area": "US"
    }
}'
```
Response:
```json
{
    "code": 0,
    "message": "OK",
    "request_id": "{{request_id}}",
    "data": {
        "advertiser_id": "{{advertiser_id}}"
    }
}
```
Further response fields: `payment_portfolio_binding_result` and `budget_setup_result`, each with `status` (SUCCESS/FAILED) and `error_msg`.

**The sandbox does not list `/bc/advertiser/create/`** (see 3.10).

### 3.4 campaign/create
Source: https://business-api.tiktok.com/portal/docs/create-a-campaign/v1.3, read 2026-11-11
`POST /open_api/v1.3/campaign/create/` · headers `Access-Token`, `Content-Type: application/json` · up to 999 campaigns per ad account.
- Required: `advertiser_id`, `objective_type`, `campaign_name` (≤ 512 characters, no emoji).
- `budget_mode` is required unless the objective is RF_REACH. Without CBO: `BUDGET_MODE_INFINITE`, `BUDGET_MODE_TOTAL` (lifetime), `BUDGET_MODE_DAY`. With CBO: `BUDGET_MODE_TOTAL`, `BUDGET_MODE_DYNAMIC_DAILY_BUDGET`, `BUDGET_MODE_DAY`.
- `budget` (float) is required for TOTAL, DAY and DYNAMIC_DAILY.
- `operation_status`: `ENABLE` (default) or `DISABLE`, which creates it paused. Do not send DISABLE for Reach & Frequency.
- `request_id`: a string of a 64-bit int, idempotent for 10 s, and allows duplicate names. It differs from the response `request_id`.
- `special_industries`: `HOUSING`, `EMPLOYMENT`, `CREDIT`. It limits ad-group targeting. Quote: "This field is generally available to advertisers registered in America or Canada." **Whether a Saudi real-estate advertiser must or can set HOUSING: NOT IN DOCS** (the sentence is cut off in the text read).

Documented request:
```bash
curl --location --request POST 'https://business-api.tiktok.com/open_api/v1.3/campaign/create/' \
--header 'Access-Token: {{Access-Token}}' \
--header 'Content-Type: application/json' \
--data '{
    "advertiser_id": "{{advertiser_id}}",
    "objective_type": "TRAFFIC",
    "campaign_name": "{{campaign_name}}",
    "budget_mode": "BUDGET_MODE_TOTAL",
    "budget": {{budget}}
}'
```
Wassel's paused draft = the same body plus `"operation_status": "DISABLE"`.

Documented response:
```json
{
    "code": 0,
    "message": "OK",
    "request_id": "{{request_id}}",
    "data": {
        "operation_status": "ENABLE",
        "modify_time": "{{modify_time}}",
        "create_time": "{{create_time}}",
        "campaign_id": "{{campaign_id}}",
        "roas_bid": 0,
        "campaign_name": "{{campaign_name}}",
        "campaign_type": "REGULAR_CAMPAIGN",
        "is_new_structure": true,
        "advertiser_id": "{{advertiser_id}}",
        "is_smart_performance_campaign": false,
        "objective": "LANDING_PAGE",
        "secondary_status": "CAMPAIGN_STATUS_ENABLE",
        "budget_mode": "BUDGET_MODE_TOTAL",
        "budget": {{budget}},
        "objective_type": "TRAFFIC",
        "deep_bid_type": null
    }
}
```

### 3.5 adgroup/create
Source: https://business-api.tiktok.com/portal/docs/create-an-ad-group-reference/v1.3, read 2026-11-11
`POST /open_api/v1.3/adgroup/create/`
- Required: `advertiser_id`, `campaign_id`, `adgroup_name`, `budget_mode`, `budget`, `schedule_type`, `schedule_start_time`, `optimization_goal`, `billing_event`, `pacing`.
- Times are UTC+0, formatted `"YYYY-MM-DD HH:MM:SS"`. `schedule_end_time` is required with `SCHEDULE_START_END` or `BUDGET_MODE_TOTAL`.
- `location_ids` or `zipcode_ids` is required (≤ 3,000).
- `operation_status`: ENABLE (default) or DISABLE.
- `budget` is ignored when CBO is on.
- With `special_industries` on the campaign, targeting must meet the special-category rules.

Documented request:
```bash
curl --location --request POST 'https://business-api.tiktok.com/open_api/v1.3/adgroup/create/' \
--header 'Access-Token: {{Access-Token}}' \
--header 'Content-Type: application/json' \
--data '{
    "advertiser_id": "{{advertiser_id}}",
    "campaign_id": "{{campaign_id}}",
    "adgroup_name": "{{adgroup_name}}",
    "promotion_type": "WEBSITE",
    "placement_type": "PLACEMENT_TYPE_NORMAL",
    "placements": ["PLACEMENT_TIKTOK"],
    "video_download_disabled": false,
    "location_ids": ["{{location_id}}"],
    "gender": "GENDER_UNLIMITED",
    "operating_systems": ["ANDROID"],
    "budget_mode": "BUDGET_MODE_TOTAL",
    "budget": {{budget}},
    "schedule_type": "SCHEDULE_START_END",
    "schedule_end_time": "{{schedule_end_time}}",
    "schedule_start_time": "{{schedule_start_time}}",
    "optimization_goal": "CLICK",
    "bid_type": "BID_TYPE_NO_BID",
    "billing_event": "CPC",
    "pacing": "PACING_MODE_SMOOTH",
      "operation_status": "ENABLE"
}'
```
Response: `code`, `message`, `request_id`, and `data` with these keys, in documented order:
`frequency_schedule, schedule_type, optimization_goal, conversion_window, adgroup_name, campaign_id, video_download_disabled, skip_learning_phase, interest_keyword_ids, audience_ids, deep_bid_type, feed_type, dayparting, network_types, adgroup_app_profile_page_state, excluded_audience_ids, ios14_quota_type, bid_display_mode, billing_event, modify_time, schedule_end_time, pacing, app_type, age_groups, languages, interest_category_ids, promotion_type, rf_estimated_cpr, category_id, auto_targeting_enabled, gender, budget_mode, purchased_reach, brand_safety_partner, delivery_mode, is_hfss, create_time, adgroup_id, actions, frequency, schedule_infos, rf_purchased_type, conversion_bid_price, creative_material_mode, rf_estimated_frequency, brand_safety_type, scheduled_budget, is_new_structure, placement_type, advertiser_id, comment_disabled, operating_systems, schedule_start_time, secondary_status, next_day_retention, bid_type, keywords, inventory_filter_enabled, app_download_url, purchased_impression, location_ids, operation_status, statistic_type, secondary_optimization_event, app_id, deep_cpa_bid, optimization_event, placements, device_price_ranges, share_disabled, bid_price, campaign_name, search_result_enabled, budget, pixel_id`.

Use `adgroup_id` from it.

### 3.6 ad/create
Source: https://business-api.tiktok.com/portal/docs/create-ads/v1.3, read 2026-11-11
`POST /open_api/v1.3/ad/create/` · up to 50 ads per ad group (20 for RF_REACH, and for PRODUCT_SALES with STORE).
- Required: `advertiser_id`, `adgroup_id`, `creatives[]`, and in each creative `ad_name`, `identity_type`, `identity_id`, `ad_format`.
- `identity_type`: `CUSTOMIZED_USER`, `AUTH_CODE`, `TT_USER`, `BC_AUTH_TT`.
- `operation_status`: ENABLE (default) or DISABLE.
- **Custom Identity is going away:** "All new ad accounts created on or after January 15, 2026 cannot create non-Spark Ads using Custom Identities" for placements that include TikTok. A new Wassel ad account therefore needs **Spark Ads** (`TT_USER` / `AUTH_CODE` / `BC_AUTH_TT`), meaning a linked TikTok account or an authorized post.

Documented request (note: it uses `CUSTOMIZED_USER`, which new accounts cannot use on TikTok placements):
```bash
curl --location --request POST 'https://business-api.tiktok.com/open_api/v1.3/ad/create/' \
--header 'Access-Token: {{Access-Token}}' \
--header 'Content-Type: application/json' \
--data '{
    "advertiser_id": "{{advertiser_id}}",
    "adgroup_id": "{{adgroup_id}}",
    "creatives": [{
        "ad_name": "{{ad_name}}",
        "identity_type":"CUSTOMIZED_USER",
        "identity_id":"{{identity_id}}",
        "ad_format": "SINGLE_VIDEO",
        "video_id":"{{video_id}}",
        "image_ids":["{{image_id}}"],
        "ad_text": "{{ad_text}}",
        "call_to_action": "{{call_to_action}}",
        "landing_page_url":"{{landing_page_url}}"
    }]
}'
```
Response starts (documented):
```json
{
    "code": 0,
    "message": "OK",
    "request_id": "{{request_id}}",
    "data": {
        "ad_ids": [
            "{{ad_id}}"
        ],
        "need_audit": false,
        "creatives": [
            {
                "ad_name": "{{ad_name}}",
                "avatar_icon_web_uri": "{{avatar_icon_web_uri}}",
                "creative_type": null,
                "adgroup_id": "{{adgroup_id}}",
                "campaign_id": "{{campaign_id}}",
                "playable_url": "",
                "operation_status": "ENABLE",
                "...": "the rest of the creative echo: identity_id, display_name, ad_id, identity_type, landing_page_url, campaign_name, profile_image_url, ad_text, is_new_structure, create_time, advertiser_id, video_id, adgroup_name, image_ids, ad_format, call_to_action, ..."
            }
        ]
    }
}
```
The `"..."` line is an abbreviation here, not part of the API. `video_id` and `image_ids` come from `/file/video/ad/upload/` and `/file/image/ad/upload/`. Those pages were not read: NOT IN DOCS here.

### 3.7 campaign/status/update
Source: https://business-api.tiktok.com/portal/docs/update-the-operation-statuses-of-campaigns/v1.3 (id=1739320994354178), read 2026-11-11
`POST /open_api/v1.3/campaign/status/update/`
- Body: `advertiser_id`, `campaign_ids` (1–20 strings), `operation_status` (`DELETE` | `DISABLE` (pause) | `ENABLE`).
- A deleted campaign cannot be changed.

Documented example (**note: it still uses the v1.2 field name `opt_status`; v1.3 renamed it to `operation_status`. Send `operation_status`.**):
```bash
curl -H "Access-Token:xxx" -H "Content-Type:application/json" -X POST \
-d '{
    "advertiser_id": "ADVERTISER_ID",
    "campaign_ids": [
        "CAMPAIGN_IDS"
    ],
    "opt_status": "OPT_STATUS"
}' \
https://business-api.tiktok.com/open_api/v1.3/campaign/status/update/
```
Response (documented; note that the ids are numbers here though the table says `string[]`):
```json
{
  "message": "OK",
  "code": 0,
  "data": {
    "status": "ENABLE",
    "campaign_ids": [
      11,
      22
    ]
  },
  "request_id": "2019091810032301011023224213551"
}
```
The table also lists `data.campaign_list[]` with `campaign_id`, `status` and `postback_window_mode`.

### 3.8 report/integrated/get (synchronous report)
Sources (read 2026-11-11):
- https://business-api.tiktok.com/portal/docs/run-a-synchronous-report/v1.3 (id=1740302848100353)
- https://business-api.tiktok.com/portal/docs/basic-reports-supported-dimensions/v1.3

`GET /open_api/v1.3/report/integrated/get/`. Parameters go in the query string; arrays are JSON-encoded.
- `advertiser_id` (or `advertiser_ids`, ≤ 5, or `bc_id`).
- `report_type=BASIC`.
- `data_level`: `AUCTION_CAMPAIGN` | `AUCTION_ADGROUP` | `AUCTION_AD` | `AUCTION_ADVERTISER`. Required for BASIC.
- `dimensions` (required), e.g. `["campaign_id","stat_time_day"]`. With `stat_time_day`, the range is at most **30 days**; with `stat_time_hour`, 1 day; without time dimensions, 365.
- `metrics` defaults to `["spend","impressions"]`. Basic metrics include `spend`, `cpc`, `cpm`, `impressions`, `clicks`, `ctr`.
- `start_date` / `end_date` in `YYYY-MM-DD`, **in the ad account time zone**, both inclusive.
- `page` (default 1), `page_size` (1–1000, default 10), `filtering`, `query_lifetime`, `enable_total_metrics` (not in the sandbox).
- By default deleted entities are excluded (`STATUS_NOT_DELETE`). To include them, use filtering `ad_status` `STATUS_ALL`.
- At most 20,000 ads are returned; header `X-Tt-Ads-Throttle` warns when the cut applies.
- A sync report differs from a downloaded Ads Manager report, whose counterpart is the async report.

Documented request (Smart+ example; the shape is the same for manual campaigns):
```bash
curl --location --request GET 'https://business-api.tiktok.com/open_api/v1.3/report/integrated/get/?advertiser_id={{advertiser_id}}&report_type=BASIC&dimensions=["ad_id_v2","stat_time_day"]&metrics=["campaign_automation_type","ad_name","ad_id_v2","spend","impressions"]&filtering=[{"field_name":"campaign_automation_type","filter_type":"IN","filter_value":"[\"UPGRADED_SMART_PLUS\"]"},{"field_name":"adgroup_ids","filter_type":"IN","filter_value":"[\"{{adgroup_id}}\"]"}]&data_level=AUCTION_AD&start_date=2025-12-03&end_date=2025-12-03&page=1&page_size=1000' \
--header 'Access-Token: {{Access-Token}}'
```
Documented response:
```json
{
    "code": 0,
    "message": "OK",
    "request_id": "{{request_id}}",
    "data": {
        "page_info": {
            "page": 1,
            "page_size": 1000,
            "total_page": 1,
            "total_number": 2
        },
        "list": [
            {
                "dimensions": {
                    "ad_id_v2": "{{ad_id_v2}}",
                    "stat_time_day": "2025-12-03 00:00:00"
                },
                "metrics": {
                    "ad_id_v2": "{{ad_id_v2}}",
                    "ad_name": "{{ad_name}}",
                    "impressions": "1079",
                    "spend": "14.68",
                    "campaign_automation_type": "UPGRADED_SMART_PLUS"
                }
            }
        ]
    }
}
```
(The second list item is the same shape. The source has `//` comments, removed here.)

How to read the values:
- **Every metric is a string.** `spend` is a decimal in the account's currency (major units, e.g. `"14.68"`).
- `impressions` under 5 shows as `"<5"`.
- `stat_time_day` is formatted `"2020-01-01 00:00:00"`.
- With `advertiser_ids`, money comes back **without decimals** (spend of "100 USD" → `100`), plus `currency` and `timezone`.

### 3.9 Money units
Sources (read 2026-11-11):
- https://business-api.tiktok.com/portal/docs/currency-specific-precision/v1.3
- https://business-api.tiktok.com/portal/docs/budget-verification-ratio-and-value-range-for-each-currency/v1.3

- `budget` is a **float in the ad account's currency, major units** (not micros). SAR precision is 0.01; the budget verification ratio is 1.
- Daily budget minimum: campaigns 50 × ratio (so **SAR 50**; SAR 10 for PRODUCT_SALES with STORE); ad groups 20 × ratio (**SAR 20**). Maximum below 10,000,000.
- Minimum **lifetime** budget (`BUDGET_MODE_TOTAL`): NOT IN DOCS on the pages read.
- Report `spend` is a decimal string in major units.

### 3.10 Rate limits and return codes
Sources (read 2026-11-11):
- https://business-api.tiktok.com/portal/docs/rate-limits/v1.3
- https://business-api.tiktok.com/portal/docs/return-codes-appendix/v1.3

App levels (QPS / QPM / QPD):

| Level | QPS | QPM | QPD |
|---|---|---|---|
| Basic (default) | 10 | 600 | 864,000 |
| Advanced | 20 | 1,200 | 1,728,000 |
| Premium | 30 | 1,800 | 2,592,000 |
| Ultimate | 50 | 3,000 | 4,320,000 |

- Raise one level at a time via My Apps → App Detail → Authorization.
- `/ad/create/` on Basic: 5 QPS / 150 QPM / 86,400 QPD.
- Throttled responses return **`code` 40100**. After a QPM limit, wait 5 minutes; after a QPD limit, wait for 00:00 UTC.

Return codes (selection):

| Group | Codes |
|---|---|
| Success | 0 OK; 20001 partial |
| Parameters | 40000, 40002 |
| Permission | 40001 |
| Object missing | 40007 |
| Endpoint not implemented (also unsupported in the sandbox) | 40008 |
| Sandbox | 40009 (not supported in sandbox); 40013 (sandbox account does not exist); 40014 (not supported in sandbox) |
| Domain or version | 40010 (wrong domain); 40051 (invalid version) |
| Duplicate request | 40050 |
| Too frequent | 40016, 40100, 40133, 40132 |
| Ad limit | 40502 |
| Auth | 40110 (invalid auth code); 40102 (token expired); 40104 (empty); 40105 (invalid token); 40118 (not on allowlist); 40119 (developer and advertiser not in the same company); 40124 (developer profile not approved) |
| Async task | 40200, 40201 |
| Advertiser | 40300, 40301 |
| Files | 409xx |
| Banned country IP | 41000 |
| System | 50000, 50002 |
| Maintenance | 60001 |

### 3.11 Sandbox (sandbox-ads.tiktok.com)
Source: https://business-api.tiktok.com/portal/docs/sandbox-accounts/v1.3, read 2026-11-11
- **"Sandbox accounts will be deprecated by December 1st, 2026."** That is 20 days after this read. The page says to create your own test account in production instead.
- What it needs: a TikTok API for Business **developer app**. In My Apps → app → **Create a Sandbox Ad Account**, enter name, country, currency and time zone. You then get an advertiser id and can generate access tokens. One sandbox account per app; it inherits the app's permissions.
- Limits: 1 QPS, 30 QPM, 1000 QPD per endpoint.
- Supported endpoints: `/campaign/create|get|update|status/update/`, `/adgroup/create|get|update|status/update/`, `/ad/create|get|update|status/update/`, `/file/image/ad/upload/`, `/file/video/ad/upload/`, `/report/integrated/get/` (GET), `/term/check|confirm|get/`, `/user/info/`, `/identity/create|get|delete/`.
  - **Not listed:** `/bc/advertiser/create/` and the OAuth endpoints.
- Mock reports: time range 2020/12/08 – 2020/12/19, BASIC and AUDIENCE, no ordering. Values may be `"0"` or an empty list.

Documented sandbox report request and response:
```bash
curl --location --request POST 'https://sandbox-ads.tiktok.com/open_api/v1.3/report/integrated/get/?advertiser_id={{advertiser_id}}&report_type=BASIC&dimensions=["adgroup_id"]&service_type=AUCTION&data_level=AUCTION_ADGROUP&start_date=2022-12-11&end_date=2023-12-11&metrics=["spend"]&page_size=1' \
--header 'Access-Token: {{Access-Token}}'
```
```json
{
    "code": 0,
    "message": "OK",
    "request_id": "{{request_id}}",
    "data": {
        "page_info": {
            "total_number": 1,
            "page": 1,
            "page_size": 1,
            "total_page": 1
        },
        "list": [
            {
                "metrics": {
                    "spend": "0"
                },
                "dimensions": {
                    "adgroup_id": "{{adgroup_id}}"
                }
            }
        ]
    }
}
```
**CONFLICT:** this sandbox example uses `POST`, but the endpoint is documented as `GET` (and the sandbox list says "(GET)"). Use GET.

---

## 4. What Wassel must create and submit to test live

**A. Organic posting (TikTok for Developers)**
1. A TikTok for Developers account and **app** (`client_key` / `client_secret`). Register an `https` static redirect URI on Wassel's domain.
2. Add **Login Kit** and **Content Posting API** with **Direct Post** enabled. Request the `user.info.basic` and `video.publish` scopes.
3. For server-stored files, use `PULL_FROM_URL` and verify the actual serving domain or URL prefix with TikTok. Supply an HTTPS URL that serves the approved bytes without redirects for the full download window. Reserve `FILE_UPLOAD` for files on the user's device. [Media transfer](https://developers.tiktok.com/docs/en/content-posting-api-media-transfer-guide)
4. Add a Wassel-controlled private target in the developer sandbox. The sandbox may list up to 10 targets. The unaudited posting limit remains 5 distinct users per 24 hours with user-selected `SELF_ONLY`.
5. **App review:** a public website with visible Privacy and Terms, and a demo video recorded in the sandbox showing every scope and the full UX in 2.9.
6. Submit the [Content Posting audit](https://developers.tiktok.com/application/content-posting-api) to request public posting. Verify the live form questions before answering.

**B. Ads (TikTok API for Business)**
1. A [TikTok for Business developer registration](https://business-api.tiktok.com/portal/docs/register-as-a-developer/v2.0) and [separate developer app](https://business-api.tiktok.com/portal/docs/create-a-developer-app/v1.3) reviewed through My Apps. See the [submission package](../../app-review/tiktok.md) for the exact permission mapping.
2. Add an advertiser redirect URL and get the portal-generated advertiser authorization URL.
3. A **Business Center** where Wassel's user is **Admin**. Ad-account creation via `/bc/advertiser/create/` is available in Saudi Arabia.
4. For the no-spend evidence run, use a dedicated SAR test advertiser and create every object with `operation_status: DISABLE`. Verify its state and zero delivery in TikTok.
5. For Spark Ads (needed on accounts created after 2026-01-15): link the TikTok account to the BC or obtain post authorization codes.
6. A higher rate-limit level only if needed.

**Does any sandbox work without a new account or app?**
- **No.** Both sandboxes hang off an app Wassel must create.
- The TikTok for Developers sandbox needs a developer app and TikTok accounts Wassel owns, and it does not give public posting.
- The Business sandbox needs an approved Business developer app. It **ends by 2026-12-01**, does not cover BC ad-account creation or OAuth, and returns mock 2020 report data.
- After 2026-12-01 the documented path is a test ad account in production. That still needs the app and a Business Center, kept paused.

---

## 5. Ads writes (B14, built 2026-11-17)

What `/api/tiktok-ads` and the connect callback send, field by field. Everything is behind switches that ship off
(`config/tiktok-snapchat-ads.json`, section 5.4). Built to the published docs; **not observed live**. Pages were
read on **2026-11-17** as rendered text in the desktop app's browser pane (no sign-in, no API call), except where a
row cites an earlier section of this spec.

Sources read 2026-11-17:
- https://business-api.tiktok.com/portal/docs/marketing-api-authorization/v1.3 (advertiser authorization)
- https://business-api.tiktok.com/portal/docs/get-ad-account-details/v1.3 (`/advertiser/info/`)
- https://business-api.tiktok.com/portal/docs/get-authorized-ad-accounts/v1.3 (read; **not used**: it puts the app `secret` in the query string)
- https://business-api.tiktok.com/portal/docs/create-an-ad-group-reference/v1.3 (`location_ids`, schedule times)
- https://business-api.tiktok.com/portal/docs/create-ads/v1.3 (`identity_*`, `video_id`, `ad_text`, `call_to_action`, `operation_status`)
- https://business-api.tiktok.com/portal/docs/enumerations-appendix/v1.3 (Call-to-action values)
- https://business-api.tiktok.com/portal/docs/location-ids/v1.3 (Saudi location ids)
- https://business-api.tiktok.com/portal/docs/get-the-identity-list/v1.3 (`/identity/get/`)
- https://business-api.tiktok.com/portal/docs/search-for-videos/v1.3 (`/file/video/ad/search/`)

### 5.1 Advertiser account connection (T-R4)

| # | Request | Fields Wassel uses | Source |
|---|---|---|---|
| A1 | The portal-generated **Advertiser authorization URL** (My Apps → app → Basic Information), stored in `APP_TIKTOK_ADS_AUTH_URL` | Used as given; Wassel sets only `state` (its signed, 10-minute, single-use Connect state with platform `tiktok_ads`). The URL must be `https` on a `tiktok.com` host. | authorization page (2026-11-17). Its query format is **NOT IN DOCS**: the page only says to copy the URL, and its redirect example returns `state`, `code`, `auth_code` and `id`. |
| A1′ | Redirect | Register `https://connect.wassel.re/callback/tiktok_ads` as an advertiser redirect URL, then copy the newly generated authorization URL. The relay forwards **only `auth_code`** (never `code` or `id`) to `/api/connect/callback?platform=tiktok_ads`. | §3.2 CONFLICT note; authorization page (2026-11-17) says "This endpoint will receive the authorization code (auth_code)". `auth_code` lasts one hour and works once. |
| A2 | `POST /open_api/v1.3/oauth2/access_token/` (JSON) | Body `app_id` (`APP_TIKTOK_ADS_APP_ID`), `secret` (`APP_TIKTOK_ADS_SECRET`), `auth_code`. Reads `code` (must be 0), `data.access_token`, `data.advertiser_ids[]`, `data.scope[]`. | §3.2 |
| A3 | `GET /open_api/v1.3/advertiser/info/` | Query exactly `advertiser_ids` (JSON array of the authorized ids) and `fields=["advertiser_id","name","currency","timezone","status"]`. Reads `data.list[]` with those five fields. | Get ad account details (2026-11-17) |
| A4 | `GET /open_api/v1.3/identity/get/` (the "TikTok account" picker) | Query exactly `advertiser_id`, `identity_type=TT_USER`, `page=1`, `page_size=100`. Reads identity ID, type, display name and username. Exclude GPPPA accounts, an explicit status other than `AVAILABLE`, or an explicit `can_push_video: false`. The latter status and push fields can be absent. | [Get the identity list](https://business-api.tiktok.com/portal/docs/get-the-identity-list/v1.3) |
| A5 | `GET /open_api/v1.3/file/video/ad/search/` (the "Video" picker) | Query exactly `advertiser_id`, `page=1`, `page_size=100` (range 1–100). Reads `data.list[]`: `video_id` ("can be used to create ads"), `file_name`, `duration`, `displayable`; a video with `displayable: false` is not offered. | Search for videos (2026-11-17) |

Each authorized advertiser is stored as the client's own `ad_account` row (`mode client_owned`) holding the
long-term token, which "does not expire" (§3.2), and a row in `app_ad_platform_accounts` with the name, currency,
time zone and status. A campaign can only be created on an advertiser whose currency is `SAR`.

### 5.2 Paused campaign → ad group → ad (T-R5)

The library adapter (`api/_lib/ads/adapters/tiktok.ts`) sends these; the route fixes every value not typed by the
person. Each create waits for TikTok's answer before the next, and an unclear answer is never re-sent
(durable `request_key` checkpoints in `app_ad_platform_objects`).

| # | Request | Fields | Values Wassel sends | Source |
|---|---|---|---|---|
| W1 | `POST /campaign/create/` | `advertiser_id`, `objective_type`, `campaign_name`, `budget_mode`, `budget`, `operation_status`, `request_id` | `TRAFFIC`; the Wassel campaign's name (≤ 512); `BUDGET_MODE_TOTAL`; lifetime budget in SAR, two decimals, above zero (the §3.9 minimums of SAR 50 and SAR 20 are **daily**; a lifetime minimum is NOT IN DOCS, so TikTok's own refusal decides); **`DISABLE`**; a 64-bit id derived from the request key | §3.4, §3.9 |
| W2 | `POST /adgroup/create/` | `advertiser_id`, `campaign_id`, `adgroup_name`, `promotion_type`, `placement_type`, `placements`, `video_download_disabled`, `location_ids`, `gender`, `budget_mode`, `budget`, `schedule_type`, `schedule_start_time`, `schedule_end_time`, `optimization_goal`, `bid_type`, `billing_event`, `pacing`, `operation_status` | `WEBSITE`; `PLACEMENT_TYPE_NORMAL`; `["PLACEMENT_TIKTOK"]`; `false`; one of `102358` (Saudi Arabia), `108411` (Ar Riyad), `104514` (Mecca), `108241` (Eastern Province), `109224` (Medina), `108933` (Al Quassim), `108179` (Aseer); `GENDER_UNLIMITED`; `BUDGET_MODE_TOTAL` and the same budget; `SCHEDULE_START_END`; Riyadh times converted to UTC+0 `"YYYY-MM-DD HH:MM:SS"`; `CLICK`; `BID_TYPE_NO_BID`; `CPC`; `PACING_MODE_SMOOTH`; **`DISABLE`** | §3.5 example; Location IDs (2026-11-17); schedule rules (2026-11-17: start may be up to 12 h before now, before 2028-01-01) |
| W3 | `POST /ad/create/` | `advertiser_id`, `adgroup_id`, `operation_status`, `creatives[]` with `ad_name`, `identity_type`, `identity_id`, `ad_format`, `video_id`, `ad_text`, `call_to_action`, `landing_page_url` | **`DISABLE`**; `ad_name` = campaign name + « — إعلان»; **`TT_USER`** only (Spark Ads; Custom Identity is refused for new accounts, §3.6); an identity from A4; `SINGLE_VIDEO`; a `video_id` from A5; ad text **≤ 100 characters, no emoji**; `LEARN_MORE`, `CONTACT_US`, `BOOK_NOW` or `CALL_NOW`; an `https` URL | §3.6; Create manual ads (2026-11-17); Enumerations, Call-to-action (2026-11-17) |
| W4 | `GET /report/integrated/get/` | `advertiser_id`, `report_type`, `data_level`, `dimensions`, `metrics`, `start_date`, `end_date`, `page`, `page_size` | `BASIC`; `AUCTION_CAMPAIGN`; `["campaign_id","stat_time_day"]`; `["spend","impressions","clicks"]`; the last 30 days (Riyadh); pages of 1000. Every metric is a string; `spend` is SAR major units. | §3.8 |

- **`BC_AUTH_TT` is not offered:** Create manual ads (2026-11-17) says `identity_authorized_bc_id` is "Required when identity_type is BC_AUTH_TT", and Wassel does not send it.
- **`operation_status` on `/ad/create/`:** the adapter sends it at the top level (as reviewed in §3.6). The 2026-11-17 read lists it with the request fields ("The status of the ad when created … DISABLE"), but whether it may also sit inside each creative is NOT CONFIRMED. The adapter reads the echoed `creatives[0].operation_status`, and anything but `DISABLE` shows «تحتاج تحققاً» / "Needs checking".
- **Spark Push visibility.** Send `dark_post_status: ON` inside each eligible single-video creative to keep the video ads-only. Verify this on the paused provider object. [Create manual ads](https://business-api.tiktok.com/portal/docs/create-ads/v1.3)
- **Activation.** Permission-checked lifecycle routes exist behind separate switches. The paused review run keeps activation off. Wallet-funded verification and activation remain refused pending the independently renewable provider payer and control contract (T1). [Marketing activation](../activation-engineering.md)
- **Picked, never typed:** the identity and the video come from A4 and A5; one choice is chosen for the person. Before W1 the route reads both lists again and refuses (`creative_not_found`, nothing sent) an id TikTok no longer lists. With none listed, the form says to link a TikTok account for Spark Ads, or upload a video, in TikTok Ads Manager first. Uploading from Wassel (`/file/video/ad/upload/`) is not built.

### 5.3 Egress (exact)

`permitsTikTokAdsSetup` (`src/lib/isolation/tiktokSnapchatAds.ts`) admits only A2 (while advertiser authorization
is on), A3 with exactly its two query keys (while either TikTok switch is on), and A4–A5 with exactly the query keys
above (while the campaigns switch is on), on the production host. W1–W4
pass the existing `permitsAdPlatform` paths and the registry account check, and the route's adapter permit also
requires the campaigns switch.

### 5.3a Ads calls leave from Singapore (TikTok track B2, 2026-11-30)

TikTok's API for Business refuses Indian addresses: from Vercel `bom1` (Mumbai, where every deployment's functions
run) `business-api.tiktok.com` answered 403 "Client IP address is in banned Country list." Checked live on
2026-11-29 with keyless calls: `sin1`, `fra1` and `iad1` answered; `sin1` was the fastest to both ads hosts
(about 140 ms, against about 210 ms from `fra1`) and is the nearest region to the Mumbai database. TikTok's sign-in and
posting hosts (`open.tiktokapis.com`) answer from `bom1` and are not affected.

So only the TikTok ads HTTP request moves:

- Every function keeps running in `bom1`. A request to `business-api.tiktok.com` or `sandbox-ads.tiktok.com` is
  permitted there as before (`permitsTikTokAdsSetup` / `permitsAdPlatform`, registry account), then the fetch layer
  `relayTikTokAds` (`api/_lib/tiktokAds/relay.ts`, installed beneath the network guard in
  `api/_lib/networkIsolation.ts`) sends it to `<APP_ORIGIN>/api/tiktok-ads-relay` instead of calling TikTok.
- `api/tiktok-ads-relay.ts` is the only function pinned to `sin1` (`vercel.json` `functions`). It takes one
  envelope (method, TikTok URL, `Access-Token` and `Content-Type` only, body) signed with HMAC-SHA256 under a key
  derived from `APP_CONNECT_STATE_SECRET` (`wassel/tiktok-ads-relay/v1`), refuses one older than 60 seconds, one for
  any other host or outside `/open_api/`, and any request while TikTok ads are off or when it is not in `sin1`. It
  sends the request through its own network guard (the same permits run again) and returns TikTok's status and body.
- This covers every caller with no change to it: the TikTok ads route (`api/tiktok-ads.ts`), the advertiser token
  swap in the Connect callback (edge runtime), the ads monitor (`api/cron/ads.ts`) and settlement pauses.
- Nothing is stored in `sin1` and no database call moves; the TikTok token and the request pass through it in memory,
  as they would through any outbound call. Customer deployments get it with the code, through `release`; no new
  environment variable.
- Not covered: `scripts/fleet/ads-accounts.mjs` calls TikTok from wherever it is run.
- Since 15 Dec 2026 the relay also carries Marketing Engagement's TikTok comment calls (reading, replying, hiding;
  `docs/marketing/engagement.md`). It is open while TikTok ads **or** a TikTok engagement action is on
  (`tiktokAdsRelayEnabled`), and its guard runs the switched-on rules again, so either one never opens the other's
  calls. The relay path is in the always-on core module (`config/modules.json`): each caller is gated by its own
  module, `/api/tiktok-ads` by paid ads and `/api/marketing-engagement` by marketing.

### 5.4 Switches (all off)

- `config/tiktok-snapchat-ads.json` `tiktok.advertiserAuthEnabled`, `tiktok.campaignsEnabled`;
- `config/ad-platforms.json` `platforms.tiktok.adsEnabled`;
- env `APP_TIKTOK_ENABLED=true`, plus `APP_TIKTOK_ADS_AUTH_ENABLED=true` / `APP_TIKTOK_ADS_CAMPAIGNS_ENABLED=true`;
- for the connection: `APP_TIKTOK_ADS_APP_ID`, `APP_TIKTOK_ADS_SECRET`, `APP_TIKTOK_ADS_AUTH_URL`, and Connect on (`APP_CONNECT_ENABLED`, `APP_CONNECT_STATE_SECRET`, the relay with `tiktok_ads`);
- migration `20261117300100_tiktok_snapchat_ads.sql` (`app_ad_platform_accounts`).
