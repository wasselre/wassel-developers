# LinkedIn: Community Management (organic) and Advertising API specification

The [LinkedIn review package](../../app-review/linkedin.md) supersedes the
November 11–17 application and readiness notes below. It records the portal check,
current capability switches, scope gaps, test fixtures and billing prerequisites.
The request and response examples below remain implementation reference material.

Compiled from official LinkedIn documentation on learn.microsoft.com, read with WebFetch on 2026-11-11.
Nothing here comes from a live API call, an account or memory. Where the docs do not say something,
this file says **NOT IN DOCS**. Where a page could not be loaded, it says **PAGE NOT READABLE**.

Examples are copied field-for-field from the docs, including LinkedIn's own sample IDs. Where a
documentation sample has a syntax slip (such as a missing quote in a curl line), the JSON body is
reproduced as published and the slip is noted.

---

## 1. Versions and base URL

Source: https://learn.microsoft.com/en-us/linkedin/marketing/versioning (read 2026-11-11; page `updated_at` 2026-10-14)

- Base path for versioned Marketing APIs: `https://api.linkedin.com/rest/`
- **Wassel's current header is `202610`.** LinkedIn also listed `202611` on 22 November 2026.
  Check the [active version list](https://learn.microsoft.com/en-us/linkedin/marketing/integrations/migrations) before provider testing.
- Versions are released monthly and "supported for a minimum of one (1) year."
- "No unversioned calls": "the latest version is not applied by default."
- Header format: `Linkedin-Version: YYYYMM`. The docs spell it `Linkedin-Version` (HTTP headers are case-insensitive).

### Required headers on every versioned call

Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api (read 2026-11-11)

> All APIs require the request header Linkedin-Version: {Version in YYYYMM format}. All APIs require the request header `X-Restli-Protocol-Version: 2.0.0`

```
Authorization: Bearer {INSERT_TOKEN}
X-Restli-Protocol-Version: 2.0.0
Linkedin-Version: 202610
Content-Type: application/json        (on requests with a body)
X-RestLi-Method: PARTIAL_UPDATE | BATCH_CREATE | BATCH_GET | BATCH_PARTIAL_UPDATE | FINDER | DELETE   (where a section says so)
```

Versioning page example, copied as published (the docs sample has a trailing comma and `...`):

```curl
curl -X POST 'https://api.linkedin.com/rest/adCampaigns' \
-H 'X-Restli-Protocol-Version: 2.0.0' \
-H 'Authorization: Bearer {INSERT_TOKEN}' \
-H 'Content-Type: application/json' \
-H 'Linkedin-Version: 202601' \
--data '{
    "account": "urn:li:sponsoredAccount:123212321",
    "audienceExpansionEnabled": false,
    }'
...
```

### Version errors

Source: https://learn.microsoft.com/en-us/linkedin/marketing/error-responses (read 2026-11-11)

Missing header:

```json
{
  "status": 400,
  "code": "VERSION_MISSING",
  "message": "A version must be present. Please specify a version by adding the Linkedin-Version header."
}
```

Deprecated or sunset header (e.g. 202401):

```json
{
  "status": 426,
  "code": "NONEXISTENT_VERSION",
  "message": "Requested version yyyymmdd is not active"
}
```

---

## 2. OAuth 2.0, 3-legged (Authorization Code Flow)

Source: https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow (read 2026-11-11; page `updated_at` 2026-05-15)

### Step 1: app configuration
- Create an app in the LinkedIn Developer Portal and get the **Client ID** and **Client Secret**.
- Register HTTPS redirect URLs. They must be absolute. Query parameters are ignored, and the URL cannot contain `#`.
- Prerequisite: "Prior authorization access granted for at least one 3-legged OAuth permission."

### Step 2: authorization request

```
GET https://www.linkedin.com/oauth/v2/authorization
```

| Parameter | Required | Notes |
|---|---|---|
| response_type | Yes | always `code` |
| client_id | Yes | API key |
| redirect_uri | Yes | must match a registered Redirect URL |
| state | No | CSRF token, e.g. `state=DCEeFWf45A53sdfKef424` |
| scope | Yes | URL-encoded, space-delimited |

Sample from the docs:

```
GET https://www.linkedin.com/oauth/v2/authorization?response_type=code&client_id={your_client_id}&redirect_uri={your_callback_url}&state=foobar&scope=liteprofile%20emailaddress%20w_member_social
```

- Callback: `https://dev.example.com/auth/linkedin/callback?state=foobar&code=AQTQmah11lalyH65DAIivsjsAQV5P-...` (code shortened here).
- "the authorization code has a 30-minute lifespan and must be used immediately."
- On failure, `error` is one of `user_cancelled_login` or `user_cancelled_authorize`, and the callback also carries `error_description` and `state`.
- The member must consent to all requested scopes together and cannot pick individual ones.
- Native apps can add `enable_extended_login=true` to allow Google, Apple and passkey login.

### Step 3: token exchange

```
POST https://www.linkedin.com/oauth/v2/accessToken
Content-Type: application/x-www-form-urlencoded
grant_type=authorization_code
code={authorization_code_from_step2_response}
client_id={your_client_id}
client_secret={your_client_secret}
redirect_uri={your_callback_url}
```

Response fields: `access_token` (about 500 characters; plan for at least 1000), `expires_in` ("all access tokens are issued with a 60-day lifespan"), `refresh_token`, `refresh_token_expires_in`, `scope`.

Sample response from the docs:

```json
{
"access_token":"AQUvlL_DYEzvT2wz1QJiEPeLioeA",
"expires_in":5184000,
"scope":"r_basicprofile"
}
```

- "If you request a different scope than the previously granted scope, all the previous access tokens are invalidated."
- **Refresh:** the standard refresh repeats the browser authorization flow. The consent screen is skipped while the member is logged in and their token is unexpired. "Programmatic refresh tokens are available for a limited set of partners." The lifetime of `refresh_token_expires_in`: **NOT IN DOCS** on this page (the page only says refresh tokens "usually have a longer lifespan").

### Token errors (from the docs table)
- `/oauth/v2/authorization` returns 401 for: Redirect_uri doesn't match, Client_id doesn't match, Invalid scope.
- `/oauth/v2/accessToken` returns:
  - 401 `invalid_request` "authorization code not found"
  - 400 `invalid_request` when a parameter is missing: `redirect_uri`, `code`, `grant_type`, `client_id` or `client_secret`
  - 400 `invalid_redirect_uri` "appid/redirect uri/code verifier does not match authorization code. Or authorization code expired. Or external member binding exists"

---

## 3. Scopes and access tiers

Source: https://learn.microsoft.com/en-us/linkedin/marketing/increasing-access (read 2026-11-16; `ms.date` 2026-10-14; page `updated_at` 2026-10-19)

All of these are member (3-legged) permissions.

| Scope | Description (from docs) | Product(s) |
|---|---|---|
| `r_basicprofile` | Use your basic profile including your name, photo, headline, and public profile URL | Community Management API |
| `w_organization_social` | Post, comment, and like posts on your organization's behalf | Advertising API, Community Management API |
| `r_organization_social` | Retrieve your organization posts, including any comments, likes, and other engagement data with `AUTHOR` injection | Advertising API, Community Management API |
| `r_organization_social_feed` | Read social actions for organizations that you are an administrator of to focus on Community Management partners | Community Management API |
| `rw_ads` | Manage and read an authenticated member's ad accounts. Restricted to roles `ACCOUNT_BILLING_ADMIN`, `ACCOUNT_MANAGER`, `CAMPAIGN_MANAGER`, `CREATIVE_MANAGER` | Advertising API |
| `r_ads` | Retrieve your advertising accounts | Advertising API, Lead Sync, Conversions |
| `r_ads_reporting` | Retrieve reporting for your advertising accounts | Advertising API |
| `rw_organization_admin` | Manage organization pages and retrieve reporting data (role `ADMINISTRATOR`) | Community Management API, Advertising API |
| `r_organization_admin` | Retrieve organization pages and reporting data | Advertising API, Lead Sync |

Posts API restriction on the organization scopes (source: posts-api page): the member must hold one of
`ADMINISTRATOR`, `DIRECT_SPONSORED_CONTENT_POSTER` or `CONTENT_ADMIN` on the company page.

The **Advertising API product** grants: `r_1st_connections_size`, `r_ads_reporting`, `r_basicprofile`,
`r_organization_admin`, `r_organization_social`, `r_ads`, `rw_ads`, `rw_organization_admin`,
`w_member_social`, `w_organization_social`, plus the boost scopes (`r_member_boost`, `rw_member_boost`,
`r_organization_boost`, `rw_organization_boost`, available from version 202610).

The **Community Management API product** grants: `r_1st_connections_size`, `r_basicprofile`,
`r_organization_followers`, `r_organization_social`, `r_organization_social_feed`,
`rw_organization_admin`, `w_member_social`, `w_member_social_feed`, `w_organization_social`,
`w_organization_social_feed`, `r_member_profileAnalytics`, `r_member_postAnalytics`.
It does not grant `r_organization_admin` (Advertising API, Lead Sync), `rw_ads` or `r_ads_reporting`
(Advertising API only).

The current scope definition requests `r_basicprofile`, `rw_organization_admin`, `r_organization_social`,
`r_organization_social_feed` and `w_organization_social`. The callback does not fetch a member profile or
discover authorized Pages. A Page connection needs an authorized organization lookup and selection before
the native publishing route can be demonstrated. Keep only the permissions justified by the working flow.
The social read scopes support post reconciliation and comments, and the write scope supports approved
Page posts.

Only while LinkedIn ads is on (`config/linkedin-ads-wassel-pays.json` `campaignsEnabled`, the LinkedIn
`adsEnabled` platform switch, `APP_LINKEDIN_ENABLED=true` and `APP_LINKEDIN_ADS_CAMPAIGNS_ENABLED=true`), the same
sign-in also asks for `rw_ads` and `r_ads_reporting` (B14), appended after the five above. "If you request a
different scope than the previously granted scope, all the previous access tokens are invalidated" (section 2),
so **a company that connected its Page before LinkedIn ads was switched on must reconnect LinkedIn** once; the
Connections screen says so ("Reconnect LinkedIn") until the stored grant lists both ads scopes. `r_ads` is not
requested: `rw_ads` already reads.
`w_organization_social_feed` is not requested because replying to comments is not built. `openid` and
`profile` belong to the separate "Sign In with LinkedIn using OpenID Connect" product and are not added.

### Tiers (table copied from docs)

| API | Tier | API access granted | How to request |
|---|---|---|---|
| Advertising | Development | Read: no limits on ad accounts you administer. Create: **1 test Ad Account** through the API ("All real Ad Accounts must be created through the Campaign Manager tool in this tier"). Edit: **up to 5 ad accounts** you administer. | Apply for Advertising API |
| Advertising | Standard | Read: no limits. Create: unlimited Ad Accounts. Edit: unlimited. | "must be requested via a support ticket" on the Developer Support Portal |
| Community Management | Development | Default tier. **500 API calls per app per 24 hours; 100 calls per member per app per 24 hours; no BATCH_GET calls; social-action webhooks disabled.** The integration must be built within 12 months. | Apply for the Development tier |
| Community Management | Standard | "No restrictions" | Apply for the Standard tier (screencast review) |

"LinkedIn reserves the right to review applications ... and a partner might not be upgraded even if they meet these minimum requirements."

### Community Management app review

Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review (read 2026-11-11; page `updated_at` 2026-02-11)

- "only available to registered legal organizations for commercial use cases only."
- You need a business email (it is verified, and personal email addresses fail), plus the organization's legal name, registered address, website and privacy policy.
- A **super admin of the organization's LinkedIn Page must verify the app.**
- The app name and logo must not use LinkedIn or Microsoft names or logos.
- The Development tier review checks: approved use case, verified business email, verified organization, verified website and domain, and the app verified by the Page.
- The Standard tier needs Development access, a full integration, a company and product overview, **test credentials for reviewers**, and a high-resolution downloadable **screencast**. For Page Management, the screencast must show the full OAuth flow, posting to the Page, how a member's comment is displayed, which commenter profile fields are shown, and any other use of member data.
- A rejected app cannot re-apply. You must "create a new app, and submit a new Development tier access request form."
- Review timeline: **NOT IN DOCS**.
- Whether the Community Management API must be the only product on the app: **NOT IN DOCS** on the pages read today.

---

## 4. Organization posts (Posts API)

Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api (read 2026-11-11; page `updated_at` 2026-05-13)

- Endpoint: `POST https://api.linkedin.com/rest/posts`
- Scope: `w_organization_social`. Reading posts needs `r_organization_social`.
- The Posts API replaces ugcPosts.
- Organic posts support text, images, videos, documents, articles, MultiImage, polls and celebrations. Carousels are sponsored only.

### Text-only post (docs sample)

```curl
curl -X POST 'https://api.linkedin.com/rest/posts' \
-H 'Authorization: Bearer {INSERT_TOKEN}' \
-H 'X-Restli-Protocol-Version: 2.0.0' \
-H 'Linkedin-Version: {version number in the format YYYYMM}' \
-H 'Content-Type: application/json' \
--data '{
  "author": "urn:li:organization:5515715",
  "commentary": "Sample text Post",
  "visibility": "PUBLIC",
  "distribution": {
    "feedDistribution": "MAIN_FEED",
    "targetEntities": [],
    "thirdPartyDistributionChannels": []
  },
  "lifecycleState": "PUBLISHED",
  "isReshareDisabledByAuthor": false
}'
```

**Response:** "You should get a 201 response and the response header x-restli-id contains the Post ID such as `urn:li:share:6844785523593134080` or `urn:li:ugcPost:68447855235931240`." There is no response body.

### Image post (docs sample from the Images API page)

```json
{
    "author": "urn:li:organization:5515715",
    "commentary": "test strings!",
    "visibility": "PUBLIC",
    "distribution": {
        "feedDistribution": "MAIN_FEED",
        "targetEntities": [],
        "thirdPartyDistributionChannels": []
    },
    "content": {
        "media": {
            "altText": "testing for alt tags",
            "id": "urn:li:image:C5610AQFj6TdYowm17w"
        }
    },
    "lifecycleState": "PUBLISHED",
    "isReshareDisabledByAuthor": false
}
```

Response: `201 Created` with the ID in the `x-restli-id` header.

### Other Posts API facts
- `lifecycleState`: "PUBLISHED is the only accepted field during creation." Responses may also return `DRAFT`, `PUBLISH_REQUESTED` or `PUBLISH_FAILED`.
- Article posts: "The Posts API does not support URL scraping." You must set `content.article.source`, `thumbnail` (an image URN), `title` and `description` yourself.
- Targeted organic posts need an audience of more than 300 members.
- To read posts: `GET /rest/posts/{encoded urn}?viewContext=AUTHOR`. To list an author's posts: `GET /rest/posts?author={encoded urn}&q=author&count=10&sortBy=LAST_MODIFIED` (count up to 100).
- To update: `POST /rest/posts/{encoded urn}` with `X-RestLi-Method: PARTIAL_UPDATE` and body `{"patch":{"$set":{...}}}`. Updatable fields are `commentary`, `contentCallToActionLabel`, `contentLandingPage`, `lifecycleState` and `adContext`. Success returns 204.
- To delete: `DELETE /rest/posts/{encoded urn}` with `X-RestLi-Method: DELETE`. Success returns 204. Deletes are idempotent, and batch delete is not supported.
- URNs in URL paths must be URL-encoded (`urn%3Ali%3AugcPost%3A12345`).
- Posts API errors: 400 `INVALID_URN_TYPE`, `INVALID_URN_ID`, `MISSING_FIELD`, `INVALID_VALUE_FOR_FIELD`, `FIELD_LENGTH_TOO_LONG`, `INVALID_VALUE_BLANK_FIELD`; 401 `EMPTY_ACCESS_TOKEN`; 403 `ACCESS_DENIED`; 404 `NOT_FOUND`; 409 `CONFLICT`; 422 `UNPROCESSABLE_ENTITY`; 429 `TOO_MANY_REQUESTS`; 500; 503.
- Maximum `commentary` length: **NOT IN DOCS** on the Posts API page (only the `FIELD_LENGTH_TOO_LONG` error is listed).

---

## 5. Images API: initializeUpload

Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api (read 2026-11-11; page `updated_at` 2026-06-24)

- Permissions: `rw_ads`, `w_member_social`, `w_organization_social` or `w_power_creators`. For an organization owner, the caller needs ADMIN or DSC rights on the Page.
- Limits: fewer than 36,152,320 pixels. JPG, GIF and PNG are accepted. A GIF can have up to 250 frames.
- `SYNCHRONOUS_UPLOAD` is not supported.

Request (docs sample):

```curl
curl -X POST 'https://api.linkedin.com/rest/images?action=initializeUpload'
-H 'Authorization: Bearer {INSERT_TOKEN}' \
-H 'Linkedin-Version: {version number in the format YYYYMM}' \
-H 'X-Restli-Protocol-Version: 2.0.0' \
--data '{
    "initializeUploadRequest": {
        "owner": "urn:li:organization:5583111"
    }
}'
```

Response (docs sample):

```json
{
   "value": {
       "uploadUrlExpiresAt": 1650567510704,
       "uploadUrl": "https://www.linkedin.com/dms-uploads/C4E10AQFoyyAjHPMQuQ/uploaded-image/0?ca=vector_ads&cn=uploads&sync=0&v=beta&ut=08zHQjMjAOLqc1",
       "image": "urn:li:image:C4E10AQFoyyAjHPMQuQ"
   }
}
```

- Upload step: "Using the uploadUrl returned from the previous step, upload the image." The page sends you to the Vector Asset API's "Upload the Image" section for the exact HTTP method and headers. That linked section was read on 2026-11-12 at https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/vector-asset-api?view=li-lms-2026-10: use `PUT` on the exact provider-issued `uploadUrl`, with `Authorization: Bearer ACCESS_TOKEN`; its image example returns `201` with an empty body. The same page confirms that the Images API replaces the Assets API for image uploads. Do not add the video-upload rule that omits OAuth: image upload explicitly requires it.
- After upload, poll `GET https://api.linkedin.com/rest/images/{urn}` until `status` is `AVAILABLE`. Possible values are `PROCESSING`, `PROCESSING_FAILED`, `AVAILABLE` and `WAITING_UPLOAD`.
- 403 body: `{"message": "Accessing this image resource is forbidden. Please check your permissions for this resource", "status": 403}`.

---

## Comments (socialActions/comments)

Sources, both read 2026-11-16 with `ms.date` 2026-04-28:

- https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/comments-api (`updated_at` 2026-04-30)
- https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/network-update-social-actions

Reading comments uses `r_organization_social_feed` ("Retrieve organizations' posts, comments, and reactions";
Page role `ADMINISTRATOR` or `DIRECT_SPONSORED_CONTENT_POSTER`). Writing a comment needs
`w_organization_social_feed` and a POST. Wassel does neither: this feature is read-only and does not request
the write-feed scope.

Request, with the same versioned headers as the adapter's other LinkedIn API calls:

```
GET https://api.linkedin.com/rest/socialActions/{url-encoded shareUrn|ugcPostUrn}/comments?start=0&count=50
Authorization: Bearer {INSERT_TOKEN}
Linkedin-Version: 202610
X-Restli-Protocol-Version: 2.0.0
```

The docs' own URL sample is
`https://api.linkedin.com/rest/socialActions/urn%3Ali%3AugcPost%3A7096759617162018816/comments`.
They recommend a count below 200. Wassel requests one page only, `start=0&count=50`: the first page of up to
50 first-level comments, in the order LinkedIn returns them. If `paging.total` exceeds the returned count, the
screen says how many of the total it is showing and offers the post link to see all of them. With no paging
total it adds no such note.

Documented response from the network-update-social-actions page, used verbatim as a contract fixture:

```json
{
  "paging": { "start": 0, "count": 10, "links": [], "total": 1 },
  "elements": [
    {
      "actor": "urn:li:organization:79988552",
      "commentsSummary": {
        "selectedComments": ["urn:li:comment:(urn:li:ugcPost:7096760097833439232,7102979086045638657)"],
        "totalFirstLevelComments": 1,
        "commentsState": "OPEN",
        "aggregatedTotalComments": 1
      },
      "agent": "urn:li:person:_74NULPy7d",
      "commentUrn": "urn:li:comment:(urn:li:ugcPost:7096760097833439232,7102976128625123328)",
      "created": { "actor": "urn:li:organization:79988552", "impersonator": "urn:li:person:_74NULPy7d", "time": 1693481475980 },
      "id": "7102976128625123328",
      "lastModified": { "actor": "urn:li:organization:79988552", "impersonator": "urn:li:person:_74NULPy7d", "time": 1693481475980 },
      "message": { "attributes": [], "text": "Test comment" },
      "object": "urn:li:ugcPost:7096760097833439232"
    }
  ]
}
```

Second documented sample, from comments-api: a member comment with image content. The docs sample has a
trailing-comma slip; this is the same sample as valid JSON, also used as a contract fixture:

```json
{
  "elements": [
    {
      "actor": "urn:li:person:A8xe03Qt10",
      "commentUrn": "urn:li:comment:(urn:li:activity:6631349431612559360,6636062862760562688)",
      "created": { "actor": "urn:li:person:A8xe03Qt10", "time": 1582160678569 },
      "id": "6636062862760562688",
      "lastModified": { "actor": "urn:li:person:A8xe03Qt10", "time": 1582160678569 },
      "likesSummary": {
        "aggregatedTotalLikes": 1,
        "selectedLikes": ["urn:li:like:(urn:li:person:A8xe03Qt10,urn:li:comment:(urn:li:activity:6631349431612559360,6636062862760562688))"],
        "likedByCurrentUser": true,
        "totalLikes": 1
      },
      "message": { "attributes": [], "text": "Comment with comment-image media" },
      "content": [
        { "type": "IMAGE", "entity": { "image": "urn:li:image:C552CAQGu16obsGZENQ" } }
      ],
      "object": "urn:li:activity:6631349431612559360"
    }
  ]
}
```

The docs warn: "If no comments or likes are available for a share, a request to fetch comments or shares
returns 404 - Not Found." Only this comments GET treats 404 as an empty comment list; other adapter calls
retain their normal error handling.

Actor types are `urn:li:person` for a member's own comment and `urn:li:organization` or
`urn:li:organizationBrand` for a comment on behalf of an organization. The API returns only the commenter's
URN, never a name. LinkedIn's Profile API page
(https://learn.microsoft.com/en-us/linkedin/shared/integrations/people/profile-api, read 2026-11-16;
`updated_at` 2026-04-30) says use is "restricted to those developers approved by LinkedIn" and
"You may never store data returned from the Profile API for members other than the authenticated member."

Wassel therefore shows each comment's text, creation time and author kind only: "LinkedIn member"; the
connected Page's own already-saved display name when the organization id matches (or "Your Page" without a
name); "A LinkedIn Page"; or "Another author" for an unknown or missing actor type. It shows no member name, photo, headline, profile URL or URN and makes no
Profile API lookup. It does not render comment images, only a note to open the post on LinkedIn. It shows
first-level comments and `commentsSummary.aggregatedTotalComments` as a reply count; it never fetches nested
replies. The existing publication `external_url` opens the post on LinkedIn. Comments are fetched live every
time the panel opens and are stored nowhere: no table, cache, or log of comment text or URNs.

