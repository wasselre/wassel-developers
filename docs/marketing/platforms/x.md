# X (formerly Twitter): X API v2 posting and X Ads API specification

Compiled from official X documentation on docs.x.com, read with WebFetch on 2026-11-11.
Nothing here comes from a live API call, an account or memory. Where the docs do not say something,
this file says **NOT IN DOCS**. Where a page could not be loaded, it says **PAGE NOT READABLE**.

Note on method: docs.x.com pages came back through WebFetch's summariser. Some long examples could only
be read as key/value trees, not as raw JSON. Every example below is marked "verbatim" or
"reconstructed field-for-field from the docs' key tree". Field names and values are the documented
ones in both cases. Examples the summariser invented were discarded and are not reproduced here.

---

## OAuth

Read 2026-11-15 from these official pages:

- https://docs.x.com/fundamentals/authentication/oauth-2-0/user-access-token
- https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code
- https://docs.x.com/x-api/users/user-lookup-me
- https://www.rfc-editor.org/rfc/rfc6749#section-5.2 (OAuth error response)

Wassel uses a **confidential web client**, authorization code with PKCE, and S256. The client credentials come
only from `APP_X_CLIENT_ID` and `APP_X_CLIENT_SECRET`; they never go to the browser or stateless relay.

### Authorize

`GET https://x.com/i/oauth2/authorize` (the application redirects the user here) with query fields
`response_type=code`, `client_id`, `redirect_uri`, `scope`, `state`, `code_challenge`, and
`code_challenge_method=S256`. The callback must exactly match the registered callback. The guide's
user-facing `x.com` consent URL is used; the different `api.x.com/2/oauth2/authorize` value in the posting
reference is not used. Authorization codes last 30 seconds.

Scopes: `tweet.read tweet.write users.read media.write offline.access`, space-separated and URL-encoded.
`offline.access` is required to receive a refresh token. Access tokens last two hours by default.

### Exchange and refresh

Both requests use `POST https://api.x.com/2/oauth2/token` with
`Content-Type: application/x-www-form-urlencoded`. Confidential clients authenticate with
`Authorization: Basic base64(client_id:client_secret)`. The client ID and secret are separated by one colon
before base64 encoding. **No `client_id` goes in the form body for this confidential-client flow**; the public
client examples that include it are not Wassel's flow.

Code-exchange form fields, in the published confidential-client example: `code`,
`grant_type=authorization_code`, `redirect_uri`, and `code_verifier`. Refresh form fields:
`grant_type=refresh_token` and `refresh_token`, with the same Basic header. The verifier is derived again
from the signed callback nonce; it is not sent to the browser or stored in the registry.

The token response fields consumed are `access_token`, `refresh_token`, `expires_in` (seconds), and optional
space-separated `scope`; `token_type` is not needed. A successful initial exchange must include a nonempty
`refresh_token` because Wassel requests `offline.access`. On refresh, a returned replacement is stored;
otherwise the supplied refresh token is retained. The two X guides publish request examples but no verbatim
successful token JSON example, so token fixtures are field-level contracts rather than claimed verbatim
responses. An initial response without the refresh token is refused instead of making a connection that
cannot renew.

OAuth errors use HTTP failure status and an `error` field; RFC 6749 §5.2 defines `invalid_grant` for an
invalid, expired, revoked, or mismatched authorization code or refresh token, plus optional
`error_description` and `error_uri`. Provider error details and response tokens are never logged, returned to
the browser, or copied into the callback redirect. The client sees only a safe failure code.

### Renewal and single flight (B13 round 1)

Source: https://docs.x.com/resources/fundamentals/authentication/oauth-2-0/user-access-token (read 2026-11-15).
The page shows the refresh request (Step 5) but does not say whether a refresh returns a new refresh token,
whether the old one stops working, or how long a refresh token lasts. Wassel therefore assumes rotation: it
stores a returned `refresh_token` in place of the old one, and renews **single-flight** so two workers never
spend the same refresh token. Adapters call `freshConnectionToken` (`api/_lib/connect/freshToken.ts`): when the
access token has expired or has less than five minutes left, one worker takes a 30-second lease
(`app_social_connection_refresh_begin`, migration `20261112301600`), renews, and swaps only the Vault secret and
expiry (`app_social_connection_replace_token`, retried once); workers that find the lease held wait and then use
the renewed token. `invalid_grant` or HTTP 400 marks the profile `needs_reconnect` with "Consent was revoked or
has expired. Reconnect to keep using this account." A failed profile read at connect redirects with
`x_profile_failed` and stores nothing.

