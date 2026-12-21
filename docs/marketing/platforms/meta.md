# Meta (Facebook / Instagram / Marketing API) — implementation spec

Status: reference spec for the code writer. Every item below was read from Meta's official
documentation on developers.facebook.com on **2026-11-11** (pages requested with `?locale=en_US`).
Each section lists its source URLs. **"NOT IN DOCS"** means the pages read did not say it:
do not guess. Ask for the value, or confirm it in the linked reference before you code against it.
Where two official pages disagree, both values are recorded as a **CONFLICT**.

Placeholders: `<V>` = the Graph API version (see §0). `{...}` / `<...>` = caller values.

---

## 0. Graph API version

| Item | Value | Source |
|---|---|---|
| Repo pin | `config/meta-ads.json` → `"graphVersion": "v26.0"`. `api/_lib/meta/transport.test.ts` uses `https://graph.facebook.com/v26.0/...`. `api/_lib/meta/transport.ts` guards on origin `https://graph.facebook.com`. | repo, read 2026-11-11 |
| Latest version, per the changelog text | The changelog says the latest Graph API version is **`v27.0`**. | https://developers.facebook.com/docs/graph-api/changelog?locale=en_US (read 2026-11-11) |
| Versions table on the same page | Starts at **v26.0**: introduced July 29, 2026, available until "TBD". v25.0: Feb 18, 2026 → Jul 29, 2028. v24.0: Oct 8, 2025 → Feb 18, 2028. v23.0: May 29, 2025 → Oct 8, 2027. The table has **no v27.0 row**. | same |
| Version in doc examples | Every current example read today uses **`v27.0`** (Login, Pages, IG, Marketing API). | all pages below |

**CONFLICT.** The changelog prose says v27.0, but the versions table stops at v26.0 and gives no
release or sunset date for v27.0. The repo's v26.0 is listed and supported ("TBD" sunset).
Do not change `graphVersion` without an explicit decision. Read the version from config, never hard-code it.
Error **2635** = "deprecated API version" (Marketing API).

---

## 1. Facebook Login for Business (FLfB)

Sources (read 2026-11-11):
- https://developers.facebook.com/docs/facebook-login/facebook-login-for-business?locale=en_US
- https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow?locale=en_US
- https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived?locale=en_US
- https://developers.facebook.com/docs/graph-api/guides/error-handling?locale=en_US

### 1.1 Configurations (`config_id`)
- Create a **configuration** in the App Dashboard. It stores the token type, assets and permissions. Meta then issues a **Configuration ID**.
- FLfB passes `config_id` **in place of `scope`**.
  - For system-user-token configs: do not use `scope`.
  - For user-token configs: `scope` may still be included, but this is **not recommended**.
- Every permission requested at login must be granted, or the app receives **no** permissions.
- `email` / `public_profile` cannot be requested alone.

### 1.2 Token types

| Type | Tied to | Expiry | Grant | Use |
|---|---|---|---|---|
| User access token | The person's FB account. Access follows that user's current permissions. | Short-lived. Exchange for long-lived (§1.5). | Implicit by default. Authorization code allowed. | Real-time, user-initiated actions |
| **Business Integration System User access token** | The **client's business portfolio**. Access is explicitly delegated to the assets the client selects. | "defaults to never expiring" | **Authorization code only** | Automated server-to-server work |

System-user-token configs: the user must log in **through a business portfolio**, and login can be
requested **only from web surfaces**. The JS SDK must pass `response_type: 'code'` and
`override_default_response_type: true`.

### 1.3 Authorize URL (manual flow)

```
https://www.facebook.com/<V>/dialog/oauth?client_id={app-id}&redirect_uri={redirect-uri}&state={state-param}&config_id={config-id}&response_type=code
```

| Param | Req | Notes |
|---|---|---|
| `client_id` | yes | App ID |
| `redirect_uri` | yes | Must exactly match the value used again in the code exchange |
| `state` | yes | App-generated value that maintains state and prevents CSRF. Verify it on return. |
| `config_id` | FLfB | Replaces `scope` |
| `response_type` | opt | `code` (default, returned as a URL query param), `token` (URL fragment), `code%20token` (fragment, both). **Use `code`.** |
| `granted_scopes` | opt | Returns the granted permissions |
| `scope` | opt | Comma- or space-separated. Not recommended with FLfB. |

User cancels: the browser is redirected to
`{redirect_uri}?error_reason=user_denied&error=access_denied&error_description=Permissions+error.`

### 1.4 Code → token (server only)

```
GET https://graph.facebook.com/<V>/oauth/access_token
    ?client_id={app-id}&redirect_uri={redirect-uri}&client_secret={app-secret}&code={code}
```
Success: `{ "access_token": "...", "token_type": "...", "expires_in": <seconds> }`. Failure: an error object (§1.7).
The system-user-token example in the FLfB doc **omits `redirect_uri`**:
`GET /<V>/oauth/access_token?client_id=<APP_ID>&client_secret=<APP_SECRET>&code=<CODE>`.

After the exchange (system-user token):
- `GET /<V>/me?fields=client_business_id&access_token=<BISU_TOKEN>` returns the client business ID.
- `POST /<V>/<CLIENT_BUSINESS_ID>/system_user_access_tokens?appsecret_proof=...&access_token=...&system_user_id=...&fetch_only=true` fetches or generates system-user tokens.

### 1.5 Long-lived user token (server only; the call includes the app secret)

```
GET https://graph.facebook.com/<V>/oauth/access_token
    ?grant_type=fb_exchange_token&client_id={app-id}&client_secret={app-secret}&fb_exchange_token={short-lived-user-token}
```
Response: `{ "access_token": "<new>", "token_type": "bearer", "expires_in": <seconds> }`.
- Lifetime: "generally lasts about 60 days".
- An expired token cannot be exchanged; the user must log in again.
- Do not share one long-lived token across several web clients.
- **Long-lived Page token**: call `GET /{app-scoped-user-id}/accounts` with the long-lived user token. Each Page in `data[]` includes an `access_token` with **no expiration date**. It is invalidated only under certain conditions. The user must have a role on the Page.

### 1.6 Debug token

```
GET https://graph.facebook.com/debug_token?input_token={token-to-inspect}&access_token={app-token-or-admin-token}
```
```json
{ "data": { "app_id": 138483919580948, "type": "USER", "application": "Social Cafe",
  "expires_at": 1352419328, "is_valid": true, "issued_at": 1347235328,
  "metadata": { "sso": "iphone-safari" }, "scopes": ["email", "publish_actions"], "user_id": "1207059" } }
```
Use it to verify `app_id` = ours, `is_valid`, `scopes` ⊇ required, and `expires_at`.
Other `type` values: NOT IN DOCS (page read).

### 1.7 Error shape and token errors

```json
{ "error": { "message": "...", "type": "OAuthException", "code": 190, "error_subcode": 463,
  "error_user_title": "...", "error_user_msg": "...", "fbtrace_id": "..." } }
```

| Code | Meaning | Action |
|---|---|---|
| 190 | Access token expired or invalid | Re-auth |
| 190/458 | App not installed | Re-auth |
| 190/459, 464 | User checkpointed / unconfirmed | User must log in on facebook.com |
| 190/460 | Password changed | Re-auth |
| 190/463 | Expired | Refresh or re-auth |
| 190/467 | Invalid token | Re-auth |
| 190/492 | Invalid session: the Page token's user lacks a Page role | Re-auth with the correct user |
| 102 | Session | Re-auth |
| 10, 200–299 | Permission missing or removed | Ask for the permission again |
| 1, 2 | Unknown / service | Retry with backoff |
| 4, 17, 341 | Throttled | Back off (§6.9) |
| 368 | Blocked for a policy violation | Wait; do not retry immediately |
| 506 | Duplicate post | Change the content |
| 1609005 | Error posting link | Check the URL |

Login also requires `appsecret_proof` where the app enables it: **HMAC-SHA256(access_token, key = app_secret)**, hex
(source: the system-user token page, §7).

---

## 2. Permissions

Sources (read 2026-11-11):
- https://developers.facebook.com/docs/permissions?locale=en_US
- https://developers.facebook.com/docs/graph-api/overview/access-levels?locale=en_US
- https://developers.facebook.com/docs/marketing-api/get-started/authorization?locale=en_US

| Permission | Allows | Dependencies (per docs) | App Review: what to show |
|---|---|---|---|
| `pages_show_list` | List the Pages a person manages; confirm they manage a Page | none | Login flow, and Pages connecting to the app |
| `pages_read_engagement` | Read Page content and metadata; Wassel uses it to read and pair the chosen Page and linked Instagram account, not to read Page-post insights | pages_show_list | Page and linked Instagram account pairing |
| `read_insights` | Read Page and Page-post Insights with a Page token from a person who can perform ANALYZE | pages_read_engagement | Organic Page post results on `/m/social/results` (spec section below). Asked for only while Facebook post results are offered (`metaFacebookPostResultsEnabled`); not in today's login configuration or App Review draft |
| `pages_manage_posts` | Create, edit and delete Page posts, photos and videos | pages_read_engagement, pages_show_list | Create, edit and delete a post, then show it on the Page |
| `pages_manage_ads` | Manage ads tied to a Page, including click-to-Messenger, IG Direct and WhatsApp | pages_show_list | Ad creation and the resulting ads |
| `instagram_basic` | Read IG professional account profile info and media | **pages_read_user_content**, pages_show_list | Profile fields used; login flow including IG account selection |
| `instagram_content_publish` | Create and publish organic feed photo and video posts | instagram_basic, pages_read_engagement, pages_show_list | Publishing a photo post |
| `instagram_manage_insights` | Insights for the IG account linked to a Page; read other business profiles' info and media | instagram_basic, pages_read_engagement, pages_show_list | Insights shown in the app |
| `business_management` | Read and write via the Business Manager API (manage assets such as ad accounts; claim ad accounts) | pages_read_engagement, pages_show_list | Login flow plus ads data in the app |
| `ads_management` | Read and manage ad accounts the owner granted: create campaigns, manage ads, fetch metrics | pages_read_engagement, pages_show_list | Login flow plus impressions, conversions, spend, clicks and reach in the app |
| `ads_read` | Ads Insights API reports for accessible ad accounts; also server-side events API | none | Login flow plus performance data |
| `leads_retrieval` | Retrieve lead-form data (including for CRMs) | **Ads Management Standard Access**, ads_management, ads_read, business_management, pages_manage_ads, pages_read_engagement, pages_show_list | NOT IN DOCS (linked App Review page) |