---

## 6. Advertising API

### 6.1 Ad accounts

Source: https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-accounts (read 2026-11-11; page `updated_at` 2026-09-16)

- Scopes: `rw_ads` (read/write) or `r_ads` (read). Roles: `ACCOUNT_BILLING_ADMIN`, `ACCOUNT_MANAGER`, `CAMPAIGN_MANAGER`, `CREATIVE_MANAGER`, or `VIEWER` (read-only).
- Limits: up to 5,000 campaigns and 15,000 creatives per ad account.
- `type` must be `BUSINESS` when creating through the API. `ENTERPRISE` is reserved.
- `status` values: `ACTIVE` (default), `CANCELED`, `DRAFT`, `PENDING_DELETION`, `REMOVED`.

Create (docs sample) is `POST https://api.linkedin.com/rest/adAccounts`:

```json
{
    "currency": "USD",
    "name": "Company A",
    "notifiedOnCampaignOptimization": true,
    "notifiedOnCreativeApproval": true,
    "notifiedOnCreativeRejection": true,
    "notifiedOnEndOfCampaign": true,
    "reference": "urn:li:organization:2414183",
    "type": "BUSINESS"
}
```

Response: "The Ad Account ID is returned back in the `x-restli-id` response header."

Search: `GET https://api.linkedin.com/rest/adAccounts?q=search&search=(type:(values:List(BUSINESS)),status:(values:List(ACTIVE,CANCELED)))&sortOrder=DESCENDING`. Pagination is cursor-based (`pageSize` up to 1000, with `pageToken` taken from `metadata.nextPageToken`).