Revocation (same page, Step 6): `POST https://api.x.com/2/oauth2/revoke`, form field `token`, with the Basic
header for confidential clients; it "invalidates an access token or refresh token". Disconnect does not call it
in this round (not built); the person can also remove the app at x.com/settings/connected_apps.

### User identity discovery

After exchange, `GET https://api.x.com/2/users/me` with `Authorization: Bearer ACCESS_TOKEN`; no query or
request body. The response schema's `data.id` is the registry's external ID and `data.username` is its
`@username` display name. The published response schema is:

```json
{
  "data": { "id": "<string>", "name": "<string>", "username": "<string>" },
  "errors": [
    {
      "detail": "<string>", "resource_type": "<string>", "title": "<string>",
      "type": "https://api.x.com/2/problems/resource-not-found",
      "parameter": "<string>", "resource_id": "<string>", "status": 123, "value": "<string>"
    }
  ]
}
```

Only `data.id`, `data.username`, and the presence of `errors[]` are consumed. Any `errors[]` entry, a failed
request, or missing/invalid identity fails discovery; no provisional user-id placeholder is stored. A 200
can carry partial `errors[]`, so HTTP success alone is insufficient. The response's many optional user fields
are not read.

### App setup

Source: https://docs.x.com/x-api/getting-started/getting-access (read 2026-11-11)
- Sign up at console.x.com, accept the Developer Agreement and Policy, then create an App with "New App".
- Configure a Web App (confidential client), the exact callback, and the OAuth 2.0 scopes above.
- "Credentials are only displayed once." Regenerating them invalidates the old ones.
- Credit purchase requirements and callback setup are **NOT IN DOCS** on that page.

---

## 2. Create a post: POST /2/tweets

Source: https://docs.x.com/x-api/posts/create-post (read 2026-11-11)
Source: https://docs.x.com/x-api/posts/manage-tweets/quickstart (read 2026-11-11)

- `POST https://api.x.com/2/tweets`, `Content-Type: application/json`
- Auth: an OAuth 2.0 user token (scopes `tweet.write`, `users.read`, `tweet.read`) or an OAuth 1.0a user token.
- Body (`additionalProperties: false`):
  - `text`: required unless `media` is given. "At most 280 characters unless the account has X Premium."
  - `media.media_ids`: the schema allows 1 to 20 items, but the prose says "up to 4 photos, 1 animated GIF, or 1 video". **The docs contradict each other.** Use the prose limits.
  - `media.tagged_user_ids`: at most 10.
  - `reply.in_reply_to_tweet_id`, `poll.options` (2 to 4 options of 1 to 25 characters), `poll.duration_minutes` (5 to 10080).
  - `reply_settings`: `following`, `mentionedUsers`, `subscribers` or `verified`.
  - `quote_tweet_id` "Requires an Enterprise plan."
  - `edit_options.previous_post_id` edits an existing post.
  - Flags: `made_with_ai`, `paid_partnership`, `nullcast`, `for_super_followers_only`, `share_with_followers`.

Request (verbatim, from the quickstart):

```bash
curl -X POST "https://api.x.com/2/tweets" \
  -H "Authorization: Bearer $USER_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"text": "Hello from the X API!"}'
```

Response (verbatim, from the quickstart). The status is 201 per the reference schema:

```json
{
  "data": {
    "id": "1445880548472328192",
    "text": "Hello from the X API!"
  }
}
```

The reference schema names the edit-history field `data.edit_history_post_ids`, not `edit_history_tweet_ids`.
Read endpoints (lookup) still document `edit_history_tweet_ids`. **Field naming differs between pages.**

Post with an image: put the upload's `data.id` in `{"text": "...", "media": {"media_ids": ["<id>"]}}`.
That shape comes from the schema, not from a published example.

Error example (verbatim, from the create-post reference, 403):

```json
{
  "title": "Forbidden",
  "detail": "This user is not allowed to post a video longer than 20 minutes.",
  "type": "about:blank",
  "status": 403
}
```

---

## 3. Media upload (v2)