Other permissions the endpoint docs require (not on the list above, but needed):
- `publish_video`: video posts per the Pages posts guide. **CONFLICT:** the Page videos reference lists only `pages_manage_posts`, `pages_read_engagement` and `pages_show_list`.
- `pages_manage_metadata`: Page tokens via the getting-started guide, and `client_pages`.
- `pages_manage_engagement` and `pages_read_user_engagement`: the Pages posts guide.

Access levels:
- **Standard Access**: permissions can be requested only from users **who have a role on the app**. Business apps get Standard Access automatically.
- **Advanced Access**: permissions can be requested from **any** user. It requires **App Review per permission** plus **Business Verification** ("required for all apps making requests for Advanced Access").
- FLfB: Advanced Access is required to serve businesses you don't own or manage, and Advanced Access to `public_profile` is required before going live.
- Marketing API tier: "Standard Access" is now named **"Limited Access"** and "Advanced Access" **"Full Access"**.
  - Limited is the default and is "For development only. Not for production apps running for live advertisers."
  - Upgrade to Full requires **≥500 Marketing API calls in the last 15 days** and **<15% error rate over the last 500 calls**, then App Review.
  - "Calls on ANY access level are against production data."
- A permission unused for 90 days must be granted again. The annual Data Use Checkup may apply.
- Request only the permissions the app needs: unneeded permissions are a common rejection reason.

---

## 3. Account discovery

Sources (read 2026-11-11):
- https://developers.facebook.com/docs/pages-api/getting-started?locale=en_US
- https://developers.facebook.com/docs/graph-api/reference/page?locale=en_US
- https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/get-started?locale=en_US

**List Pages and Page tokens:**
```
GET /<V>/me/accounts          (or /{user-id}/accounts)   with the user access token
```
```json
{ "data": [ { "access_token": "page_access_token", "category": "Internet Company",
  "category_list": [ { "id": "2256", "name": "Internet Company" } ],
  "name": "Name of this Page", "id": "page_id",
  "tasks": ["ANALYZE", "ADVERTISE", "MODERATE", "CREATE_CONTENT"] } ] }
```
- The Page `access_token` is short-lived if the user token was short-lived, and does not expire if obtained with a long-lived user token (§1.5).
- Permissions per the getting-started page: `pages_manage_metadata`, `pages_manage_posts`, `pages_manage_read_engagement` (sic), `pages_show_list`.
- Check `tasks` before offering publish (`CREATE_CONTENT`) or ads (`ADVERTISE`).

**Page → Instagram account:**
```
GET /<V>/{page-id}?fields=instagram_business_account{id,username}
→ { "instagram_business_account": { "id": "17841405822304914", "username": "documented.page" }, "id": "134895793791914" }
```
- Since Meta's approval of 19 December 2026 the app reads the linked account's `username` in the same call (Graph field expansion,
  `instagram_basic`) and names the account by it. Without a usable username it keeps "Instagram business account <id>". Not yet seen live.
- `instagram_business_account` is the IG account linked to the Page during the Instagram business conversion flow.
- `connected_instagram_account` is the IG account connected via Page settings.
- Reading `instagram_business_account` "requires a User access token from a User who is able to perform appropriate tasks on the Page."
- Permissions for the IG get-started flow: `instagram_basic`, `pages_show_list`.
- The IG account must be **Business or Creator** (consumer accounts are not accessible) and connected to a Facebook Page.
- Stories publishing is limited to **business** accounts.
- Whether `me/accounts?fields=...,instagram_business_account` works in one call: NOT IN DOCS (pages read). Use the two-call form above.

### 3.1 Business portfolios and ad accounts (added 2026-11-13 for B7)