#### Test ad account (docs sample)

```json
{
        "currency": "USD",
        "name": "NAME_OF_T_ACCOUNT",
        "notifiedOnCampaignOptimization": true,
        "notifiedOnCreativeApproval": true,
        "notifiedOnCreativeRejection": true,
        "notifiedOnEndOfCampaign": true,
        "reference": "urn:li:organization:2414183",
        "type": "BUSINESS",
        "test": true
}
```

How test accounts behave, per the docs:
- "you can only create one test Ad Account per developer application." A second attempt returns `TEST_ACCOUNT_LIMIT_REACHED`.
- Test accounts can only be created through the API, not in Campaign Manager. An existing account cannot be converted to a test account.
- Creatives are never served and are "auto-rejected in the review process." Test accounts need no billing details and incur no costs.
- "No reporting data is available from `/adAnalytics` for test campaigns."
- Audience segment upload is not supported, and only BUSINESS accounts can be test accounts.

### 6.2 Campaign groups

Source: https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-campaign-groups (read 2026-11-11; page `updated_at` 2026-09-16)

- "Campaign groups can be created in `ACTIVE` or `DRAFT` state. Can be changed from `ACTIVE` to `ARCHIVED` or `PAUSED`."
- `status` values: `ACTIVE`, `ARCHIVED`, `CANCELLED` (not settable), `DRAFT`, `PAUSED`, `PENDING_DELETION`, `REMOVED`.
- `totalBudget.amount` is a BigDecimal string, and `totalBudget.currencyCode` must match the account currency. `runSchedule.end` is required if `totalBudget` is set. `runSchedule` values are epoch milliseconds.
- Limits: 5,000 campaigns per account and 2,000 campaigns per non-default campaign group. A default group is auto-created with each account.
- Only DRAFT campaign groups can be DELETEd. Any other group must be set to `PENDING_DELETION`.