Source: https://docs.x.com/x-api/media/upload-media (read 2026-11-11)
Source: https://docs.x.com/x-api/media/quickstart/media-upload-chunked (read 2026-11-11)

### Single request (images)
- `POST https://api.x.com/2/media/upload`. Scope `media.write`.
- Content types: `multipart/form-data` (raw bytes in `media`) or `application/json` (base64 in `media`).
- Body (`additionalProperties: false`):
  - `media`: required
  - `media_category`: required; one of `tweet_image`, `tweet_video`, `tweet_gif`, `dm_image`, `dm_video`, `dm_gif`, `subtitles`
  - `additional_owners`: optional
- Post images: JPG, PNG, GIF or WEBP, up to 5 MB. For video, use the chunked flow.
- Response 200 schema fields: `data.id` (string, required, the value for `media.media_ids`), `data.media_key`, `data.expires_after_secs`, `data.size`, `data.image.{h,w,image_type}`, `data.processing_info.{state,progress_percent,check_after_secs}`.
- **The docs publish no example response** for this endpoint.

### Chunked (video, large GIF)
1. `POST /2/media/upload/initialize` with a JSON body containing `media_type` (e.g. `video/mp4`), `total_bytes` and `media_category` (`tweet_video` for posts, `amplify_video` for ads). It returns `data.id`, `data.media_key` and `data.expires_after_secs`.
2. `POST /2/media/upload/{id}/append` once per chunk, with the segment index starting at 0. Send chunks of 5 MB or less (the server maximum is 8 MB).
3. `POST /2/media/upload/{id}/finalize`. The response may include `processing_info.state`: `pending`, `in_progress`, `succeeded` or `failed`, plus `check_after_secs`.
4. `GET /2/media/upload?command=STATUS&media_id=...` until the state is `succeeded`. If there is no `processing_info`, the media is ready.

- Do **not** send `command=INIT`, `command=APPEND` or `command=FINALIZE` to `/2/media/upload`. That is the old protocol.
- Size limits: `tweet_image` 5 MB; `tweet_gif` 15 MB; `tweet_video` and `amplify_video` 20 min / 8 GB by default, or 125 min / 16 GB for Premium or verified users; `subtitles` 1 MB.

---

## 4. Pricing (pay-per-use)

Source: https://docs.x.com/x-api/getting-started/pricing (read 2026-11-11; the page shows no date)

- "pay-per-usage pricing with no subscriptions." You buy credits upfront and they are deducted per request. There is no contract or minimum.
- **Post: Create costs $0.015 per request.** Post create with URL costs $0.200 per request. Post create (summoned) costs $0.010 per request.
  - Gotcha: **a post containing a URL costs about 13 times more.** Real-estate posts with a listing link fall into the $0.200 tier.
  - The page does not map "Post: Create" to `POST /2/tweets` by name. Confirm in the Developer Console.
- Post read: $0.005 per resource. Owned reads: $0.001 per resource. Media Metadata: $0.005 per request.
- A media upload price is **NOT IN DOCS** (it is not listed).
- Pay-per-use is capped at 3 million post reads per billing cycle. You can set a spending limit. "Requests are blocked if your balance goes negative until you add credits."
- A free tier is **NOT IN DOCS** (none is described). New paying users can earn $20 in free credits after saving a card and making a first purchase.
- The HTTP status for an empty balance (e.g. 402) is **NOT IN DOCS**: the error page does not list 402. The `usage-capped` problem type exists, and 429 is documented as "rate limit or usage cap exceeded".

---

## 5. Rate limits (X API v2)

Source: https://docs.x.com/x-api/fundamentals/rate-limits (read 2026-11-11)

| Endpoint | Per user | Per app |
|---|---|---|
| POST /2/tweets | 100 / 15 min | 10,000 / 24 h |
| POST /2/media/upload | 500 / 15 min | 50,000 / 24 h |
| GET /2/media/upload (STATUS) | 1,000 / 15 min | 100,000 / 24 h |
| POST /2/media/upload/initialize, /:id/append, /:id/finalize | 1,875 / 15 min each | 180,000 / 24 h each |
| GET /2/users/me | 75 / 15 min | NOT IN DOCS |

- Headers: `x-rate-limit-limit`, `x-rate-limit-remaining`, `x-rate-limit-reset` (a Unix timestamp).
- When exceeded: 429 with error code 88, "Rate limit exceeded". Wait until `x-rate-limit-reset`, then back off exponentially.