Sources (read **2026-11-13**; the `.md` pages are Meta's own Markdown copies of the reference, listed in
https://developers.facebook.com/documentation/ads-commerce/marketing-api/reference/llms.txt):
- https://developers.facebook.com/docs/facebook-login/facebook-login-for-business?locale=en_US
- https://developers.facebook.com/docs/graph-api/reference/user/businesses/?locale=en_US
- https://developers.facebook.com/documentation/ads-commerce/marketing-api/reference/business/owned_ad_accounts.md
- https://developers.facebook.com/documentation/ads-commerce/marketing-api/reference/business/client_ad_accounts.md
- https://developers.facebook.com/documentation/ads-commerce/marketing-api/reference/ad-account.md
- https://developers.facebook.com/docs/marketing-api/reference/ad-account?locale=en_US
- https://developers.facebook.com/docs/marketing-api/business-asset-management/guides/ad-accounts?locale=en_US
- https://developers.facebook.com/docs/graph-api/results?locale=en_US (paging)
- https://developers.facebook.com/documentation/ads-commerce/marketing-api/reference/business.md (Business node; read 2026-11-13)

**Status in Wassel: built to the published spec, not observed live.** No Meta app, configuration or client
portfolio exists for Wassel yet (§8, "What Wassel must create"), so none of these calls has been made.

**Client business of a system-user token** (FLfB, v27.0 example):
```
GET /<V>/me?fields=client_business_id     (Authorization: the business integration system user token)
→ { "client_business_id": "<CLIENT_BUSINESS_ID>", "id": "<APP_SCOPED_ID>" }
```
- The token's access "is explicitly delegated at the time of authorization": only the assets the client
  designated in the login dialog are reachable.

**The portfolio's name** (Business node reference, v25.0 example):
```
GET /<V>/{business-id}?fields=id,name
→ { "id": "<numeric string>", "name": "<string>" }
```
- "Represents a business on Facebook." Fields used: `id` ("The business account ID", default) and `name` ("The name of
  the business", default). Reading errors: 100, 190, 200, 368, 80004, 2500.
- Wassel reads it only for the `client_business_id` Meta just returned; `permitsMetaDiscovery` allows the node read
  and the two ad-account edges only for portfolio ids Meta named at this login (release F2).

**A person's businesses** (user token; used only when the configuration issues user tokens and no
`client_business_id` comes back):
```
GET /<V>/{user-id}/businesses             (Wassel calls /me/businesses)
→ { "data": [ <Business> … ], "paging": { … } }
```
- "This endpoint doesn't have any parameters" (other than the usual `fields`). Each Business node adds
  `permitted_roles` (list<string>, "Roles the user has on the business").
- Business fields used: `id` (numeric string, "The business account ID") and `name` ("The name of the business").
- Errors: 100, 104, 110 (invalid user id), 190, 200 (permissions), 368, 459, 2500, 2635.
- The reference names no permission. `business_management` is the documented permission for reading
  Business Manager data (§2).

**Ad accounts a business owns:**
```
GET /<V>/{business-id}/owned_ad_accounts
→ { "data": [ <AdAccount> … ], "paging": { … }, "summary": { "total_count": <int32> } }
```
- Parameter: `search_query` (string). Wassel does not send it.
- Errors: 100, 80004 (too many calls to this ad account; back off), 190, 368, 200, 104, 2635, 2500.
- **CONFLICT:** the Markdown reference above documents reading; the older HTML page
  (`/docs/graph-api/reference/business/owned_ad_accounts/`) says reading is not supported. The
  business-asset-management guide documents `curl -G … /<BUSINESS_ID>/owned_ad_accounts` and says it
  "returns all ad accounts owned by the business". Wassel follows the reference and the guide.

**Ad accounts a business can use as a client asset** (another business owns them and shared them):
```
GET /<V>/{business-id}/client_ad_accounts
→ { "data": [ <AdAccount + permitted_tasks> … ], "paging": { … }, "summary": { "total_count": <int32> } }
```
- "This business can access all these client-owned ad accounts." Each node adds `permitted_tasks`
  (list<string>, "Tasks that are assignable to this ad account").
- Parameter: `search_query`. Errors: 190, 200, 368, 100, 80004, 104, 2500.
- Creating (POST) is "temporarily" limited to apps that called it in the last 30 days; Wassel never posts here.

**Ad account fields Wassel reads** (from the AdAccount reference):

| Field | Type | Meaning |
|---|---|---|
| `id` | string | "The string `act_{ad_account_id}`." |
| `account_id` | numeric string | "The ID of the Ad Account." |
| `name` | string | "Name of the account. If not set, the name of the first admin visible to the user will be returned." |
| `account_status` | unsigned int32 | 1 ACTIVE, 2 DISABLED, 3 UNSETTLED, 7 PENDING_RISK_REVIEW, 8 PENDING_SETTLEMENT, 9 IN_GRACE_PERIOD, 100 PENDING_CLOSURE, 101 CLOSED, 201 ANY_ACTIVE, 202 ANY_CLOSED |
| `currency` | string | "The currency used for the account, based on the corresponding value in the account settings." ISO 4217. |
| `funding_source` | numeric string | "ID of the payment method. If the account does not have a payment method it will still be possible to create ads but these ads will get no delivery. Not available if the account is disabled." |

- Not read by B7: `funding_source_details` (needs the `MANAGE` task on that account; B23 reads it),
  `business`, `disable_reason`, `spend_cap`, `user_tasks` (undocumented: its description is just "user_tasks").
- Wassel offers only `account_status = 1` (ACTIVE) for campaigns; every other value is shown with its
  reason and cannot be chosen. A missing `funding_source` is shown as "no payment method yet": the account can
  be chosen, but Meta will not deliver until one is added (B23).

**Paging** (Graph API results guide): cursor-based `paging.cursors.before` / `paging.cursors.after`, plus
`paging.next` and `paging.previous`. "If not included, this is the last page of data." A page can be empty
and still carry `next`, so "Stop paging when the `next` link no longer appears." `limit` is "the maximum number
of objects that may be returned". Wassel never follows the `next` URL itself: it repeats its own request with
`after=<paging.cursors.after>` while `next` is present, at most 5 pages of `limit=100` per edge.

**Not in the docs read, so not used:**
- `GET /me/adaccounts` / `/{user-id}/adaccounts`: the User reference lists no `adaccounts` edge, and both
  `…/reference/user/adaccounts` pages answer 404 (checked 2026-11-13).
- `GET /{system-user-id}/assigned_ad_accounts`: the system-user reference lists no such edge (404).
- Whether `/me/businesses` answers for a business integration system user token: NOT IN DOCS. Wassel asks
  `client_business_id` first and uses `/me/businesses` only when that is absent.


---

## 4. Instagram Content Publishing (Facebook Login for Business variant)

Sources (read 2026-11-11):
- https://developers.facebook.com/docs/instagram-platform/content-publishing?locale=en_US
- https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media?locale=en_US
- https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-container?locale=en_US
- https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/content_publishing_limit?locale=en_US
- https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-media?locale=en_US
- https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/error-codes?locale=en_US

### 4.1 Variants (pick ONE; Wassel uses Facebook Login → graph.facebook.com)

| Variant | Token | Host | Permissions |
|---|---|---|---|
| Unified Login | Business Integration System User token | graph.facebook.com (+ rupload.facebook.com) | instagram_basic, instagram_content_publish |
| Facebook Login | **Facebook User or Page token** | graph.facebook.com (+ rupload.facebook.com) | instagram_basic, instagram_content_publish, pages_read_engagement; **plus ads_management or ads_read** if the user's Page role came via Business Manager |
| Instagram Login | IG User token | graph.instagram.com | instagram_business_basic, instagram_business_content_publish |

Prerequisites:
- The user needs the `MANAGE` or `CREATE_CONTENT` task on the linked Page.
- **Page Publishing Authorization (PPA)** must be completed if the Page requires it, and 2FA if the Page requires it.
- Media must be on a **publicly reachable URL** when Meta fetches it. Use US-ASCII URLs.
- Only **JPEG** images are supported (no MPO or JPS). Shopping tags and filters are not supported.

### 4.2 Create a container: `POST /<V>/{ig-user-id}/media`

| Param | Applies to | Req | Notes |
|---|---|---|---|
| `image_url` | image, image story | yes (images) | Public URL |
| `video_url` | video, Reels, video story | yes (video) | Public URL |
| `media_type` | — | yes for these | `REELS`, `STORIES`, `CAROUSEL` (`VIDEO` also listed). Omit for a single image. |
| `caption` | image, video, carousel parent | no | ≤2200 chars, ≤30 hashtags, ≤20 @mentions. **Not on carousel items.** |
| `is_carousel_item` | image, video child | no | `true` for carousel children |
| `children` | CAROUSEL | yes | Container IDs, **up to 20** (comma-separated string in the example) |
| `share_to_feed` | REELS | no | `true` = Feed + Reels tabs; `false` = Reels only |
| `cover_url` | REELS | no | Overrides `thumb_offset` |
| `thumb_offset` | video, REELS | no | ms, default 0 |
| `alt_text` | image | no | ≤1000 chars. Not for Reels or Stories. |
| `collaborators` | feed image, Reels, carousel | no | ≤3 usernames. Not for Stories. |
| `location_id` | image, video, Reels | no | Page ID with location. Not on carousel items. |
| `user_tags` | image, video, story | when tagging | `[{username, x, y}]`; x,y in 0–1 (required for images) |
| `upload_type` | video, Reels, carousel, story | no | `resumable` → rupload flow |
| `audio_name`, `trial_params`, `is_ai_generated`, `product_tags`, `branded_content_sponsor_ids`, `is_paid_partnership`, `poll_attachment`, `is_comment_prompt_used` | see reference | no | `is_ai_generated` goes on the carousel **parent only**; setting it on children errors |

Requests and responses (example structure from the docs):
```http
POST https://graph.facebook.com/<V>/{ig-user-id}/media
{ "image_url": "https://www.example.com/images/bronz-fonz.jpg", "caption": "..." }
→ { "id": "<IG_CONTAINER_ID>" }

# Reel
{ "media_type": "REELS", "video_url": "https://www.example.com/videos/bronz-fonz.mp4", "caption": "...", "share_to_feed": true }
→ { "id": "<IG_CONTAINER_ID>" }

# Carousel: 1) one container per item with is_carousel_item=true (no caption)  2) parent:
{ "caption": "Fruit%20candies", "media_type": "CAROUSEL",
  "children": "<IG_CONTAINER_ID_1>,<IG_CONTAINER_ID_2>,<IG_CONTAINER_ID_3>" }
→ { "id": "<IG_CAROUSEL_CONTAINER_ID>" }

# Story
{ "media_type": "STORIES", "image_url": "..." }   (or video_url)
```
- Resumable sessions return `id` plus `uri`. Upload with
  `POST https://rupload.facebook.com/ig-api-upload/<IG_MEDIA_CONTAINER_ID>`, headers `Authorization: OAuth <TOKEN>`, `offset: 0`, and `file_size` (local file) or `file_url` (hosted).
  - Success: `{ "success": true, "message": "Upload successful." }`
  - Failure: a `debug_info` object (`retriable`, `type: "ProcessingFailedError"`, `message`).

### 4.3 Container status: `GET /<V>/{container-id}?fields=status_code`
```json
{ "status_code": "FINISHED", "id": "17889615691921648" }
```

| status_code | Meaning |
|---|---|
| `IN_PROGRESS` | Still processing |
| `FINISHED` | Ready to publish |
| `PUBLISHED` | Already published |
| `ERROR` | Failed. The `status` field holds an error subcode. |
| `EXPIRED` | Not published within 24 h |

- Poll **once per minute for at most 5 minutes**.
- Video is asynchronous: publish only on `FINISHED`.
- Also available: `copyright_check_status` → `{ matches_found, status: completed|error|in_progress|not_started }`.

### 4.4 Publish: `POST /<V>/{ig-user-id}/media_publish`
```json
{ "creation_id": "<IG_CONTAINER_ID>" }   →   { "id": "<IG_MEDIA_ID>" }
```

### 4.5 Limits
- `GET /<V>/{ig-user-id}/content_publishing_limit?fields=quota_usage,config` (optional `since` = Unix timestamp ≤24 h old):
  ```json
  { "data": [ { "quota_usage": 2, "config": { "quota_total": 50, "quota_duration": 86400 } } ] }
  ```
  Only `quota_usage` is returned by default.
- **CONFLICT:** the content-publishing guide says **100** API-published posts per rolling 24 h (a carousel counts as 1; enforced on `media_publish`), but its carousel section and the limit reference say **50**.
  **Code must read `config.quota_total` at runtime, not hard-code it.** Meta recommends enforcing the limit in-app (especially for scheduled posts).
- **400 containers** per account per rolling 24 h. Containers **expire after 24 h**.
- Carousel: up to **20** items in the reference.
  **CONFLICT:** error 2207028 says "2 to 10". All carousel images are cropped to the **first image's** aspect ratio (default 1:1). Reels cannot be in carousels.
- Image: JPEG, ≤8 MB, aspect ratio 4:5 to 1.91:1, width 320–1440 px.
- Reels: 3 s–15 min, ≤300 MB.
- Story video: 3–60 s, ≤100 MB. Stories expire after 24 h; link, poll and location stickers are not supported.

### 4.6 Permalink and lookup
```
GET /<V>/{ig-media-id}?fields=id,permalink,media_type,media_product_type,media_url,timestamp,caption,shortcode
```
- `permalink` = "Permanent URL to the media".
- `media_type` ∈ `IMAGE | VIDEO | CAROUSEL_ALBUM`. Reels return `VIDEO`, so use `media_product_type` ∈ `AD | FEED | STORY | REELS` (Facebook Login only).
- `media_url` may be omitted for some videos.
- Permissions (FB Login): `instagram_basic`, `pages_read_engagement` (+ ads_management or ads_read via BM role).

### 4.7 Publishing error codes (HTTP 400 unless noted; code / subcode)

| code | subcode | Meaning | Action |
|---|---|---|---|
| -2 | 2207003 | Media download timed out | Retry |
| -2 | 2207020 | Media expired | New container |
| -1 | 2207001 | IG server error | Retry |
| -1 | 2207032 | Container creation failed | Retry |
| -1 | 2207053 | Unknown upload error (video) | New container |
| 1 | 2207057 | thumb_offset out of range | Fix offset |
| 4 | 2207051 | Activity restricted / spam | Stop; user appeal |
| **9** | **2207042** | **Daily publishing limit reached** | Retry next day |
| 24 | 2207006 | Media not found (permission or token) | New container |
| 24 | 2207008 | Container ID missing or expired | Retry 1–2× after 30 s–2 min, then a new container |
| 25 | 2207050 | IG account restricted | User resolves in the IG app |
| 100 | 2207023 | Unknown media type | — |
| 100 | 2207028 | Carousel item count invalid | — |
| 100 | 2207040 | Too many @tags (>20) | — |
| 100 | 2207035/36/37 | Product tag errors | — |
| 352 | 2207026 | Unsupported video format | Use MOV or MP4 |
| 9004 | 2207052 | Media URL not fetchable | Fix the public URL |
| **9007** | **2207027** | **Media not ready** | Wait for `FINISHED` |
| 36000 | 2207004 | Image >8 MiB | — |
| 36001 | 2207005 | Unsupported image format | — |
| 36003 | 2207009 | Aspect ratio out of range | — |
| 36004 | 2207010 | Caption too long | — |
| 403 / 200 | — | App lacks ads_management for the target | — |

Partnership-label errors are returned as `INSTAGRAM_PLATFORM_API__PERMISSION` / `__INVALID_PARAM`.

---

## 5. Facebook Page posts

Sources (read 2026-11-11):
- https://developers.facebook.com/docs/pages-api/posts?locale=en_US
- https://developers.facebook.com/docs/graph-api/reference/page/photos?locale=en_US
- https://developers.facebook.com/docs/graph-api/reference/page/videos?locale=en_US
- https://developers.facebook.com/docs/video-api/guides/publishing?locale=en_US

Common requirements:
- A **Page access token** from a person who can perform `CREATE_CONTENT` on the Page.
- The posts guide also lists the `MANAGE` and `MODERATE` tasks, plus `pages_manage_engagement`, `pages_manage_posts`, `pages_read_engagement` and `pages_read_user_engagement` (and `publish_video` for video).
- An app can update only the posts it created: `POST /{page_post_id}` → `{ "success": true }`.
- Delete: `DELETE /{page_post_id}` → `{ "success": true }`.

### 5.1 `POST /<V>/{page-id}/feed`

| Param | Notes |
|---|---|
| `message` | Post text |
| `link` | URL for a link post |
| `published` | `true` (default) / `false` |
| `scheduled_publish_time` | Required if `published=false`. Unix seconds, ISO 8601, or a strtotime string. Must be **10 min–30 days** ahead. |
| `targeting.geo_locations` / `feed_targeting.geo_locations` | Optional audience restriction. Don't combine a country with a region inside it. |

```json
{ "message": "your_message_text", "link": "your_url" }   →   { "id": "page_post_id" }
```

### 5.2 `POST /<V>/{page-id}/photos`

| Param | Notes |
|---|---|
| `url` | Public photo URL, **or** a file attachment (multipart; historically `source`) |
| `caption` | Description (use this, not `message`, which is deprecated) |
| `published` | Default `true` |
| `no_story` | `true` suppresses the feed story |
| `temporary` | Needs `published=false`; no schedule |
| `scheduled_publish_time` | Unix timestamp (Pages only) |

Permissions: pages_read_engagement, pages_manage_posts, pages_show_list.
→ `{ "id": "photo_id", "post_id": "page_post_id" }`

Multi-photo post: NOT IN DOCS (pages read).

### 5.3 `POST /<V>/{page-id}/videos`

| Param | Notes |
|---|---|
| `file_url` | Accessible video URL. Cannot be combined with `upload_phase`. |
| `source` | Multipart video file |
| `fbuploader_video_file_chunk` | Handle from the Resumable Upload API (below) |
| `title`, `description` | Optional text. Required status NOT IN DOCS. |
| `published` | Default `true` |
| `scheduled_publish_time` | **10 min–6 months** ahead |
| `upload_phase` | `start` / `transfer` / `finish` / `cancel` (legacy chunked upload) |

- Host: the Video API guide example uses **`https://graph-video.facebook.com/<V>/<PAGE_ID>/videos`**. The reference page does not name a host.
- Response: `{ "id": "<VIDEO_ID>" }`. Error 382 means the file is too small.
- Max size and length: NOT IN DOCS (pages read).
- Resumable upload:
  1. `POST /<V>/<APP_ID>/uploads?file_name=&file_length=&file_type=video/mp4&access_token=<USER_TOKEN>` → `{ "id": "upload:<SESSION>" }`
  2. `POST /<V>/upload:<SESSION>` with headers `Authorization: OAuth <USER_TOKEN>`, `file_offset: 0`, body = bytes → `{ "h": "<HANDLE>" }`
  3. To resume: `GET /<V>/upload:<SESSION>` → `{ "file_offset": ... }`

---

## Insights (organic posts)

Official sources, **read 2026-11-16**:
- Page/Post Insights reference: https://developers.facebook.com/docs/graph-api/reference/v26.0/insights
- Post Insights endpoint: https://developers.facebook.com/docs/graph-api/reference/post/insights
- Page Insights guide: https://developers.facebook.com/docs/platforminsights/page
- Instagram media Insights (updated 11/09/2026): https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights
- Graph v26 changelog: https://developers.facebook.com/docs/graph-api/changelog/version26.0

Wassel stays on **`v26.0`** (`config/meta-ads.json`), even where the current documentation examples show a newer version. The implementation in `api/_lib/social/metaPostResults.ts` is against these published documents and synthetic response fixtures, **not observed live**.

### Requests and response shapes

For a Facebook Page post:

```http
GET https://graph.facebook.com/v26.0/{page-post-id}/insights?metric=post_media_view,post_total_media_view_unique,post_reactions_by_type_total,post_clicks&period=lifetime
Authorization: Bearer <page-access-token>
```

For Instagram FEED, carousel and REELS media, use the same host, version and `period=lifetime` on `/{ig-media-id}/insights`, with `metric=views,reach,likes,comments,saved,shares,total_interactions`. For STORY media the metric list is `views,reach,shares,total_interactions`. Wassel chooses the list from the publication's stored placement, not from a browser-supplied list. It sends no `breakdown` and no token query parameter.

A documented metric entry can contain `values[0].value`; some samples instead contain `total_value.value`. Both shapes are accepted:

```json
{"data":[{"name":"views","period":"lifetime","values":[{"value":42}],"title":"Views","description":"...","id":"17900000000000000/insights/views/lifetime"}]}
```

```json
{"data":[{"name":"reach","period":"lifetime","total_value":{"value":31},"title":"Reach","description":"...","id":"17900000000000000/insights/reach/lifetime"}]}
```

Facebook's `post_reactions_by_type_total` value is an object keyed by reaction type. Wassel sums all its numeric values rather than treating the object itself as a count. Missing entries and missing values stay `null`; an empty `data` array means no data yet, not zero.

### Metrics Wassel reads

| Platform metric | Meaning in the reference | Wassel snapshot field |
| --- | --- | --- |
| `post_media_view` | Times the content was played or displayed; lifetime, with documented `is_from_ads` / `is_from_followers` breakdowns (Wassel requests no breakdown). | `views` |
| `post_total_media_view_unique` | Total unique media viewers for a Facebook post; lifetime. | `reach` |
| `post_reactions_by_type_total` | Total post reactions by type; lifetime. | Sum into `likes` |
| `post_clicks` | Clicks anywhere on a post that did not create a story; lifetime. | `clicks` |
| Instagram `views` | Total plays/views of the IG media on Instagram; FEED, REELS and STORY. | `views` |
| Instagram `reach` | Unique Instagram accounts that viewed the media; an estimated metric. | `reach` |
| Instagram `likes` | Likes on the media; FEED and REELS. | `likes` |
| Instagram `comments` | Comments on the media; FEED and REELS. | `comments` |
| Instagram `saved` | Saves of the media; FEED and REELS. | `saves` |
| Instagram `shares` | Shares of the media; FEED, REELS and STORY. | `shares` |
| Instagram `total_interactions` | Likes, saves, comments and shares, net of removals, as defined by Meta. | `engagement` |

Facebook `engagement`, `comments`, `saves` and `shares` are deliberately `null`: Wassel does not invent a sum or substitute a different metric. Instagram `clicks` is `null`; Story `likes`, `comments`, `saves` and `clicks` are `null`. Every source snapshot is marked `source='meta'`, with its own read time. A failed or empty later read changes read state only and leaves the previous snapshot intact.

**Do not substitute deprecated or different metrics.** `post_impressions`, `post_impressions_unique`, `post_video_views_unique`, `post_impressions_fan_unique`, `post_impressions_organic_unique`, `post_impressions_nonviral_unique` and the other documented `post_impressions*` deprecations after v25 are not used; neither are `post_engaged_users`, Instagram `impressions`, `plays` or `video_views`. Instagram `impressions` is deprecated for media created after 2024-07-02. The v26 Page reference also carries a notice that a number of Page Insights metrics were to be deprecated for all versions by 2026-06-15; the four Page metrics above are nevertheless the ones its current v26 sections specify. Their live availability must be checked during activation.

### Permissions, limits and errors

- **`pages_read_engagement` reads and pairs the chosen Page and its linked Instagram account; Facebook Page-post insights use `read_insights`.** The insights read needs a **Page access token** and a person able to perform the **ANALYZE** task on that Page. Wassel reuses the exact registered Page connection/token that published the post.
- Instagram reads use `instagram_basic` and `instagram_manage_insights` on `graph.facebook.com`, with the token used to publish that media; `pages_read_engagement` supplies the linked Page pairing. If the app user received the linked Page role through Business Manager, the reference additionally requires `ads_read` or `ads_management`.
- `META_REQUIRED_SCOPES` holds the ten permissions of Facebook Login for Business configuration `1761920818632709`, with `instagram_manage_insights` and without `read_insights`. A missing `instagram_manage_insights` affects connection health only while `metaPostResultsEnabled` is on. `read_insights` belongs to Facebook Page post results alone, which have their own switch (`metaFacebookPostResultsEnabled` and `APP_META_FACEBOOK_POST_RESULTS_ENABLED=true`, on top of the post-results gates): while it is off, Facebook posts are skipped and refused by the permit, the Results page promises no Facebook numbers, and `read_insights` is neither asked for nor required (`metaRequiredScopes`). Before turning it on, add `read_insights` to configuration `1761920818632709`, to the app's permissions and to App Review; clients then see one additional consent line. With it on, `read_insights` is required like the other permissions. Health is worked out only at Connect, so a connection saved earlier with "Missing scopes: read_insights" stays that way until someone reconnects it once.
- Insights data may lag by **up to 48 hours** and is retained for **up to two years**. An unavailable individual metric produces an empty data set, not a numeric zero.
- Album **children have no insights**. Wassel reads only the published carousel parent, never a `container:` id or an album child.
- Story metrics are available for **24 hours**; a later refresh can honestly have no current Story data. Stories with fewer than five viewers return code 10 and `(#10) Not enough viewers for the media to show insights`, which Wassel shows as a muted state rather than a permission failure.
- The Page reference lists errors **100, 190, 200, 80001, 3001 (subcode 1504028, no metric specified), 104 and 2500**. Wassel also stops the bounded refresh on rate-limit codes **4, 17, 32, 613 or 80001**, or HTTP 429. It records the current post's error, does not call the remaining posts, and asks the person to try later. Code 190 is an expired connection; codes 10/200 are permission refusals, except the Story viewer case above. People see plain-language errors; a provider code appears only in a tooltip when one exists.

B10 filters supported placements in SQL before selecting at most 50 published in-house Meta posts from the last 30 days, then reads them sequentially, only when `metaPostResultsEnabled` and `APP_META_POST_RESULTS_ENABLED=true` are both on; Facebook Page posts are left out after that selection unless the Facebook switch is on too, so while it is off more than 50 recent Meta posts can crowd Instagram media out of one run. The single «تحديث الأرقام» / "Update numbers" action gates `meta_results` on Marketing `performance.view`. The egress permit accepts only the exact bound object, version, placement metric list and `period=lifetime`; the service-role writer rechecks the publication/job/connection binding before appending a snapshot.

---

## 6. Marketing API

Sources (read 2026-11-11):
- Campaign: https://developers.facebook.com/docs/marketing-api/reference/ad-campaign-group?locale=en_US
- Ad set: https://developers.facebook.com/docs/marketing-api/reference/ad-campaign?locale=en_US
- Creative: https://developers.facebook.com/docs/marketing-api/reference/ad-creative?locale=en_US
- Ad: https://developers.facebook.com/docs/marketing-api/reference/adgroup?locale=en_US
- Special ad categories: https://developers.facebook.com/docs/marketing-api/audiences/special-ad-category?locale=en_US
- Targeting: https://developers.facebook.com/docs/marketing-api/audiences/reference/basic-targeting?locale=en_US
- Currencies: https://developers.facebook.com/docs/marketing-api/currencies?locale=en_US
- Ad account: https://developers.facebook.com/docs/marketing-api/reference/ad-account?locale=en_US
- Insights: https://developers.facebook.com/docs/marketing-api/insights?locale=en_US and https://developers.facebook.com/docs/marketing-api/reference/ad-account/insights?locale=en_US
- Rate limits: https://developers.facebook.com/docs/graph-api/overview/rate-limiting?locale=en_US

### 6.1 Money units (READ FIRST)
- Budgets (`daily_budget`, `lifetime_budget`, int64) and `bid_amount` (integer) are sent in the currency's **offset units**:
  - Offset 100: `1` = 1/100 of the base unit. **SAR and USD are offset 100**, so `20000` = 200.00 SAR.
  - Offset 1: `1` = one base unit. Offset-1 currencies: CLP, COP, CRC, HUF, ISK, IDR, JPY, KRW, PYG, TWD, VND.
- Read the account currency with `GET /<V>/act_{id}?fields=currency,account_status,timezone_name,amount_spent,spend_cap,min_daily_budget`.
  - `account_status`: 1 ACTIVE, 2 DISABLED, 3 UNSETTLED, 7 PENDING_RISK_REVIEW, 8 PENDING_SETTLEMENT, 9 IN_GRACE_PERIOD, 100 PENDING_CLOSURE, 101 CLOSED.
- **CONFLICT on `spend_cap`:** reading says "basic unit of the currency, e.g. cents for USD", but the update parameter says "standard denomination, e.g. 23.50". `amount_spent` unit: NOT IN DOCS.
- Insights `spend` is a decimal string (e.g. `"5339.5"`). Whether it is in major units: NOT IN DOCS. Display it with `account_currency`.

### 6.2 Campaign: `POST /<V>/act_{ad_account_id}/campaigns`

| Param | Notes |
|---|---|
| `name` | — |
| `objective` | Current: `OUTCOME_APP_PROMOTION`, `OUTCOME_AWARENESS`, `OUTCOME_ENGAGEMENT`, `OUTCOME_LEADS`, `OUTCOME_SALES`, `OUTCOME_TRAFFIC`. Legacy objectives are deprecated (v17.0). |
| `status` | At creation, only `ACTIVE` or `PAUSED`. **Always create `PAUSED`.** |
| `special_ad_categories` | **Required array.** `NONE` (or `[]`), `HOUSING`, `EMPLOYMENT`, `CREDIT`, `FINANCIAL_PRODUCTS_SERVICES`, `ISSUES_ELECTIONS_POLITICS`, `ONLINE_GAMBLING_AND_GAMING` |
| `special_ad_category_country` | Array of country codes. **Required when any category ≠ NONE.** Defaults to the tax country if unset. |
| `daily_budget` / `lifetime_budget` | Campaign budget (CBO). Set it on the campaign **or** on the ad sets, **not both**. |
| `bid_strategy` | `LOWEST_COST_WITHOUT_CAP`, `LOWEST_COST_WITH_BID_CAP`, `COST_CAP`, `LOWEST_COST_WITH_MIN_ROAS`. Without CBO, set it at ad-set level. |
| `buying_type` | `AUCTION` (default) / `RESERVED` |
| `is_adset_budget_sharing_enabled` | Boolean. It appears in the doc example only. |

→ `{ "id": "<CAMPAIGN_ID>", "success": true }`

Errors: 100, 190, 200, 300, 613, 2635, 80004.

```
curl -X POST -F 'name="..."' -F 'objective="OUTCOME_TRAFFIC"' -F 'status="PAUSED"' \
  -F 'special_ad_categories=["HOUSING"]' -F 'special_ad_category_country=["SA"]' \
  -F 'access_token=<TOKEN>' https://graph.facebook.com/<V>/act_<AD_ACCOUNT_ID>/campaigns
```
The doc's own example uses EMPLOYMENT with `objective="LINK_CLICKS"`. The line above uses HOUSING, SA and OUTCOME_TRAFFIC from the documented enums. Whether `SA` is a valid `special_ad_category_country`: NOT IN DOCS (it is an "array of country codes").

### 6.3 HOUSING special ad category (real estate)
- **Who must declare:** the restrictions are mandatory for businesses based in the US, or reaching audiences in the US, Canada or Europe. Businesses elsewhere "can opt in or out".
  - Since 2020-03-31, every new or edited Marketing API campaign must send the field (`NONE` allowed).
  - A wrong category can get ads paused. Selecting HOUSING enforces all restrictions as **hard errors**.
- **Restrictions when HOUSING is set:**
  - Age is fixed to 18–65+.
  - No gender targeting (omit `genders`).
  - No location exclusion. A radius must be ≥15 mi / 25 km (US/CA) or 15 km (EU).
  - Location types `zips`, `subcity`, `neighborhood`, `metro_area`, `small_geo_area`, `subneighborhood` and `electoral_district` are not supported.
  - No behavior or demographic targeting, interest exclusion or detailed-targeting exclusion. Interests only from the approved list (Targeting Search).
  - **No Lookalike audiences.** Custom audiences (inclusion, exclusion, expansion) and Advantage+ audience remain supported.
  - No bid multipliers.
  - Advantage+ catalog ads with Home Listing catalogs must declare HOUSING.
- Change category later: `POST /<CAMPAIGN_ID>` with `special_ad_category`. Retune an ad set: `POST /<ADSET_ID>` with `tune_for_category=...`.
- Customer-list audience eligibility: `is_eligible_for_sac_campaigns`.
- Errors: **2909035** (restriction violation), **2859024** (certification required).
- Saudi Arabia–specific rules: NOT IN DOCS. Wassel's Saudi ads to Saudi audiences fall under "opt in or out". This is a product and policy decision for the owner, not for the code writer.

### 6.4 Ad set: `POST /<V>/act_{ad_account_id}/adsets`

| Param | Notes |
|---|---|
| `name` | Required, ≤400 chars |
| `campaign_id` | Required (or inline `campaign_spec`) |
| `daily_budget` / `lifetime_budget` | Offset units, >0. **`lifetime_budget` ⇒ `end_time` required.** `daily_budget` only for durations >24 h. `end_time=0` with daily = ongoing. |
| `start_time` / `end_time` | ISO-8601 with offset, e.g. `2026-05-12T10:45:09-0700` |
| `billing_event` | `APP_INSTALLS`, `IMPRESSIONS`, `LINK_CLICKS`, `OFFER_CLAIMS`, `PAGE_LIKES`, `POST_ENGAGEMENT`, `THRUPLAY`, `PURCHASE`, `LISTING_INTERACTION`, `NONE` (`CLICKS` is deprecated) |
| `optimization_goal` | e.g. `LINK_CLICKS`, `REACH`, `IMPRESSIONS`, `LEAD_GENERATION`, `OFFSITE_CONVERSIONS`, `VALUE`, `THRUPLAY`, `CONVERSATIONS`, `APP_INSTALLS` (full enum in the reference) |
| `bid_amount` | Required for `LOWEST_COST_WITH_BID_CAP` / `COST_CAP` |
| `bid_strategy` | As for the campaign |
| `promoted_object` | Required for some objectives (`page_id`, `pixel_id`, `application_id`, ...) |
| `destination_type` | e.g. `WEBSITE`, `APP`, `MESSENGER`, `INSTAGRAM_DIRECT` |
| `targeting` | **At least one country required** (unless a Custom Audience is used). EU targeting needs `dsa_payor` + `dsa_beneficiary`. |
| `status` | `ACTIVE` / `PAUSED` (also `DELETED` / `ARCHIVED`) |

→ `{ "id": "<ADSET_ID>", "success": true }`

Errors: 100, 190, 200, 368, 900, 2635, 2641 (restricted locations), 2695, 80004, subcodes 246003/246004.

- Minimum budgets: "Since v2.4, ad sets have a minimum required budget". Read `min_daily_budget` on the ad account. Illustrative USD minimums in the docs: $0.50 (impressions), $2.50 (clicks), $40 (low-frequency actions).
- Lowering a budget: the new value must be ≥10% above the amount already spent.

Targeting basics:
- `geo_locations.countries[]`, `regions[{key}]` (≤200), `cities[{key, radius, distance_unit}]` (radius 10–50 mi / 17–80 km; ≤250), `location_types` = `['home','recent']`.
- `age_min` default 18, ≥13. `age_max` ≤65. `genders` `[1]` male / `[2]` female, default all.
- `targeting_automation` / Advantage+ audience requirements: NOT IN DOCS (pages read).

Example:
```
-F 'name="..."' -F 'campaign_id=<CAMPAIGN_ID>' -F 'lifetime_budget=20000' \
-F 'start_time=2026-12-01T09:00:00+0300' -F 'end_time=2026-12-15T23:59:00+0300' \
-F 'billing_event="IMPRESSIONS"' -F 'optimization_goal="LINK_CLICKS"' -F 'bid_strategy="LOWEST_COST_WITHOUT_CAP"' \
-F 'targeting={"geo_locations":{"countries":["SA"]},"age_min":18,"age_max":65}' -F 'status="PAUSED"'
```
The doc example pairs `billing_event=LINK_CLICKS` + `optimization_goal=LINK_CLICKS` + `bid_amount=100`. Valid billing/optimization pairs: see the reference; the full matrix is NOT IN DOCS (pages read).

### 6.5 Ad creative: `POST /<V>/act_{ad_account_id}/adcreatives`
```
-F 'name=Sample Creative'
-F 'object_story_spec={"link_data":{"image_hash":"<IMAGE_HASH>","link":"<URL>","message":"try it out"},"page_id":"<PAGE_ID>"}'
```
- `object_story_spec` = `page_id` + one of `link_data`, `photo_data`, `video_data`, `text_data` or `template_data`. This "creates an unpublished page post".
  - `link_data`: `link`, `message`, `image_hash` **or** `image_url` (not both), `call_to_action`.
  - `video_data`: `video_id`, `image_url` (thumbnail), `call_to_action`.
- Alternatives: `object_story_id` (existing Page post) or `source_instagram_media_id` (existing IG post).
- IG placement identity: `instagram_user_id` ("Instagram actor ID"). The `instagram_actor_id` field is not on the current reference page.
- A duplicate creative returns the existing creative ID. The POST return type is NOT IN DOCS (assume `{id}`; verify).
- Error 270: in development access, the token user must be admin of both the app and the ad account.

### 6.6 Ad: `POST /<V>/act_{ad_account_id}/ads`
```
-F 'name="My Ad"' -F 'adset_id="<AD_SET_ID>"' -F 'creative={"creative_id":"<CREATIVE_ID>"}' -F 'status="PAUSED"'
→ { "id": "<AD_ID>", "success": true }
```
- Required: `name`, `adset_id`, `creative`, `status`.
- New ads go through `PENDING_REVIEW` first.
- `effective_status`: ACTIVE, PAUSED, DELETED, PENDING_REVIEW, DISAPPROVED, PREAPPROVED, PENDING_BILLING_INFO, CAMPAIGN_PAUSED, ARCHIVED, ADSET_PAUSED, IN_PROCESS, WITH_ISSUES.
- Errors: 100, 105, 190, 194, 200, 368, 500 (banned content), 613, 2635, 80004.

### 6.7 Status changes
- `POST /<V>/{campaign_id|adset_id|ad_id}` with `status=ACTIVE|PAUSED` (also `ARCHIVED` / `DELETED`).
- The ad doc example uses `adgroup_status`, but the param table lists `status`. **Use `status`.**
- `adset_id` cannot be changed on an ad. Archived objects can only go to `DELETED`.

### 6.8 Insights
`GET /<V>/{act_<id>|campaign-id|adset-id|ad-id}/insights`

| Param | Values |
|---|---|
| `fields` | `spend` (estimated), `impressions`, `clicks`, `reach` (estimated), `account_currency`, plus `date_start` / `date_stop` in rows |
| `level` | `ad`, `adset`, `campaign`, `account` |
| `date_preset` | Default `last_30d`. Values: `today`, `yesterday`, `this_month`, `last_month`, `this_quarter`, `maximum`, `data_maximum`, `last_3d`, `last_7d`, `last_14d`, `last_28d`, `last_30d`, `last_90d`, `last_week_mon_sun`, `last_week_sun_sat`, `last_quarter`, `last_year`, `this_week_mon_today`, `this_week_sun_today`, `this_year`. Ignored if `time_range` is set. |
| `time_range` | `{'since':'YYYY-MM-DD','until':'YYYY-MM-DD'}`. No Unix timestamps. |
| `time_increment` | `1`–`90` (days), `monthly`, `all_days` (default). **`1` = daily rows.** |
| `breakdowns` | e.g. `gender` |

- Response rows look like: `"impressions": "361324"`, `"spend": "5339.5"`, `"date_start": "2025-03-14"`, `"date_stop": "2025-04-12"`.
- Values are **strings**. Parse them as decimals.
- Retention: the start date cannot be more than 37 months back (error 3018).
- Async: `POST /act_{id}/insights` creates an AdReportRun and returns `report_run_id`. `export_format` = `csv` or `xls`.

### 6.9 Rate limiting (BUC)
- Header **`X-Business-Use-Case-Usage`** is a JSON object keyed by business object ID. Each value is an array of
  `{ type, call_count, total_cputime, total_time, estimated_time_to_regain_access, ads_api_access_tier }`.
  - `type` ∈ `ads_insights`, `ads_management`, `custom_audience`, `instagram`, `leadgen`, `messenger`, `pages`.
  - The `call_count`, `total_cputime` and `total_time` values are percentages; throttling may start at 100.
  - `estimated_time_to_regain_access` is in minutes.
  - The header can carry up to 32 objects.
- `X-App-Usage`: `{call_count, total_time, total_cputime}` (%).
- `X-Ad-Account-Usage`: `acc_id_util_pct`, `reset_time_duration`, `ads_api_access_tier`.
- Throttle errors:
  - App level: 4. User level: 17. Pages with a user token: 32. Custom limit: 613 (subcode 1996 = inconsistent volume).
  - BUC: **80000** Ads Insights, **80004** Ads Management, 80003 Custom Audience, **80002** Instagram, 80005 LeadGen, **80001** Pages (Page or system-user token).
- Per-hour formulas:
  - Ads Management: Standard 300 + 40 × active ads; Advanced 100000 + 40 × active ads.
  - Ads Insights: Standard 600 + 400 × active ads − 0.001 × user errors; Advanced 190000 + ...
  - Pages: 4800 × engaged users per 24 h.
- On any throttle code, stop and wait for `estimated_time_to_regain_access`. Do not retry in a loop.

---

## 7. Business Management / 2-tier BM

Sources (read 2026-11-11):
- https://developers.facebook.com/docs/graph-api/reference/business/owned_businesses?locale=en_US
- https://developers.facebook.com/docs/business-management-apis/2tier-bm-solution?locale=en_US
- https://developers.facebook.com/docs/marketing-api/2tier-bm-solution/get-started?locale=en_US
- https://developers.facebook.com/docs/marketing-api/2tier-bm-solution/guides/setup-pbm?locale=en_US
- https://developers.facebook.com/docs/marketing-api/2tier-bm-solution/guides/setup-cbm?locale=en_US
- https://developers.facebook.com/docs/graph-api/reference/business/adaccount?locale=en_US
- https://developers.facebook.com/docs/marketing-api/business-asset-management/guides/ad-accounts?locale=en_US
- https://developers.facebook.com/docs/marketing-api/business-asset-management/guides/pages?locale=en_US
- https://developers.facebook.com/docs/graph-api/reference/page/agencies?locale=en_US
- https://developers.facebook.com/docs/graph-api/reference/business/system_users?locale=en_US
- https://developers.facebook.com/docs/marketing-api/system-users/overview?locale=en_US
- https://developers.facebook.com/docs/marketing-api/businessmanager/systemuser/install-apps-and-generate-tokens?locale=en_US
- https://developers.facebook.com/docs/marketing-api/businessmanager/systemuser/permissions?locale=en_US
- https://developers.facebook.com/docs/marketing-api/business-manager/guides/on-behalf-of?locale=en_US

### 7.1 Eligibility (2-tier)
- "Access to these APIs is limited". **Contact your Meta representative** to request access.
- Prerequisites:
  - A Meta marketing app **owned by the parent BM**, with `business_management` + `ads_management` via App Review. Ads Management Standard Access is "optional", but some features fail without it.
  - The app must be **Live**, not in development, to pass App Review.
- `owned_businesses` needs `business_management` from App Review. **Development-mode apps may create only 2 child businesses.**
- Parent BM setup:
  - An admin system user with a long-term token (`ads_management`, `business_management`) and the **Financial Editor** role.
  - A **parent-owned, shareable credit line** with legal terms accepted (contact Meta to open one). Without a credit line, child BMs have no payment method.
- A user can create **≤5 child BMs**. Each needs a unique `shared_page_id`, and that Page must not be the `primary_page` of an existing child BM.
- The user token needs global `business_management` (not granular). The user must be **admin of the Page** (and of the BM that owns it, if any).

### 7.2 Create a child business: `POST /<V>/{parent-bm-id}/owned_businesses` (user token)

| Param | Req | Notes |
|---|---|---|
| `name` | yes | No special characters; should match the public name |
| `shared_page_id` | yes (reference) | Page shared into the child. **CONFLICT:** the setup-cbm guide calls it "optional, needed to advertise the page". |
| `page_permitted_tasks` | yes (reference) | e.g. `["ADVERTISE","ANALYZE"]` |
| `vertical` | guide | Enum values NOT IN DOCS (pages read) |
| `timezone_id` | no | 0–592 |
| `child_business_external_id` | no | Our own ID; the list API is indexed on it |

→ `{ "id": "<CHILD_BM_ID>", "name": "..." }`

- Errors: 100, 200, 368, 3913 (no permission), 3947 (duplicate name), 3974 (invalid name), 1690062, 1690111, 1404163.
- List: `GET /{parent}/owned_businesses?client_user_id=<app-scoped uid>` or `?child_business_external_id=`.
- Delete: `DELETE /{parent}/owned_businesses?client_id=<CHILD>`. Move ad accounts off the line of credit first.

Child system-user token: `POST /<V>/{child-bm-id}/access_token` with `id=<CHILD>`, `app_id`, `scope=ads_management,business_management`, `appsecret_proof`, using the **parent admin system user token**.

Share the credit line: `POST /<V>/{parent-loc-id}/owning_credit_allocation_configs` with `receiving_business_id=<CHILD>`, optional `amount` (if omitted, the line is split equally).
Then `GET /{child}/extendedcredits?fields=id,max_balance` gives the `funding_id`.

### 7.3 Ad accounts: `POST /<V>/{business-id}/adaccount`

| Param | Req | Notes |
|---|---|---|
| `name` | yes | — |
| `currency` | yes | ISO 4217 (e.g. `SAR`) |
| `timezone_id` | yes | Timezone ID |
| `end_advertiser` | yes | Page ID / App ID / `NONE` / `UNFOUND`. **Immutable once set to a real value.** |
| `media_agency` | yes | Same rules |
| `partner` | yes | Same rules |
| `funding_id` | no | Payment method. Without it, ads can be created but **won't deliver**. Immutable (2-tier guide). |
| `invoice`, `invoice_group_id`, `invoicing_emails`, `io`, `po_number` | no | Billing |

→ `{ "id": "act_<ID>", "account_id", "business_id", "end_advertiser_id", "media_agency_id", "partner_id" }`

- **Limit: 5 ad accounts per business via API.** More must be created manually.
- Errors: 3979 (over limit), 3980 (accounts in bad standing), 415 (2FA required), 3902, 457, 190, 23007.
- Claim an existing account: `POST /{business-id}/owned_ad_accounts` with `adaccount_id=act_...`. Returns `access_status` = `CONFIRMED` or `PENDING`; an account admin must accept PENDING requests in Ads Manager.
- `POST /{business-id}/client_ad_accounts`: NOT IN DOCS (guide read). Use claim/agency flows only as documented.
  Reading `GET /{business-id}/client_ad_accounts` is documented in the Markdown reference (§3.1, read 2026-11-13).
- Assign: `POST /act_<ID>/assigned_users` with `user`, `tasks` and (for system users) `business`.
  - `['ANALYZE']` = reporting only. `['ADVERTISE','ANALYZE']` = create ads. `['MANAGE','ADVERTISE','ANALYZE']` = admin.
- Remove: `DELETE /act_<ID>/assigned_users?user=`.

### 7.4 System users
- **Admin system user**: creates system users and ad accounts, and assigns permissions. **Regular system user**: can access only the assets assigned to it.
- Limits: Standard → 1 system user + 1 admin; Advanced → 10 + 1. Raising the limit requires Advanced Access to Ads Management Standard Access and a Live app.
- The system user and the app must be in the **same business**. For another business's data, use **On Behalf Of** (§7.6).
- `POST /<V>/{business-id}/system_users`: `name` (req), `role` (`ADMIN`, `EMPLOYEE`, `DEVELOPER`, `FINANCE_EDITOR`, ...) → `{ "id": "..." }`.
  - 104001: an app must be part of the business. 3949 / 3965: system-user / admin limit reached.
- Install the app: `POST /<V>/{system-user-id}/applications` with `business_app=<APP_ID>` → `true`. Only apps with Standard or higher Marketing API access can be installed.
- Token:
  ```
  POST /<V>/{system-user-id}/access_tokens
       business_app=<APP_ID>&scope=ads_management,pages_read_engagement,pages_show_list
       &appsecret_proof=<HMAC_SHA256(token, app_secret) hex>[&set_token_expires_in_60_days=true]
  → { "access_token": "..." }
  ```
  - Non-expiring tokens are the default. The expiring option (recommended) lasts 60 days; refresh via `oauth/access_token?grant_type=fb_exchange_token&...&set_token_expires_in_60_days=true`. A token not refreshed in time is lost.
  - Revoke: `GET /<V>/oauth/revoke?client_id&client_secret&revoke_token&access_token` → `{ "success": "true" }`.
- Assign assets:
  - `POST /act_<ID>/assigned_users` (`user`, `tasks`, `business`).
  - `POST /{page-id}/assigned_users` (`user`, `tasks` ∈ MANAGE, CREATE_CONTENT, MODERATE, ADVERTISE, ANALYZE).
  - Read: `GET /{system-user-id}?fields=assigned_ad_accounts,assigned_pages`.

### 7.5 Partner / agency access to a client Page
- **Request agency access:** `POST /<V>/{business-id}/client_pages` with `page_id`, `permitted_tasks=['ADVERTISE','ANALYZE']`.
  - Token needs `pages_manage_metadata` + `pages_show_list`.
  - Auto-approved if the caller is a Page admin; otherwise `PENDING`, and a Page admin approves, rejects or reports it. Many spam reports get the business blocked.
  - Pending requests: `GET /{business-id}/pending_client_pages`.
  - An agency cannot reshare the Page.
  - The guide also says "The business must own the Page". **Ambiguous** (it probably refers to the client business). Confirm before relying on it.
- **Claim ownership:** `POST /{business-id}/owned_pages` with `page_id`.
  - Immediate (`CONFIRMED`) if the caller is an admin, or has been MANAGER for more than 7 days. Otherwise it fails; no request is sent to admins.
- **`POST /<V>/{page-id}/agencies`** with `business` (req), `permitted_tasks` → `{ "success": true }`.
  - Errors: 3989 (duplicate), 3946 (asset already in this BM), 368, 80001.
  - `GET /{page-id}/agencies` needs a Page token with the MANAGE task, plus `business_management` for business-owned Pages (else `pages_manage_metadata` + `pages_show_list`).
  - DELETE is not supported.
- Role → `permitted_tasks`:

  | Role | Tasks |
  |---|---|
  | Admin | MANAGE, CREATE_CONTENT, MODERATE, ADVERTISE, ANALYZE |
  | Editor | CREATE_CONTENT, MODERATE, ADVERTISE, ANALYZE |
  | Moderator | MODERATE, ADVERTISE, ANALYZE |
  | Advertiser | ADVERTISE, ANALYZE |
  | Analyst | ANALYZE |

### 7.6 On Behalf Of (client already has a BM; no child BM)
1. `POST /<PARTNER_BM_ID>/managed_businesses?existing_client_business_id=<CLIENT_BM_ID>`, with a client-admin user token from Facebook Login. The app must be owned by the partner BM and have `business_management`.
2. `POST /<CLIENT_BM_ID>/access_token` with `scope=ads_management,pages_read_engagement&app_id=<APP_ID>` and **`appsecret_proof` (required)**, using the partner admin system-user token. Returns the OBO system-user token (named "{Client BM Name} SYSTEM USER").
3. `GET /me` with the OBO token returns the system user ID.
4. `POST /<ASSET_ID>/assigned_users` with `user=<SU_ID>&tasks=MANAGE`, using the client user token.
5. `GET /me/accounts` with the OBO token returns Page tokens.

Remove: `DELETE /<PARTNER_BM_ID>/managed_businesses?existing_client_business_id=`.
The client's BM must own a Page linked to its business account.

---

## 8. Sandbox and test options

Sources (read 2026-11-11):
- https://developers.facebook.com/documentation/development/create-an-app/marketing-api-use-cases.md
- https://developers.facebook.com/docs/development/build-and-test/test-users?locale=en_US
- https://developers.facebook.com/docs/marketing-api/get-started/authorization?locale=en_US
- https://developers.facebook.com/docs/graph-api/overview/access-levels?locale=en_US
- Older blog (context only): https://developers.facebook.com/ads/blog/post/v2/2016/10/19/sandbox-ad-accounts/

| Option | Needs a Meta app? | What it gives | Limits |
|---|---|---|---|
| **Marketing API sandbox ad account** | **Yes.** It is created from the app's Marketing API Quickstart ("Create Sandbox Ad Account"); a Facebook Page must be selected; the generated token is valid for 2 months. | Test ad creation and reporting "without incurring charges". No payment method. Ads never run. Mock insights data. | One per app (2016 blog; NOT IN current docs read). Not visible in Ads Manager (blog). |
| Test users | **Yes** (created by app admins or developers) | Test Login and permissions. In **Development mode** they can grant any permission; in Live mode only approved ones. | 10 per app. Only interact with app-scoped **test Pages**. "Creating new test users is temporarily unavailable". Instagram, ads and BM: NOT IN DOCS. |
| App roles (Admin, Developer, Tester) in Development mode | Yes | Standard Access permissions work for role users without App Review | Users without a role cannot log in. Marketing API Limited Access is heavily rate-limited. **Calls on any tier hit production data.** |
| PAUSED campaigns on a real ad account | Yes | Real API validation with zero delivery, provided nothing is set ACTIVE | Real account. Ads go through review if activated. |
| Anything with **no** app | — | **None.** Every Graph/Marketing API call needs an app-issued token. | — |

### What Wassel must create or submit to test live (no step here can be done by code)
1. A **Meta app** (Business type) owned by Wassel's verified business portfolio. Add the products **Facebook Login for Business**, **Instagram** (Facebook Login variant) and **Marketing API**.
2. An **FLfB configuration** (`config_id`) listing the §2 permissions. Register the redirect URI.
3. **Business Verification** of the Wassel business portfolio (required for any Advanced Access). Ads also require a verified portfolio to run.
4. **App Review** for Advanced Access to every permission used, each with a screencast per the §2 table. Then switch the app to **Live** mode.
5. **Marketing API Full Access (formerly Standard):** ≥500 calls in 15 days at <15% error rate, then upgrade.
6. A **system user** in Wassel's BM with the app installed, plus assigned assets (Pages, ad accounts).
7. A real **ad account** with a **payment method**. Live delivery spends money: owner approval and the `APP_META_SPENDING_ENABLED` gate apply.
8. For IG publishing: a client **IG Business/Creator account linked to a Page**, with PPA and 2FA done if required.
9. For **2-tier BM**: Meta representative access, a parent-owned shareable **credit line**, and `business_management` via App Review (only 2 child BMs before that).
10. Decide the **HOUSING special ad category** policy for Saudi real-estate campaigns (§6.3).

Until steps 1–4 are done, only role-holders (admins, developers, testers) of the app can connect their own Pages and ad accounts.

---

## 9. Option (b): the client's card pays Meta, from a pop-up inside Wassel (B23, read 2026-11-15)

Owner decision, 15 November 2026 (`Docs/build-plans/meta-credit-lines.md`, top): clients connect their own Meta
accounts; **Meta bills the client directly on the client's own payment method**; Wassel shows an overview of
budgets, spend and payment state and opens Meta's own pop-ups when the client must act. **Wassel does not pay
Meta** (option (a) stays off, `config/ads-billing.json`). Whether Wassel charges a fee on real spend is
**not decided**: it is built behind its own switch, off.

Sources (read **2026-11-15**, `?locale=en_US` where the page takes it):
- FB.ui reference: https://developers.facebook.com/docs/javascript/reference/FB.ui?locale=en_US
- JavaScript SDK quickstart: https://developers.facebook.com/docs/javascript/quickstart?locale=en_US
- Facebook Login for the web (allowed domains): https://developers.facebook.com/docs/facebook-login/web?locale=en_US
- Ad Account reference: https://developers.facebook.com/docs/marketing-api/reference/ad-account?locale=en_US
- 2018 announcement of the dialog: https://developers.facebook.com/ads/blog/post/2018/10/02/ads-dialog-widget-payments
- Business Management APIs (the FB.ui reference's link target): https://developers.facebook.com/docs/marketing-api/business-manager-api?locale=en_US
- Old guide: https://developers.facebook.com/docs/marketing-apis/guides/javascript-ads-dialog-for-payments → **HTTP 404** on 2026-11-15.

### 9.1 The Ads Payments dialog (`FB.ui`)
| Item | What the docs say | Source |
|---|---|---|
| Call shape | `FB.ui(params, function(response))`. `method` is required ("The UI dialog that is being invoked"). The callback "is called whenever the UI dialog is closed, either by success, cancellation, or errors" (default `null`). Each dialog has its own parameters in its own reference. | FB.ui reference |
| Dialog listed | "Ads Payments" is among the 12 dialogs listed, described as letting people add payment methods to their ad account from your app. **No deprecation note.** It names no `method` value and no parameters; it links to the Business Management APIs page (`#paydialog`). | FB.ui reference |
| Link target | The Business Management APIs page has **no** payment-dialog section any more (only a link to billing / credit resources). | Business Management APIs |
| Parameters used | `FB.ui({ account_id: '<ACCOUNT-ID>', display: 'popup', method: 'ads_payment' })`; the sample's id has **no `act_` prefix**; tie the call to a button click; insert the SDK "including your own app ID". The callback's contents are **NOT IN DOCS**. | 2018 announcement |
| After the dialog | "If the fields are not present in the response, no payment method has been added to the account" (`funding_source`, `funding_source_details`). | 2018 announcement |
| SDK | Script `https://connect.facebook.net/en_US/sdk.js`, `async`, `defer`, `crossorigin="anonymous"`; `FB.init({ appId, xfbml, version })`; the sample uses `version: 'v27.0'`. Wassel passes its pinned `graphVersion` (§0, `v26.0`). | Quickstart |
| Allowed domains | In the App Dashboard → Facebook Login → Settings → **Client OAuth Settings**: turn on **Login with JavaScript SDK** and add the page's domain under **Allowed Domains for JavaScript SDK**. "Only https pages are supported for authentication actions with the Facebook JavaScript SDK." | Facebook Login for the web |

**NOT CONFIRMED:** the dialog is listed but its own guide is gone (404). Whether it still opens, and whether it
works for ad accounts in Saudi Arabia, has not been observed. Test it on Wassel's own test ad account first.

### 9.2 The fields read after the pop-up closes: `GET /<V>/act_{id}?fields=…`
One GET, with exactly `currency,amount_spent,spend_cap,balance,account_status,disable_reason,funding_source,funding_source_details`.
If Meta refuses it with a permissions error (code 10 or 200), the same GET is repeated once without
`funding_source_details`, and the payment state is then "unknown" (the client's person lacks the MANAGE task).

| Field | Type | What the reference says |
|---|---|---|
| `currency` | string | The account's currency (ISO 4217 on create). |
| `amount_spent` | numeric string | "Current amount spent by the account with respect to `spend_cap`. Or total amount in the absence of `spend_cap`." Unit: **NOT IN DOCS**; Wassel reads it in the currency's offset units like `spend_cap` (§6.1). **NOT CONFIRMED**: compare with Ads Manager on the test account. |
| `spend_cap` | numeric string | Maximum the account can spend; delivery stops at it. Read in "basic unit of the currency, for example 'cents' for USD" (the update parameter says standard denomination: CONFLICT, §6.1). **`0` means no spending cap.** |
| `balance` | numeric string | "Bill amount due for this Ad Account." Unit: **NOT IN DOCS**; read like `spend_cap`. **NOT CONFIRMED.** |
| `account_status` | uint32 | 1 ACTIVE, 2 DISABLED, 3 UNSETTLED, 7 PENDING_RISK_REVIEW, 8 PENDING_SETTLEMENT, 9 IN_GRACE_PERIOD, 100 PENDING_CLOSURE, 101 CLOSED, 201 ANY_ACTIVE, 202 ANY_CLOSED. |
| `disable_reason` | uint32 | 0 NONE … 15 COMPROMISED_AD_ACCOUNT (1 ADS_INTEGRITY_POLICY, 3 RISK_PAYMENT, 7 PERMANENT_CLOSE, 9 UNUSED_ACCOUNT). Read, not shown yet. |
| `funding_source` | numeric string | ID of the payment method. "Without one, ads can still be created but will not deliver." **Not available if the account is disabled.** |
| `funding_source_details` | FundingSourceDetails | `ID`, `COUPON`, `COUPONS`, `AMOUNT`, `CURRENCY`, `EXPIRATION`, `TYPE` (0 UNSET … 20 STORED_BALANCE; 1 CREDIT_CARD, 4 FACEBOOK_EXTENDED_CREDIT). **Needs the `MANAGE` task on that ad account.** |

Permissions: the reference names none for the node. The token is the client's system-user token chosen
through B7 (`ads_management`, `business_management`, §2), and the person who connected must hold **MANAGE**.

Payment state Wassel shows (`src/lib/metaBilling/overview.ts`):
- **has a payment method:** `funding_source` is a positive id, or `funding_source_details` has a TYPE other than 0 (or an id);
- **none:** both missing on an open account (`account_status` not 2, 100 or 101) read **with** the details;
- **unknown:** the account is disabled or closing, or the details could not be read (MANAGE missing), or the answer is odd.

### 9.3 How Wassel builds it (all off)
| Switch (code, `src/lib/isolation/metaBilling.ts`) | Environment | What it opens |
|---|---|---|
| `overviewEnabled` | `APP_META_BILLING_ENABLED=true` | `/api/meta?view=billing` (permission `ads.spend_view`, the same as the spend statement on that page) reads the account with the GET in 9.2; egress `permitsMetaBillingRead` admits only those two field lists on the bound account, plus `appsecret_proof`. **The fence that keeps this off is the server switch (`metaBillingOverviewEnabled`), not egress:** the older connection-check permit `permitsMetaConnectionRead` (`src/lib/metaConnection/policy.ts`) already allows `GET act_<id>` with any `fields` while connection checks are on, so these fields would pass egress anyway. Narrowing that permit is a separate reviewed change (not made here). Campaign budgets and spend come from what Wassel already imports (`app_meta_objects`, `app_meta_insights_total`). |
| `paymentDialogEnabled` | `VITE_META_PAYMENT_DIALOG_ENABLED=true`, `VITE_META_APP_ID` (public), `VITE_META_PAYMENT_DIALOG_ORIGIN` | «إضافة وسيلة دفع» on `/m/spend` loads the SDK **on click only** and calls `FB.ui({ method: 'ads_payment', account_id, display: 'popup' })`, only when the page's origin equals the one registered origin; then it re-reads 9.2. |
| `metaClientFeeEnabled` | `APP_META_CLIENT_FEE_ENABLED=true` | After each Insights import, `app_ad_client_fee_record` charges the wallet **only** Wassel's `ads_spend` margin on a client-owned account's daily spend (migration `20261112301700_meta_client_billing.sql`). Riyal accounts only; a Wassel-paid (held) campaign is never also charged here. A short wallet leaves the day "not yet charged" and `app_ad_client_fee_retry` charges it on a later import, whatever the window; a downward revision is refunded to the wallet (`app_wallet_credit('refund', …)`, up to the real money taken; reference `ads_fee_refund:meta:<campaign>:<day>:r<n>`), or shown as owed back until it can be. `/m/spend` shows these campaigns apart from the Wassel-paid statement ("Spend on your Meta account (billed to your card)", "Charged from wallet", "Not yet charged", "Owed back", "Fee that will not be charged"); in shadow mode the fee is labelled an estimate. **Owner has not decided** whether to charge, nor the scope (next row). |
| Fee scope (default) | — | Only campaigns Wassel created (`app_meta_campaign_drafts.status = 'created'`, `provider_id` = the Meta campaign id). Campaigns the client runs itself in Ads Manager on the same account are never charged. **The owner decides the scope** before the fee is switched on. |

Money and references in the fee path (RV-1, BW-11, BW-13): `charged_sar` is the fee counted as settled (real money plus what shadow mode marked), `paid_sar` the real wallet money net of refunds; a refund is at most `paid_sar`. Every wallet charge or refund uses `ads_fee:meta:<campaign>:<day>:r<n>` / `ads_fee_refund:meta:<campaign>:<day>:r<n>` with the day's next revision `n`, so no reference repeats; a wallet answer saying it already had the reference counts as a failure (`reference_reused`). A day that can no longer be charged gets `blocked_reason`, the retry pass skips it, and the statement shows it as "fee that will not be charged".

### 9.4 Hard checks before `overviewEnabled` is switched on
- **Units of `amount_spent` and `balance`** (NOT IN DOCS): read both on Wassel's own test ad account and compare with Ads Manager. If they are not in offset units like `spend_cap`, fix `accountMoney` before anything is shown to a client.
- The screen shows "Read from Meta at …" (the GET's time) and "Campaign spend as of the last import …" (the newest `app_meta_insights_total.fetched_at`), so stale numbers are visible.

### 9.5 Meta's billing page (fallback link)
When the pop-up is not usable (switch off, not configured, another origin, SDK failed to load) or the account is
unsettled, in grace, pending settlement, disabled or closed, the card links to
`https://business.facebook.com/billing_hub/payment_settings/?asset_id=<ad account digits>` in a new tab.
Source: vendor help pages only (Hubbli "How to update your Meta payment method"; EasyAds "how to add a payment
method to an ad account"), read 2026-11-15. The `billing_hub/payment_settings` path is **NOT CONFIRMED** in Meta's
own documentation, and the `asset_id` parameter is **NOT CONFIRMED**; check it on the test account.

### 9.6 What the owner must do in the Meta app before the pop-up works
App **Wassel Marketing**, App ID `2643950019445026` (today its JavaScript SDK login is **off** and the allowed domains list is **empty**):
1. App Dashboard → Facebook Login (for Business) → Settings → Client OAuth Settings → **Login with JavaScript SDK: Yes**.
2. Add the one Wassel HTTPS domain the pop-up opens from under **Allowed Domains for JavaScript SDK**. Each company runs at its own address, so either register each company address that should offer the button (and set `VITE_META_PAYMENT_DIALOG_ORIGIN` to it on that deployment), or host the opener on one shared Wassel domain such as the connect relay (not built: the relay is claimed by another session).
3. Then a reviewed change turns on `paymentDialogEnabled` / `overviewEnabled` and the deployment's variables; test on Wassel's own test ad account with a test card before any client.
4. **Per company (onboarding checklist):** register that company's address in **Allowed Domains for JavaScript SDK** and set `VITE_META_PAYMENT_DIALOG_ORIGIN` (with `VITE_META_PAYMENT_DIALOG_ENABLED`, `VITE_META_APP_ID`) on its deployment. To add to `docs/onboarding.md` (claimed by the onboarding session; not edited here). Later, prefer one shared opener domain so only one domain is registered (note only, not built).