Create (docs sample) is `POST https://api.linkedin.com/rest/adAccounts/512352200/adCampaignGroups`:

```json
{
    "account": "urn:li:sponsoredAccount:512352200",
    "name": "CampaignGroup1",
    "runSchedule": {
        "end": 9876543210123,
        "start": 1234567890987
    },
    "status": "ACTIVE",
    "totalBudget": {
        "amount": "60000.00",
        "currencyCode": "USD"
    }
}
```

Create response: **NOT IN DOCS** for the single create on this page. The batch create response elsewhere uses `{status:201, id, location}`.

Update status (docs sample) is `POST .../adAccounts/{adAccountId}/adCampaignGroups/{adCampaignGroupId}`:

```json
{
    "patch": {
        "$set": {
            "status": "DRAFT"
        }
    }
}
```

### 6.3 Campaigns

Source: https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-campaigns (read 2026-11-11; page `updated_at` 2026-10-14)

Limitations: 5,000 campaigns per account, at most 1,000 concurrently `ACTIVE`. Each campaign can have at most 15 active and 85 inactive creatives. "Paused campaigns are considered active until their designated end times."

Key fields (from the schema table):
- `account` (required)
- `campaignGroup` (required)
- `type`: `TEXT_AD`, `SPONSORED_UPDATES`, `SPONSORED_INMAILS` or `DYNAMIC`
- `costType`: `CPM`, `CPC` or `CPV`
- `dailyBudget.amount` / `.currencyCode`: "True, unless totalBudget is provided"
- `totalBudget.amount` / `.currencyCode`: "Maximum amount to spend over the life of the campaign ... Deprecated for campaigns not using lifetime pacing." Use it with `pacingStrategy: LIFETIME` and a `runSchedule.end`.
- `unitCost.amount` (required): the bid, target cost or cost cap
- `locale.country` / `.language` (required)
- `offsiteDeliveryEnabled` (required, no default)
- `politicalIntent` (required): `POLITICAL`, `NOT_POLITICAL` or `NOT_DECLARED`
- `objectiveType`: `BRAND_AWARENESS`, `ENGAGEMENT`, `JOB_APPLICANTS`, `LEAD_GENERATION`, `WEBSITE_CONVERSIONS`, `WEBSITE_VISITS` or `VIDEO_VIEWS`
- `runSchedule.start` / `.end`: epoch ms
- `status`: `ACTIVE`, `PAUSED`, `ARCHIVED`, `COMPLETED`, `CANCELED`, `DRAFT` ("still being edited and not eligible for serving. Some validation will be postponed until the campaign is activated"), `PENDING_DELETION` or `REMOVED`