## 6. Error format (X API v2)

Source: https://docs.x.com/x-api/fundamentals/response-codes-and-errors (read 2026-11-11)

- A single error is an object with `title`, `detail` and `type` (a problem URI), plus extra fields depending on the type. The create-post reference example above also carries `status`.
- Partial errors: a **200** response can carry both `data` and `errors[]`. Each entry has `resource_id`, `resource_type`, `title`, `detail` and `type`. Always check `errors` even on 200.
- Problem types: `about:blank`, `.../invalid-request`, `.../resource-not-found`, `.../not-authorized-for-resource`, `.../client-forbidden` ("app not enrolled or lacks access"), `.../usage-capped`, `.../rate-limit-exceeded` and the stream-rule types.
- Status codes: 200, 201, 204, 400, 401, 403, 404, 409, 429, 500, 502, 503, 504.
- The verbatim JSON on this page was not reproducible through the summariser, so see the 403 example in section 2.

---

## 7. X Ads API

### 7.1 Access requirements

Source: https://docs.x.com/x-ads-api/getting-started/step-by-step-guide (read 2026-11-11)
Source: https://docs.x.com/x-ads-api/getting-started/increasing-access (read 2026-11-11)
Source: https://docs.x.com/forms/ads-api-access (read 2026-11-11)
Source: https://docs.x.com/x-ads-api/fundamentals/making-authenticated-requests (read 2026-11-11)

- You need a developer account and App at console.x.com, then submit the **Ads API Access Form** once "for each of your developer app(s)". When you apply, you choose **Conversion Only** or **Standard Access**.
- Review time: **NOT IN DOCS** on the pages fetched. A search-result snippet mentioned "up to 3 business days", but the fetched form page did not show it.
- Form fields: **NOT IN DOCS** (the page mentions only the use case and app information).
- After approval, "you will need to regenerate any user access tokens."
- **Auth is OAuth 1.0a user context:** "All HTTP calls to the Ads API must include an Authorization request header (using OAuth 1.0a) over the HTTPS protocol." OAuth 2.0 for the Ads API is **NOT IN DOCS**, so the PKCE token from section 1 cannot be assumed to work.
- The current user must be "a X account with advertising capabilities" with access to the ads account. A specific role list is **NOT IN DOCS** on the pages read.
- Apps that applied before July 2023 may be capped at 5 user OAuth tokens. "X does not increase rate limits for any Ads API endpoint."

### 7.2 Version and base URL

Source: https://docs.x.com/x-ads-api/fundamentals/versioning (read 2026-11-11)

- **Current version: 12.0, path `/12/`, released 2022-10-27.** Deprecation and end-of-life are TBD. Version 11.0's are also TBD.
- Production base: `https://ads-api.x.com/12/`
- Sandbox base: `https://ads-api-sandbox.x.com/12/`
- The step-by-step guide's example still uses `/11/accounts`. The versioning page is authoritative: use 12.

### 7.3 Campaigns: POST accounts/:account_id/campaigns

Source: https://docs.x.com/x-ads-api/campaign-management/reference (read 2026-11-11)

- `POST https://ads-api.x.com/12/accounts/:account_id/campaigns`. Parameters are sent as query parameters, per the example.
- Required: `account_id` (path), `funding_instrument_id`, `name` (at most 255 characters).
- `daily_budget_amount_local_micro`: "required for most funding instrument types", and must be less than or equal to the total.
- `total_budget_amount_local_micro`: optional.
- `entity_status`: `ACTIVE`, `DRAFT` or `PAUSED`. **The default is `ACTIVE`, so always send `PAUSED` or `DRAFT`.**
- `budget_optimization`: `LINE_ITEM` (the only value and the default). `standard_delivery` is deprecated at campaign level.
- Limits: 200 active campaigns per account by default (an Account Manager can raise this to 8,000).
- **Money is in micros of the funding instrument's currency:** "For USD, $5.50 is represented as 5500000."

