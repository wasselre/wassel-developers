# bundle.social (the bridge) and each platform's publishing route

Status: built to the published spec, not observed live. Read 13 November 2026.

## Why there is a bridge

Owner decision, 13 November 2026: clients post through bundle.social at first, until each platform
approves Wassel's own connection. Wassel's own connection for all six platforms is built at the same
time, and each platform switches to it on its own when its approval arrives. This replaces the
"no bundle.social" line in `platform-applications.md` §1.

## How a platform's route is chosen (`api/_lib/instagram/route.ts`)

For each of Instagram, Facebook, TikTok, Snapchat, LinkedIn and X, in this order:

1. **Wassel's own connection (`in_house`)** when its switch is on and the company has exactly one
   healthy, unexpired connected account for it in `app_social_connections` with the posting scopes.
2. **The bridge (`bundle`)** when `config/social-adapters.json` names `"bundle"` for the platform,
   this company's bundle.social team is set (`BUNDLE_SOCIAL_API_KEY`, `BUNDLE_SOCIAL_TEAM_ID`,
   `BUNDLE_SOCIAL_ORGANIZATION_ID`), and the team holds one account of that type.
3. **Unavailable**, with a reason: `publishing_off`, `connect_account`, `several_accounts`,
   `in_house_blocked` (a gap in the platform's published spec stops Wassel's own sign-in; today X's
   code exchange), `bridge_account_missing`, `bridge_unreachable`, `not_available`.

Every queued post keeps its route: an in-house post's destination carries
`bundle_account_id = "inhouse:<connection id>"` and `connection_id` (migration `20261112301400`), so a
post is always followed on the route it was sent on, even if the platform's route changes later.

| Switch | Where | Default |
| --- | --- | --- |
| Automatic publishing (both routes) | `config/bundle-social.json` `automaticPublishingEnabled` + env `APP_INSTAGRAM_ENABLED=true`, service key, `CRON_SECRET` | off |
| Instagram and Facebook, own connection | `config/social-adapters.json` `metaOrganicEnabled` + env `APP_META_ORGANIC_ENABLED=true` | off |
| TikTok, own connection | `config/ad-platforms.json` `tiktok.organicEnabled` + env `APP_TIKTOK_ENABLED=true` | off |
| Snapchat, own connection | `snapchat.organicEnabled` + `snapchatAllowlisted` + env `APP_SNAPCHAT_ENABLED=true` | off |
| LinkedIn, own connection | `linkedin.organicEnabled` + env `APP_LINKEDIN_ENABLED=true` | off |
| X, own connection | `x.organicEnabled` + env `APP_X_ENABLED=true`; also needs X's code exchange (spec gap) | off |
| Bridge per platform | `config/social-adapters.json`: `"bundle"` or `"none"` | Instagram, TikTok, Snapchat `bundle`; Facebook, LinkedIn, X `none` |

The bridge needed bundle.social before anything else ran; it no longer does. A company with no
bundle.social settings can post through Wassel's own connections alone.

## Posting at the time, and following each post

- The bridge hands the post to bundle.social with its time; bundle.social posts it.
- Wassel's own connection posts at the time itself: the queued post waits (`WAITING`) and the
  publishing check that runs after the time sends it once. A post whose time passed more than a day
  ago is not sent; it is marked for attention so it can be scheduled again.
- Each post is checked until it is published or failed: bundle's get-post, or the platform's own
  status read (Instagram container and media, Facebook post, TikTok `status/fetch`, LinkedIn post).
  Snapchat and X have no reviewed status read; a post whose answer was unclear is marked "check it on
  the platform" in plain words and is never posted twice.
- A published post records the platform's post id, the time, and the link when the platform gave one
  on its own host. A failure records the reason in plain words (bundle's `errorsVerbose` user-facing
  message or `errors` text for the bridge).

## bundle.social API fields used (bridge)

Sources (read 13 November 2026):
- Platform parameters: https://info.bundle.social/api-reference/platform-parameters.md
- Get post: https://info.bundle.social/api-reference/client/post/get-post.md
- Create post: https://info.bundle.social/api-reference/client/post/create-post.md
- Index: https://info.bundle.social/llms.txt

Base `https://api.bundle.social/api/v1`, header `x-api-key`. Routes used are unchanged and listed in
`api/_lib/instagram/provider.ts` (`/team/<id>`, `POST /post/`, `POST /upload/from-url`,
`GET /post/reference-key/<key>`, `GET|DELETE /post/<id>`, `GET /analytics/post`).

Account `type` values used: `INSTAGRAM`, `FACEBOOK`, `TIKTOK`, `SNAPCHAT`, `LINKEDIN`, `TWITTER` (X).
Post `status`: `DRAFT`, `SCHEDULED`, `POSTED`, `ERROR`, `DELETED`, `PROCESSING`, `REVIEW`, `RETRYING`.
Post fields read: `id`, `teamId`, `organizationId`, `referenceKey`, `postDate`, `postedDate`, `status`,
`errors` (one nullable string per platform), `errorsVerbose` (per platform: `userFacingMessage`,
`errorMessage`, ...), `externalData` (per platform: `id`, `permalink`, ...), `socialAccounts`.

New post `data` blocks (Instagram, TikTok and Snapchat are unchanged):

| Key | Fields sent | Rules checked before sending |
| --- | --- | --- |
| `FACEBOOK` | `type` (`POST`, `REEL`, `STORY`), `text`, `uploadIds` | Story: one file, no text. Reel: the `facebook_reels` placement and one video. Post: images, or one video. |
| `LINKEDIN` | `text` (required, about 3000 characters), `uploadIds` | Text present and at most 3000; images, or one video. |
| `TWITTER` | `text` (about 280 characters), `uploadIds` | At most 280; up to 4 images, or one video. |

Not used: Facebook `link`, `mediaItems`, `nativeScheduleTime`; LinkedIn `link`, `poll`, `privacy`;
X `replySettings`, `isAiGenerated`; TikTok `isBrandContent`, `isOrganicBrandContent` (the TikTok
posting panel applies only to Wassel's own TikTok connection).

## What must happen to prove it live

- Bridge: a bundle.social team for the test company with Facebook, LinkedIn and X accounts, those
  platforms set to `"bundle"`, and one scheduled post each.
- Own connections: each platform's app approval, a connected test account, its switch on, and one
  scheduled post followed to "Published".