Create (docs sample) is `POST https://api.linkedin.com/rest/adAccounts/518121035/adCampaigns`. Note that the sample uses `"status": "ACTIVE"`; Wassel should send `"DRAFT"` or `"PAUSED"` instead.

```json
{
    "account": "urn:li:sponsoredAccount:518121035",
    "campaignGroup": "urn:li:sponsoredCampaignGroup:635137195",
    "audienceExpansionEnabled": false,
    "costType": "CPC",
    "connectedTelevisionOnly": false,
    "creativeSelection": "OPTIMIZED",
    "dailyBudget": {
        "amount": "18",
        "currencyCode": "USD"
    },
    "locale": {
        "country": "US",
        "language": "en"
    },
    "name": "Campaign Sponsored update B",
    "offsiteDeliveryEnabled": false,
    "optimizationPreference": {
        "frequencyOptimizationPreference": {
            "timeSpan": {
                "duration": 7,
                "unit": "DAY"
            },
            "optimizationType": "MAX_FREQUENCY",
            "frequency": 10
        }
    },
    "runSchedule": {
        "end": 9876543210123,
        "start": 1234567890987
    },
    "targetingCriteria": {
        "include": {
            "and": [
                {
                    "or": {
                        "urn:li:adTargetingFacet:locations": [
                            "urn:li:geo:103644278"
                        ]
                    }
                }
            ]
        }
    },
    "type": "SPONSORED_UPDATES",
    "unitCost": {
        "amount": "15",
        "currencyCode": "USD"
    },
    "status": "ACTIVE"
}
```

- Response: other create samples on the same page say "A successful response returns a `201 Created` HTTP status code with the ID in the `x-restli-id` response header."
- Whether a campaign can be *created* directly in `PAUSED`: **NOT IN DOCS** (the page does not say so explicitly). The error catalogue does say "ONLY_DRAFT_CAMPAIGNS_ALLOWED_IN_DRAFT_CAMPAIGN_GROUPS."
- To update (activate or pause): `POST .../adAccounts/{adAccountId}/adCampaigns/{campaignID}` with `X-RestLi-Method: PARTIAL_UPDATE` and a `{"patch":{"$set":{...}}}` body.
- Budget behaviour: daily budgets reset at midnight UTC. With daily budget and lifetime pacing, "LinkedIn can charge you up to 150% of your daily budget" on a single day.
- **UI requirement:** apps that use targeting must show this notice: "LinkedIn tools may not be used to discriminate based on personal characteristics such as gender, age, race, or ethnicity." with a link to https://www.linkedin.com/help/lms/answer/86856.
- A minimum budget is not stated on the campaign page. The error-response examples show "/Campaign/totalBudget/amount value 31.0 cannot be lower than 100.00", but the actual minimum per currency is **NOT IN DOCS** on the pages read.

### 6.4 Creatives

Source: https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-creatives (read 2026-11-11; page `updated_at` 2026-10-14)

- Endpoint: `/rest/adAccounts/{adAccountId}/creatives`. This replaces adCreativesV2.
- `content.reference` must be an `adInMailContent`, `share` or `ugcPost` URN. Inline content is also possible with `?action=createInline`.
- `intendedStatus` values: `ACTIVE`, `PAUSED`, `DRAFT`, `ARCHIVED`, `CANCELED`, `PENDING_DELETION`, `REMOVED`. Parent status overrides it.
- `review` (read-only) starts "when the creative is activated (i.e., moves from draft state to active state)."
- `isServing` is a read-only boolean.
- "You can't pause an ad creative in review." Trying returns 400.

Batch create referencing an existing post (docs sample) is `POST .../adAccounts/{adAccountId}/creatives` with `X-RestLi-Method: BATCH_CREATE`:

```json
{
  "elements": [
    {
      "content": {
        "reference": "urn:li:share:6778045555198214144"
      },
      "campaign": "urn:li:sponsoredCampaign:360035215",
      "intendedStatus": "DRAFT"
    },
    {
      "content": {
        "reference": "urn:li:share:6778045555198214144"
      },
      "campaign": "urn:li:sponsoredCampaign:360035215",
      "intendedStatus": "DRAFT"
    }
  ]
}
```