Example request (reconstructed field-for-field from the docs' parameter list):

```
POST https://ads-api.x.com/12/accounts/18ce54d4x5t/campaigns?funding_instrument_id=lygyi&name=demo&daily_budget_amount_local_micro=140000000&entity_status=PAUSED&budget_optimization=LINE_ITEM
```

Example response (reconstructed field-for-field from the docs' key tree; the key order may differ from the page):

```json
{
  "request": {
    "params": {
      "name": "demo",
      "budget_optimization": "LINE_ITEM",
      "daily_budget_amount_local_micro": 140000000,
      "funding_instrument_id": "lygyi",
      "entity_status": "PAUSED",
      "account_id": "18ce54d4x5t"
    }
  },
  "data": {
    "name": "demo",
    "budget_optimization": "LINE_ITEM",
    "reasons_not_servable": ["PAUSED_BY_ADVERTISER", "INCOMPLETE"],
    "servable": false,
    "purchase_order_number": null,
    "effective_status": "UNKNOWN",
    "daily_budget_amount_local_micro": 140000000,
    "funding_instrument_id": "lygyi",
    "duration_in_days": null,
    "standard_delivery": null,
    "total_budget_amount_local_micro": null,
    "id": "hwtbm",
    "entity_status": "PAUSED",
    "frequency_cap": null,
    "currency": "USD",
    "created_at": "2022-06-03T21:38:07Z",
    "updated_at": "2022-06-03T21:38:07Z",
    "deleted": false
  }
}
```

The PUT campaigns request (to change `entity_status`) was beyond the portion read: **NOT IN DOCS (portion not read today)**.

### 7.4 Line items: POST accounts/:account_id/line_items

Same source (read 2026-11-11).

- `POST https://ads-api.x.com/12/accounts/:account_id/line_items`
- Required: `campaign_id`; `objective` (`APP_ENGAGEMENTS`, `APP_INSTALLS`, `REACH`, `FOLLOWERS`, `ENGAGEMENTS`, `VIDEO_VIEWS`, `PREROLL_VIEWS` or `WEBSITE_CLICKS`); `placements` (e.g. `ALL_ON_TWITTER`); `product_type` (`MEDIA`, `PROMOTED_ACCOUNT` or `PROMOTED_TWEETS`). `start_time` and `end_time` are ISO 8601.
- `bid_strategy`: `AUTO`, `MAX` or `TARGET`. `bid_amount_local_micro` is required if the strategy is `MAX` or `TARGET`, and ignored if `AUTO`.
- `entity_status`: `ACTIVE`, `DRAFT` or `PAUSED`. The default is **NOT IN DOCS** in the portion read.
- `daily_budget_amount_local_micro`: optional at line-item level.
- Rules: all line items in a campaign share the same `product_type` and `objective`. Limits are 100 line items per campaign and 256 active across all campaigns.

Example request (reconstructed from the docs' parameter list):

```
POST https://ads-api.x.com/12/accounts/18ce54d4x5t/line_items?campaign_id=hwtq0&objective=ENGAGEMENTS&product_type=PROMOTED_TWEETS&placements=ALL_ON_TWITTER&bid_amount_local_micro=3210000&entity_status=PAUSED&daily_budget_amount_local_micro=1000000&start_time=2022-06-15
```

The example response's `data` fields, as the summariser listed them (marked "abridged", so the full object has more keys):
`id: ml5vs`, `campaign_id: hwtq0`, `objective: ENGAGEMENTS`, `goal: ENGAGEMENT`, `pay_by: ENGAGEMENT`,
`bid_strategy: MAX`, `bid_amount_local_micro: 3210000`, `daily_budget_amount_local_micro: 1000000`,
`start_time: 2022-06-15T00:00:00Z`, `standard_delivery: true`, `entity_status: PAUSED`, `currency: USD`,
`categories: []`, `created_at: 2022-06-03T23:47:20Z`, `updated_at: 2022-06-03T23:47:20Z`, `deleted: false`.

- `PUT https://ads-api.x.com/12/accounts/:account_id/line_items/:line_item_id` accepts `entity_status` `ACTIVE` or `PAUSED`.
  The published example changes only the bid: `PUT .../line_items/9cqi0?bid_amount_local_micro=140000`.
  **There is no published example that changes `entity_status`.**
- Promoting a post (promoted_tweets) and funding-instrument listing were not read today: **NOT IN DOCS (not read)**.

### 7.5 Stats: GET stats/accounts/:account_id

Source: https://docs.x.com/x-ads-api/analytics (read 2026-11-11)

- `GET https://ads-api.x.com/12/stats/accounts/:account_id` (synchronous)
- Required parameters:
  - `entity`: `ACCOUNT`, `CAMPAIGN`, `FUNDING_INSTRUMENT`, `LINE_ITEM`, `PROMOTED_ACCOUNT` or `PROMOTED_TWEET`
  - `entity_ids`: at most 20
  - `start_time`, `end_time`: ISO 8601, whole hours, end exclusive
  - `granularity`: `DAY`, `HOUR` or `TOTAL`
  - `placement`: one per request, `ALL_ON_TWITTER`, `SPOTLIGHT` or `TREND`
  - `metric_groups`: `BILLING`, `ENGAGEMENT`, `VIDEO`, `WEB_CONVERSION`, `MOBILE_CONVERSION` or `LIFE_TIME_VALUE_MOBILE_CONVERSION`
- **Synchronous queries cover at most 7 days.** Async jobs cover 90 days unsegmented or 45 days segmented.
- **With `DAY` granularity, start and end must align with midnight in the ad account's time zone.**
- Metrics:
  - `BILLING`: `billed_engagements` and `billed_charge_local_micro` (spend, in micros)
  - `ENGAGEMENT`: `impressions`, `engagements`, `clicks`, `likes`, `retweets`, `replies`, `follows`, `url_clicks`, etc.
- Freshness: metrics are final after 24 hours **except spend**. "`billed_charge_local_micro` is an estimate for up to 3 days" and billing can be processed for up to 14 days after the event.
- `null` means no activity (the Ads UI shows it as 0). Metrics are **arrays per time bucket** (e.g. `impressions: [1233]`).

Example request (reconstructed from the docs' parameter list):

```
GET https://ads-api.x.com/12/stats/accounts/18ce54d4x5t?entity=LINE_ITEM&entity_ids=8u94t&start_time=2026-05-19&end_time=2026-05-26&granularity=TOTAL&placement=ALL_ON_TWITTER&metric_groups=ENGAGEMENT
```

Example response (reconstructed field-for-field from the docs' key tree, which the summariser marked abridged):

```json
{
  "data_type": "stats",
  "time_series_length": 1,
  "data": [
    {
      "id": "8u94t",
      "id_data": [
        {
          "segment": null,
          "metrics": {
            "impressions": [1233],
            "likes": [1],
            "engagements": [58],
            "clicks": [58],
            "retweets": null,
            "replies": null,
            "follows": null
          }
        }
      ]
    }
  ],
  "request": {
    "params": {
      "start_time": "2026-05-19T07:00:00Z",
      "end_time": "2026-05-26T07:00:00Z",
      "entity": "LINE_ITEM",
      "entity_ids": ["8u94t"],
      "granularity": "TOTAL",
      "placement": "ALL_ON_TWITTER",
      "metric_groups": ["ENGAGEMENT"],
      "segmentation_type": null,
      "country": null,
      "platform": null
    }
  }
}
```

For Wassel's daily spend, impressions and clicks per campaign, use `entity=CAMPAIGN`, `granularity=DAY` and
`metric_groups=BILLING,ENGAGEMENT` (both are documented values), with start and end at midnight in the account's time zone.

### 7.6 Ads API rate limits

Source: https://docs.x.com/x-ads-api/fundamentals/rate-limiting (read 2026-11-11)

- Campaign-management writes (POST, PUT, DELETE): 450 per 1-minute window, shared across the category.
- Core entity reads: 10,000 per 15 minutes at ad account level. Synchronous analytics: 250 per 15 minutes.
- Headers: `x-rate-limit-*` at user level, and `x-account-rate-limit-limit`, `x-account-rate-limit-remaining` and `x-account-rate-limit-reset` at account level.

### 7.7 Ads API error format

Source: https://docs.x.com/x-ads-api/fundamentals/error-codes-and-responses (read 2026-11-11)

This is a **different shape from X API v2**. Verbatim example:

```json
{
  "errors": [
    {
      "parameter": "start_time",
      "details": "invalid date",
      "code": "INVALID_PARAMETER",
      "value": "",
      "message": "Expected time, got \"\" for start_time"
    }
  ],
  "request": {
    "params": {
      "account_id": "hkk5"
    }
  }
}
```

Selected codes:
- 400: `MISSING_PARAMETER`, `INVALID_PARAMETER`, `INVALID_FUNDING_INSTRUMENT`, `SPEND_EXCEEDS_BUDGET`, `TOO_MANY_CAMPAIGNS`, `TOO_MANY_LINE_ITEMS`
- 401: `UNAUTHORIZED_ACCESS`
- 403: `ACCOUNT_NOT_FOUND`, `UNAUTHORIZED_CLIENT_APPLICATION`, `READONLY_CLIENT_APPLICATION`, `FUNDING_INSTRUMENT_EXCEEDS_AVAILABLE_CREDIT_LIMIT`
- 404: `CAMPAIGN_NOT_FOUND`, `LINE_ITEM_NOT_FOUND`
- 429: `TOO_MANY_REQUESTS`
- 500: `INTERNAL_ERROR`
- 503: `SERVICE_UNAVAILABLE`, `OVER_CAPACITY`

Some errors return a non-JSON body (e.g. a 404 with HTML), so rely on the HTTP status.

### 7.8 Sandbox

Source: https://docs.x.com/x-ads-api/fundamentals/sandbox (read 2026-11-11)

- Host: `ads-api-sandbox.x.com`. "Campaigns created via the sandbox will not be served to users."
- Start with `POST accounts` to create a test advertiser account.
- Sandbox-only endpoints: `POST accounts`, `POST accounts/:account_id/features`, `POST accounts/:account_id/funding_instruments` and the matching DELETEs.
- Whether the sandbox requires Ads API approval: **NOT IN DOCS**.
- Whether analytics return data in the sandbox: **NOT IN DOCS**.

---

## 8. Gotchas for Wassel

1. **Two auth systems.** Posting uses an OAuth 2.0 PKCE user token. The Ads API documents **only OAuth 1.0a user context**. One X login does not cover both, so plan for two token types per connected account.
2. **Post price depends on content:** $0.015 per post, but **$0.200 for a post with a URL**. Credits are prepaid, and requests are blocked when the balance is negative.
3. **Ads `entity_status` defaults to `ACTIVE`** on campaigns. Always send `PAUSED` (or `DRAFT`).
4. **Money:** the Ads API uses integer micros of the funding instrument's currency (`*_local_micro`). X API v2 posting has no money fields.
5. Spend (`billed_charge_local_micro`) is an estimate for 3 days and can change for up to 14 days. Re-pull recent days.
6. Sync stats cover at most 7 days and 20 entity IDs, and DAY granularity needs midnight in the account's time zone.
7. Media limits contradict each other (the schema says 20 media IDs, the prose says 4 photos). The OAuth authorize host differs between pages (`x.com/i/oauth2/authorize` vs `api.x.com/2/oauth2/authorize`).
8. Error shapes differ: v2 uses `{title, detail, type[, status]}` and can return `errors[]` inside a 200. Ads uses `{errors:[{code,message,parameter}], request}`.
9. `quote_tweet_id` needs an Enterprise plan. Text is limited to 280 characters unless the account has X Premium.
10. The Ads API version is still 12 (from 2022). Some guides still show `/11/`.

---

## What Wassel must create and submit to test live

1. **An X developer account and App** at console.x.com (accept the Developer Agreement), configured as a Web App (confidential client) with Wassel's callback URL(s), and holding the OAuth 2.0 Client ID and Secret.
2. **Prepaid X API credits.** A saved payment card and a first credit purchase are needed. No free tier is documented, and there is no documented test mode for `POST /2/tweets`: every post is real and billed.
3. An X account (Wassel's or the customer's) that authorizes the app with `tweet.read tweet.write users.read media.write offline.access`.
4. For ads: an **Ads API Access Form** submission per app (choosing Standard Access for campaign management and analytics), then OAuth 1.0a user tokens regenerated after approval.
5. For live ads: an X ads account with a funding instrument (payment set up in X Ads) that the authorizing user can access.

**Is there a sandbox that works without a new account or app?** No. For organic posting there is
**no documented sandbox or test mode**. Posts go live and cost credits. For ads, the **Ads API sandbox**
(`ads-api-sandbox.x.com`) lets you create test accounts and funding instruments, and its campaigns never
serve. But it still needs an X developer App with OAuth 1.0a user tokens, and whether it needs Ads API
approval is **NOT IN DOCS**. Whether it returns analytics is also **NOT IN DOCS**.