Inline create (docs sample) is `POST https://api.linkedin.com/rest/adAccounts/521124266/creatives?action=createInline`:

```json
{
  "creative": {
    "inlineContent": {
      "post": {
        "adContext": {
          "dscAdAccount": "urn:li:sponsoredAccount:521124266",
          "dscStatus": "ACTIVE"
        },
        "author": "urn:li:organization:5803528",
        "commentary": "commentary about the post",
        "visibility": "PUBLIC",
        "lifecycleState": "PUBLISHED",
        "isReshareDisabledByAuthor": false,
        "content": {
          "media": {
            "title": "Title of the video",
            "id": "urn:li:video:C5510AQEdAeAosOmbOw"
          }
        }
      }
    },
    "campaign": "urn:li:sponsoredCampaign:362490515",
    "intendedStatus": "ACTIVE"
  }
}
```

The response echoes the creative and adds `"dscName"` and `"name"`. Status is "`201 Created`" and the ID is in `x-restli-id` (e.g. `urn:li:sponsoredCreative:120491345`).

Activate a creative (docs sample) is `POST .../adAccounts/{adAccountId}/creatives/{encoded creative URN}` with `X-RestLi-Method: PARTIAL_UPDATE`:

```json
{
  "patch": {
    "$set": {
      "intendedStatus": "ACTIVE"
    }
  }
}
```

Success returns `204`.

### 6.5 Ad analytics (reporting)

Source: https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads-reporting/ads-reporting (read 2026-11-11; page `updated_at` 2026-06-24)
Source: https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads-reporting/ads-reporting-schema (read 2026-11-11; page `updated_at` 2026-11-04)

- Scope: `r_ads_reporting`.
- Finders: `q=analytics` (one pivot), `q=statistics` (up to 3 pivots) and `q=attributedRevenueMetrics`.
- `fields` request up to 20 metrics. "Otherwise, only `impressions` and `clicks` are returned by default."
- `timeGranularity` values: `ALL`, `DAILY`, `MONTHLY`, `YEARLY`.
- `dateRange` is in UTC, with inclusive start and end, e.g. `dateRange=(start:(year:2024,month:5,day:28),end:(year:2024,month:9,day:30))`.

Metric definitions (from the schema page):
- `costInLocalCurrency` (BigDecimal): "Cost in the account's local currency based on the pivot and timeGranularity." It is returned as a **string** (e.g. `"19.91833"`).
- `costInUsd` (BigDecimal): cost in USD.
- `impressions` (long): "The number of times members were shown the ads."
- `clicks` (long): "The count of chargeable clicks."

Sample request (docs):

```
GET https://api.linkedin.com/rest/adAnalytics?q=analytics&dateRange=(start:(year:2024,month:5,day:28),end:(year:2024,month:9,day:30))&timeGranularity=DAILY&accounts=List(urn%3Ali%3AsponsoredAccount%3A502840441)&pivot=MEMBER_COMPANY&fields=externalWebsiteConversions,dateRange,impressions,landingPageClicks,reactions,shares,costInLocalCurrency,pivotValues
```

Sample response (docs, partial: the second element is omitted here):

```json
{ "elements": [
        {
            "pivotValues": [
                   "urn:li:organization:1111"
             ] ,
            "dateRange": {
                "start": {
                    "month": 5,
                    "year": 2024,
                    "day": 28
                },
                "end": {
                    "month": 5,
                    "year": 2024,
                    "day": 28
                }
            },
            "landingPageClicks": 0,
            "costInLocalCurrency": "0.0",
            "impressions": 6,
            "shares": 0,
            "externalWebsiteConversions": 0,
            "reactions": 0
        }]}
```

Wassel's per-campaign daily query uses the same documented syntax with `pivot=CAMPAIGN`:
`GET https://api.linkedin.com/rest/adAnalytics?q=analytics&pivot=CAMPAIGN&timeGranularity=DAILY&dateRange=(start:(year:2026,month:11,day:1))&campaigns=List(urn%3Ali%3AsponsoredCampaign%3A{id})&fields=dateRange,pivotValues,impressions,clicks,costInLocalCurrency`

Restrictions from the docs:
- No pagination, and the response is limited to 15,000 elements.
- An empty response means either no activity or no read access.
- Performance metrics are "near real-time". Demographic metrics lag 12 to 24 hours.
- Throttling: "45 million metric values" per 5-minute window, returned as 429 `TOO_MANY_REQUESTS`.
- A 414 response means the URL is too long, so use query tunneling.
- Retention: performance data is kept 10 years and demographic data 2 years. `timeGranularity=ALL` outside the 6-month daily window is rounded to month boundaries.
- Errors: 400 `MISSING_FIELD`, `INVALID_VALUE_FOR_FIELD`, `START_DATE_AFTER_END_DATE`, `DATE_TOO_EARLY`; 401 `EMPTY_ACCESS_TOKEN`; 403 `USER_NOT_AUTHORIZED`; 404; 414; 429; 500; 503.

---

## 7. Rate limits

Source: https://learn.microsoft.com/en-us/linkedin/shared/api-guide/concepts/rate-limits (read 2026-11-11; page `updated_at` 2025-08-20)

- Limits are per 24 hours and reset at **midnight UTC**. There are two kinds: an **Application** limit and a **Member** (per member per app) limit.
- Rate-limited calls return **429**.
- "Standard rate limits are not published in documentation." You can see them in Developer Portal, then the app, then the Analytics tab, only for endpoints you called at least once today (UTC).
- An email alert is sent at 75% of the app-level quota, with a delay of 1 to 2 hours.
- The Community Management Development tier has published hard caps (500 per app per day, 100 per member per day): see section 3.

## 8. Error format (adAccounts, adCampaignGroups, adCampaigns)

Source: https://learn.microsoft.com/en-us/linkedin/marketing/error-responses (read 2026-11-11)

New schema fields: `message`, `serviceErrorCode`, `status`, `code`, `errorDetailType` (`com.linkedin.common.error.BadRequest`) and `errorDetails.{inputErrors[], conditionalInputErrors[]}`. Each error carries `input.inputPath.fieldPath`, `input.value`, `code`, `description` and optional min and max values. The docs sample:

```json
{
    "message": "/Campaign/totalBudget/amount cannot be set to 10; it cannot be lower than /Campaign/dailyBudget/amount 50",
    "serviceErrorCode": 10007,
    "status": 400,
    "code": "CONDITIONAL_VALUE_TOO_LOW",
    "errorDetailType": "com.linkedin.common.error.BadRequest",
    "errorDetails": {
        "conditionalInputErrors": [
            {
                "input": {
                    "value": {
                        "decimalValue": "10"
                    },
                    "inputPath": {
                        "fieldPath": "/Campaign/totalBudget/amount"
                    }
                },
                "minValue": "50",
                "code": "CONDITIONAL_VALUE_TOO_LOW",
                "description": "/Campaign/totalBudget/amount cannot be set to 10; it cannot be lower than /Campaign/dailyBudget/amount 50",
                "relatedInputs": [
                    {
                        "value": {
                            "decimalValue": "50"
                        },
                        "inputPath": {
                            "fieldPath": "/Campaign/dailyBudget/amount"
                        }
                    }
                ]
            }
        ]
    }
}
```

Other endpoints use the older `{message, serviceErrorCode, status}` shape.

---

## 9. Gotchas for Wassel

1. **Money is a decimal string in account currency, not micros.** `"amount": "60000.00"`, and `costInLocalCurrency` comes back as a string. The currency must match the ad account currency (`CURRENCY_MISMATCH`).
2. **The 202511 version sunsets 2026-11-16.** Pin `Linkedin-Version: 202610` and plan to bump it at least yearly. A missing header returns 400 `VERSION_MISSING`, and an inactive version returns 426.
3. **The Development tier is tightly capped.** Community Management allows 500 calls per app per day, 100 per member per day, and no BATCH_GET. Advertising allows edits on 5 ad accounts and only 1 API-created test account.
4. **A rejected app cannot re-apply.** You need a new app, and Page super-admin verification of the app is mandatory.
5. Campaigns require `politicalIntent`, `offsiteDeliveryEnabled`, `locale`, `unitCost` and `campaignGroup`. `totalBudget` on a campaign is deprecated unless `pacingStrategy: LIFETIME` is used. For a lifetime cap, use the campaign-group `totalBudget` plus `runSchedule.end`.
6. Creating as `DRAFT` is the documented safe state for both groups and campaigns. Creative review starts only when the creative moves from DRAFT to ACTIVE.
7. A test ad account produces **no analytics data**, so reporting code cannot be verified against a test account.
8. Rate limits are not published. You can only read them in the Developer Portal after making calls.
9. The discrimination notice text must be shown in the UI wherever targeting is offered.
10. Posts return the ID only in the `x-restli-id` header, with no body.

---

## 10. Ads writes (B14 LinkedIn, B24)

Read with WebFetch on 2026-11-17 (Marketing version picker default `li-lms-2026-10`; header `Linkedin-Version: 202610`,
`X-Restli-Protocol-Version: 2.0.0` on every call). Built to these pages with fakes only, **not observed live**.

| Page | URL | `updated_at` |
| --- | --- | --- |
| Ad Account Users | https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-account-users | 2026-06-24 |
| Ad Accounts | https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-accounts?view=li-lms-2026-10 | 2026-11-16 |
| Campaign Groups | https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-campaign-groups?view=li-lms-2026-10 | 2026-09-16 |
| Campaigns | https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-campaigns?view=li-lms-2026-10 | 2026-11-16 |
| Creatives | https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-creatives?view=li-lms-2026-10 | 2026-10-14 |
| Ads reporting | section 6.5 above | 2026-06-24 / 2026-11-04 |
| Bing geo / targeting typeahead | https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/advertising-targeting/bing-geo-migration-guide | 2026-08-26 |
| Locales | https://learn.microsoft.com/en-us/linkedin/shared/references/reference-tables/language-codes | 2022-04-06 |
| Billing admin (help) | https://www.linkedin.com/help/lms/answer/a496075 | "1 year ago" |
| Monthly invoicing (help) | https://www.linkedin.com/help/lms/answer/a421456 | "1 year ago" |

### 10.1 The calls Wassel makes (and nothing else)

`permitsLinkedinAdsWasselPays` (`src/lib/isolation/linkedinAdsWasselPays.ts`) admits exactly these, with exactly
these query keys; the caller then binds the ad account in the path or query to the chosen account (client token)
or to an account where Wassel was read back as billing admin (Wassel token).

| # | Call | Doc sample | Used for |
| --- | --- | --- | --- |
| 1 | `GET /rest/adAccountUsers?q=authenticatedUser` | "Find Ad Accounts by Authenticated User" | The member's ad accounts and its `role` on each, for the choice. |
| 2 | `GET /rest/adAccounts/{id}` | "Fetch Ad Account" | `name`, `currency`, `status`, `type`, `test`, `servingStatuses`. |
| 3 | `GET /rest/adAccountUsers?q=accounts&accounts=urn:li:sponsoredAccount:{id}` | "Find Ad Account Users by Accounts" | B24 "Check again": who holds `ACCOUNT_BILLING_ADMIN`. |
| 4 | `POST /rest/adAccounts/{id}/adCampaignGroups`, `X-RestLi-Method: BATCH_CREATE` | "Batch Create Campaign Groups" | One campaign group per Wassel campaign. |
| 5 | `POST /rest/adAccounts/{id}/adCampaigns` | Campaign create sample | The campaign; id from `x-restli-id`. |
| 6 | `POST /rest/adAccounts/{id}/creatives`, `X-RestLi-Method: BATCH_CREATE` | "Batch Create Ad Creatives" | One creative sponsoring an existing Page post. |
| 7 | `POST /rest/adAccounts/{id}/creatives/{encoded urn}`, `PARTIAL_UPDATE` | "Update a Creative" | `intendedStatus: ACTIVE` at turn-on. |
| 8 | `POST /rest/adAccounts/{id}/adCampaigns/{campaignId}`, `PARTIAL_UPDATE` | "Update a campaign" | `status: ACTIVE` (turn on) or `PAUSED`. |
| 9 | `GET /rest/adAccounts/{id}/adCampaigns/{campaignId}` | "Get a campaign" | Status recheck; outside campaign's `name`. |
| 10 | `GET /rest/adAnalytics?q=analytics&pivot=CAMPAIGN&timeGranularity=DAILY&dateRange=…&campaigns=List(…)&fields=dateRange,pivotValues,impressions,clicks,costInLocalCurrency` | 6.5 | Daily cost of one Wassel campaign. |
| 11 | The same with `accounts=List(urn:li:sponsoredAccount:{id})` in place of `campaigns` | 6.5 sample | Outside-spend check across the account. |
| 12 | `GET /rest/adTargetingEntities?q=typeahead&facet=urn:li:adTargetingFacet:locations&query=…&queryVersion=QUERY_USES_URNS&locale.language=en&locale.country=US` | Bing geo guide | Location search; LinkedIn asks partners for a search box, not a list. |

Never sent: any `adAccountUsers` write (PUT/POST/DELETE), any `adAccounts` write, group updates, DELETE, search
finders, `createInline`, `q=statistics`, `costInUsd`.

### 10.2 Fields, each from the pages above

**Campaign group (call 4)**, the create sample's own keys: `account`, `name` (≤ 200 UTF-8 bytes, cut on a
character), `runSchedule.start`/`end` (epoch ms; `end` "required if totalBudget is set"), `status: "ACTIVE"`
("Campaign groups can be created in ACTIVE or DRAFT state"), `totalBudget.amount` (two-decimal string) and
`currencyCode: "SAR"` ("must match the ISO currency code of the account"). The group's total budget is the
lifetime cap. It is ACTIVE so its DRAFT campaign may sit in it (the error list includes
`ONLY_DRAFT_CAMPAIGNS_ALLOWED_IN_DRAFT_CAMPAIGN_GROUPS`); nothing in it serves while the campaign is DRAFT.
Response: `{"elements":[{"location":…,"status":201,"id":"…"}]}`; any other shape is unclear.

**Campaign (call 5)**: `account`, `campaignGroup`, `audienceExpansionEnabled: false`, `costType: "CPC"`,
`creativeSelection: "OPTIMIZED"` (all as in the create sample); `locale` `{country:"AE",language:"ar"}` or
`{country:"US",language:"en"}` (the supported-locale table lists `ar_AE` and `en_US`); `name`;
`offsiteDeliveryEnabled: false` (required, no default); `optimizationTargetType: "MAX_CLICK"` (auto-bidding:
"without an advertiser specifying bid"); `pacingStrategy: "LIFETIME"` with `totalBudget` and
`runSchedule.start`/`end` ("Use a Total Budget with a Fixed Schedule … you spend no more than the full budget");
`politicalIntent: "NOT_POLITICAL"` (required); `status: "DRAFT"` ("not eligible for serving");
`targetingCriteria.include.and[0].or["urn:li:adTargetingFacet:locations"]` with 1–10 `urn:li:geo:{id}` from
call 12; `type: "SPONSORED_UPDATES"`; `unitCost {amount:"0", currencyCode:"SAR"}` (required, "default=0"; the
docs say "if `unitCost` is `0`, the campaign does not deliver" for manual, target-cost or cost-cap bidding, and
say nothing of auto-bidding: **NOT IN DOCS**, to confirm on the test account). `objectiveType` is
omitted: the page spells it both `WEBSITE_VISIT` and `WEBSITE_VISITS`, and it is optional (Sponsored Updates
default to website visits). Response: `201 Created`, id in `x-restli-id` (plain id or campaign URN accepted; a
201 without it is unclear).

**Creative (call 6)**: `{"elements":[{"content":{"reference":"urn:li:share:{id}|urn:li:ugcPost:{id}"},"campaign":
"urn:li:sponsoredCampaign:{id}","intendedStatus":"DRAFT"}]}`, as in the batch sample. Review "is started when the
creative is activated", so it waits for turn-on. Response `elements[0].id` = `urn:li:sponsoredCreative:{id}`.
The client pastes the post's `linkedin.com/feed/update/urn:li:share:…` link or its URN.

**Turn on (calls 7, 8)**: creative `{"patch":{"$set":{"intendedStatus":"ACTIVE"}}}` (204), then campaign
`{"patch":{"$set":{"status":"ACTIVE"}}}`. **Pause**: `{"patch":{"$set":{"status":"PAUSED"}}}`. A campaign still
DRAFT at LinkedIn is read (call 9) and counts as paused; no pause is sent. "You can't pause an ad creative in
review", so Wassel pauses the campaign, never the creative.

**Reporting (calls 10, 11)**: `costInLocalCurrency` (BigDecimal string, the account currency), `impressions`,
`clicks`, `dateRange.start` and `pivotValues[0]` = `urn:li:sponsoredCampaign:{id}`. `dateRange` is UTC and
inclusive, so LinkedIn spend days are **UTC days**, not Riyadh days. A row outside the asked range, an unparsable
cost or a repeated day is refused. "An empty response means either no activity or no read access."

**Billing admin (call 3)**: each element's `account`, `role` and `user`. LinkedIn: "There should be ONLY ONE USER
with the ACCOUNT_BILLING_ADMIN role in an account." Wassel counts as billing admin only when exactly one element
holds that role and its `user` equals `APP_LINKEDIN_ADS_BILLING_ADMIN_PERSON`. `servingStatuses` from call 2
shows `BILLING_HOLD` while the account waits for the new billing admin's payment details.

### 10.3 What LinkedIn does not document (NOT IN DOCS)

- An API for the client (or Wassel) to make Wassel's member billing admin. The Ad Account Users API documents
  creating users with a role, but not assigning `ACCOUNT_BILLING_ADMIN`, and the help page does it only in
  Campaign Manager. So B24 is a guided screen plus a read-back. Asked as L3.
- Whether a Business Manager (rather than a member) can be the billing admin through the API; the help page on
  billing admins does not cover Business Manager. Wassel's billing admin is therefore a member, `urn:li:person:…`.
- The single (non-batch) campaign-group create response; the batch create is used because its response is
  documented.
- Minimum budgets or bids per currency, and whether a campaign may be created directly as PAUSED.
- A refresh flow for Wassel's own member token: "Programmatic refresh tokens are available for a limited set of
  partners." `APP_LINKEDIN_ADS_WASSEL_ACCESS_TOKEN` lasts 60 days and must be renewed by the owner.
- Saudi Arabia's `urn:li:geo` id: not on any page read; it comes from the typeahead at campaign creation.

## Provider requirements for a live test

1. **A verified LinkedIn Developer app** associated with Wassel’s Page and operated by its registered legal entity. Check any existing app before creating one. It needs a verified work email, legal name, registered address, website, privacy policy and Wassel branding.
2. **App verification** by a super admin of Wassel's LinkedIn Page.
3. **Community Management API Development** access for the Page workflow. The **Standard** request needs the working screencast, reviewer test credentials and privacy policy. If an existing Advertising app lacks Community Management, follow LinkedIn’s [same-Page verification and transfer process](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview#frequently-asked-questions).
4. **Advertising API** access request (for `rw_ads` and `r_ads_reporting`). Standard tier, if Wassel needs more than 5 editable ad accounts or wants to create real accounts through the API, is requested by support ticket.
5. Registered HTTPS redirect URL(s) for the OAuth callback.
6. For real delivery and reporting: a real BUSINESS ad account in Campaign Manager (the Development tier cannot create real accounts through the API), with billing set up, and the authenticated member holding a role on it.

**Is there a sandbox that works without a new account or app?** No. Every documented path needs a LinkedIn
Developer app with at least one approved product. Once the Advertising API is approved, **one test ad
account per app** can be created through the API. It accepts campaign groups, campaigns and creatives
with no billing and no charge. But creatives are auto-rejected, nothing serves, and `/adAnalytics`
returns no data. For organic posts there is **no documented test or sandbox mode**: posts go to the real
Page (NOT IN DOCS: any organic sandbox).
