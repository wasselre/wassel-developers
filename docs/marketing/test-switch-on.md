# TEST Connect switch-on for platform-review recordings

## What this turns on

This change turns on the Connect service: start, callback, disconnect, `/api/connect/ad-accounts`, and `/api/connect/google-ads-account`.

- **Meta:** account Connect and the B7 ad-account, Page, and Instagram picker.
- **Google Ads:** account Connect and the campaign-account choice.
- **TikTok:** account Connect and sign-in only. The scope list is unchanged in `api/_lib/connect/platforms.ts`: `video.publish,user.info.basic`. No posting route is on.

This reaches TEST only through `main`. There is no fleet rollout.

The picker has one side effect. Before the client chooses an ad account, Meta campaign, insights, and management routes refuse with the "Choose … first" message. After the choice, they use the chosen client account, Page, and Instagram account through `campaignMetaConfig`, not the environment's account. These routes need `META_APP_ID` and `META_APP_SECRET` on wd-test. The app ID must equal `APP_META_CLIENT_ID`, and the secret must belong to that same app. Every Meta write still needs its own environment flags. This change does not set those flags.

## Why

This supports platform-review recordings M-R1, G-R1, and T-R1. See [`docs/marketing/recordings.md`](recordings.md) and [`docs/app-review/README.md`](../app-review/README.md); both are now on `main`.

## What stays off and why

- **Posting, organic routes, and automatic publishing:** `config/bundle-social.json`, `config/social-adapters.json`, and every ad-platform `organicEnabled` stay off. Exception since 28 November: two Meta values in `config/social-adapters.json` are on in config and still need their env flags; see the last section. `vercel.json` has no cron. Publishing needs its own reviewed change and publishing cron.
- **Ads writes and turn-on:** `config/meta-ads.json` keeps `writesEnabled: false`, and every ad-platform `adsEnabled` stays false. This change does not set `APP_META_DRAFTS_ENABLED`, `APP_META_WORKFLOW_ENABLED`, `APP_META_MANAGE_ENABLED`, or `APP_META_SPENDING_ENABLED`.
- **Later Google and TikTok recordings:** `APP_GOOGLE_ADS_ENABLED` and `google_ads.adsEnabled` are for G-R2 and G-R3 only. `APP_TIKTOK_ENABLED` and `tiktok.organicEnabled` are for T-R2 only. This change does not set them; they remain in "Leave unset".
- **Wallet holds and settlement:** `config/ads-billing.json` stays off.
- **B23 overview, payment dialog, and client fee:** every switch in `src/lib/isolation/metaBilling.ts` stays off. The owner decided on 16 November that there is no client fee.
- **Platform data deletion and erase:** `src/lib/isolation/platformDataDeletion.ts` stays off. Record M-R8 last. This capability needs its own separate switch.
- **X, LinkedIn, and Snapchat Connect:** they are not in this recording batch. LinkedIn and Snapchat also need owner sign-in and secrets.
- **All crons:** `vercel.json` keeps `crons: []`.

## Runtime environment the coordinator sets by hand

| Vercel project | Variable | Value | Status |
| --- | --- | --- | --- |
| wd-test | `APP_CONNECT_ENABLED` | `true` | To set (flag) |
| wd-test | `APP_CONNECT_STATE_SECRET` | Secret | Already set by owner |
| wd-test | `APP_META_CLIENT_ID` | Meta app ID `2643950019445026` (public ID) | Already set by owner; verify present |
| wd-test | `META_APP_ID` | `2643950019445026`; must equal `APP_META_CLIENT_ID` | needed only for campaign actions after a choice; verify present |
| wd-test | `APP_META_CLIENT_SECRET` | Secret | Already set by owner |
| wd-test | `META_APP_SECRET` | Secret; must be the same app's secret | needed only for campaign actions after a choice; verify present |
| wd-test | `APP_META_CONFIG_ID` | `1761920818632709` (configuration "Wassel client connect"; public ID) | Verify present; set if missing. Start answers `not_configured` without it |
| wd-test | `APP_META_DRAFTS_ENABLED` | Flag; M-R5 needs it; this change does not set it | verify; state value |
| wd-test | `APP_META_WORKFLOW_ENABLED` | Flag; M-R5 needs it; this change does not set it | verify; state value |
| wd-test | `APP_META_MANAGE_ENABLED` | Flag; M-R6 needs it; this change does not set it | verify; state value |
| wd-test | `APP_GOOGLE_ADS_CLIENT_ID` | OAuth client ID (public) | Already set by owner |
| wd-test | `APP_GOOGLE_ADS_CLIENT_SECRET` | Secret | Already set by owner |
| wd-test | `APP_TIKTOK_CLIENT_ID` | TikTok client key | Already set by owner; NOT VERIFIED whether the TikTok sandbox has its own client key that must replace it for T-R1 |
| wd-test | `APP_TIKTOK_CLIENT_SECRET` | Secret | Already set by owner; same sandbox caveat |
| wd-test | `APP_ORIGIN` | `https://wd-test-wassel1.vercel.app` | Already part of the deployment binding; do not change |
| wassel-connect | `APP_CONNECT_ENABLED` | `true` | To set (flag); unset today, so the relay answers 503 |
| wassel-connect | `APP_CONNECT_STATE_SECRET` | Secret, same value as wd-test | Already set by owner |
| wassel-connect | `CONNECT_ALLOWED_ORIGINS` | `https://wd-test-wassel1.vercel.app` | To set; a `vercel.app` origin is refused without it |
| wassel-connect | `META_APP_SECRET` | Secret | Already set by owner; used only by data deletion, which stays off |

### Leave unset

On **wd-test**, leave these unset:

- `APP_PLATFORM_DATA_DELETION_ENABLED`
- `APP_META_BILLING_ENABLED`
- `VITE_META_PAYMENT_DIALOG_ENABLED`
- `APP_GOOGLE_ADS_ENABLED`
- `APP_TIKTOK_ENABLED`
- `APP_X_ENABLED`
- `APP_LINKEDIN_ENABLED`
- `APP_SNAPCHAT_ENABLED`
- `APP_INSTAGRAM_ENABLED`
- `APP_META_ORGANIC_ENABLED`
- `APP_ADS_HOLDS_ENABLED`
- `APP_META_SPENDING_ENABLED`

On **wassel-connect**, leave these unset:

- `META_DATA_DELETION_ENABLED`
- `DATA_DELETION_COMPANY_ORIGINS`

Redeploy after changing environment variables. Vercel reads them at deploy time.

Only the owner moves secrets, with `~/Coding/Tools/set-secret.sh <project> <NAME>`. As far as the status file says, no secret is missing for this scope.

The variable names above were checked against `api/_lib/connect/platforms.ts`, `api/connect/*.ts`, and `infra/connect-relay/api/*.ts`. No name differs.

## Provider-side prerequisites (not code)

- **Meta:** `https://connect.wassel.re/callback/meta` is registered as a redirect. Done 15 November.
- **Google:** `https://connect.wassel.re/callback/google_ads` is registered on the OAuth client. Done 16 November. Since 29 November the app is External and In production with the brand verified (live check in `docs/app-review/google-ads.md`), so any Google user can sign in. Until Google approves the `adwords` data-access review, it shows its unverified-app screen first. G-R1 was recorded on 29 November.
- **TikTok:** the Login Kit redirect `https://connect.wassel.re/callback/tiktok` was entered on 15 November, but the app could not be saved until a sandbox demo video is uploaded (status file). NOT VERIFIED that it is saved; check before T-R1.
- **Database:** migrations `20261112301500` (picker) and `20261112301600` (Google/X tokens) are already applied to TEST.

## Rollback

The fastest rollback is to unset `APP_CONNECT_ENABLED` on wd-test and wassel-connect, then redeploy both. Every Connect route answers 503 again. On wd-test, this also stops the picker's campaign routing (RV-1).

The full rollback is `git revert <this commit>` on `main`. TEST follows `main`.

Moving `release` with this config to any other company would first need migration `20261112301500` applied there. Google also needs migration `20261112301600` applied on that company.

Connected accounts stay as rows. Disconnect them in `/m/connections` first if the platform accounts should be released.

## Customers

No other company gets this until `scripts/fleet/rollout.mjs` moves `release`. That command must not run for this change.

## Meta posting and post results in config (28 November, Meta App Review clips 7–10)

Two values in `config/social-adapters.json` are now on. They reach TEST through `main` only. Each also needs its own environment flag on the deployment, so a company without the flag sees no change (`api/_lib/instagram/route.test.ts`, `api/_lib/social/metaPostResults.test.ts`):

- `metaOrganicEnabled: true`. Needs `APP_META_ORGANIC_ENABLED=true` and the picker's `APP_CONNECT_ENABLED=true`. It changes nothing while automatic publishing is off: every channel stays "publishing off" (`api/_lib/instagram/route.ts`).
- `metaPostResultsEnabled: true`. Needs `APP_META_POST_RESULTS_ENABLED=true`. Instagram post results only. `metaFacebookPostResultsEnabled` stays off until `read_insights` is in configuration `1761920818632709`, in the app's permissions and in App Review.

**Switched on later the same day (board M4b, Saad's "Yes, start it"):** `config/bundle-social.json` `automaticPublishingEnabled` and the `/api/cron/instagram` timer in `vercel.json`, with the timer answering before any database read where publishing is not switched on. See "Activation on the test company" in `docs/instagram-publishing.md`. The two risks below were why they first stayed off; the second is fixed, the first is handled by the check before any rollout:

- The committed `false` is what stops an accidentally true `APP_INSTAGRAM_ENABLED` from posting on any company (`docs/instagram-publishing.md`). No fleet script records which customer projects set that flag.
- A timer in `vercel.json` runs on every company's deployment once `release` moves, every 5 minutes. Before 28 Nov it read that company's plan from its database before checking `CRON_SECRET`; now it answers 401/503 first (`instagramCronPreGate`).

Turning them on is the separate activation in `docs/instagram-publishing.md`: the owner's request, the release lock, no stale jobs on TEST, and the image rendition check. Before that:

- Confirm that no customer Vercel project sets `APP_INSTAGRAM_ENABLED=true`.
- Either keep `release` still until both are off again, or first make `/api/cron/instagram` return before the module gate while `runtimeReady()` is false.

Clips 7–9 can post once wd-test has `APP_INSTAGRAM_ENABLED=true` and `CRON_SECRET`. Clip 10 needs a post from clip 7.

**Before any `rollout.mjs` while these are on:** confirm that no customer Vercel project sets `APP_INSTAGRAM_ENABLED`, `APP_META_ORGANIC_ENABLED` or `APP_META_POST_RESULTS_ENABLED` to `true` (names only; on 28 Nov wd-mena had none of them). No fleet script records these flags. With either set, that company would see Meta's columns on Results and need `instagram_manage_insights` at its next Connect, or have the organic Graph permit open (nothing calls it while publishing is off).

| Vercel project | Variable | Value | When |
| --- | --- | --- | --- |
| wd-test | `APP_META_ORGANIC_ENABLED` | `true` | Clips 7–9, with publishing activation |
| wd-test | `APP_INSTAGRAM_ENABLED` | `true` | Clips 7–9 |
| wd-test | `CRON_SECRET` | Secret, 32+ random characters; Saad sets it | Clips 7–9 (the timer's credential) |
| wd-test | `APP_META_POST_RESULTS_ENABLED` | `true` | Clip 10 |
| wd-test | `APP_META_FACEBOOK_POST_RESULTS_ENABLED` | leave unset | Needs `read_insights` first |

Rollback: unset the flags on wd-test and redeploy, or `git revert` this commit.

## X Connect only (29 November, recording X-R1)

`config/social-connect.json` `platforms.x.enabled` is now `true`. It reaches TEST through `main` only; `release` is not moved.

**What it turns on:** a Marketing manager (`marketing.connections_manage`) gets **Connect** on the X card in Marketing → Accounts (`/m/connections`). X's consent screen asks for `tweet.read tweet.write users.read media.write offline.access` with PKCE (S256) and returns through `https://connect.wassel.re/callback/x`. After the token exchange, TEST makes one charged profile lookup, `GET https://api.x.com/2/users/me`, and stores one X `profile` row with its keys in the Vault. A viewer cannot start it. The company's plan must include the `social_publishing` module (X's scopes map to it); without it Connect answers "needs a module that is not in this company's plan". TEST has it (checked 29 Nov). Once connected, the card stays "Connected": nothing re-checks the grant at X, so removing Wassel on X's side shows only at the next posting attempt.

**What stays off:** X posting (`config/ad-platforms.json` `x.organicEnabled: false`, `config/social-adapters.json` `"x": "none"`, no `APP_X_ENABLED` on wd-test), and X Ads (`x.adsEnabled`, `xAdsApproved` and every `config/x-ads.json` switch false). The posting timer cannot send an X post: no X route is selected. On 29 Nov wd-test held no X connections and no open publishing jobs.

**Accounts card fix in the same change:** only an X `profile` decides the X card's status, so a later X Ads sign-in or ad-account row cannot show it as Connected; those rows are labelled "X Ads sign-in" and "X Ads account" (English and Arabic).

**Environment (names only, checked 29 Nov with `vercel env ls`):** wd-test has `APP_CONNECT_ENABLED`, `APP_CONNECT_STATE_SECRET`, `APP_X_CLIENT_ID` and `APP_X_CLIENT_SECRET`; wassel-connect has `APP_CONNECT_ENABLED`, `APP_CONNECT_STATE_SECRET` and `CONNECT_ALLOWED_ORIGINS`. Nothing to set. wd-mena has none of `APP_CONNECT_ENABLED` or `APP_X_*`. After a later `rollout.mjs` its server refuses X Connect, but the X card still shows a Connect button that answers "Account Connect is not available now", as Meta, Google Ads and TikTok already do (the button follows config, not the server's env). Decide this before moving `release`: keep `x` off there or hide Connect where the server has it off.

**Provider side:** X app 33642943 (Pay Per Use, read and write) had `https://connect.wassel.re/callback/x` saved on 22 Nov. Check the credit balance and the USD 5 cap before the Connect: the profile lookup is charged.

**Rollback:** first disconnect every X row in `/m/connections`: once the switch is off the Disconnect button is gone and the key would stay in the Vault. Disconnect deletes Wassel's key only; it does not end the grant at X, which the account holder removes at x.com → Settings → Connected apps. Then set `platforms.x.enabled` back to `false` and run `node scripts/generate-runtime-bindings.mjs`, or `git revert` this commit.

## Google campaigns on TEST (2 December 2026, board E5 stage 1)

Google asked for a new `adwords` demo showing the scope's full use (email of 2 December), so campaigns go on in TEST before approval. Saad's go (2 December): stage 1 only, TEST only, paused campaigns on the Google **test** advertiser 300-022-3874, no real money.

| Where | Setting | Value |
| --- | --- | --- |
| `config/ad-platforms.json` | `platforms.google_ads.adsEnabled` | `true` |
| `config/google-ads-wassel-pays.json` | `campaignsEnabled` | `true` (`clientPaysEnabled`, `wasselBillingEnabled` stay `false`) |
| Vercel `wd-test` | `APP_GOOGLE_ADS_ENABLED`, `APP_GOOGLE_ADS_CAMPAIGNS_ENABLED` | `true` (production) |

What this allows on TEST: create a paused Search campaign (Saudi Arabia, Google Search only), pause, end, "Update numbers" and the monthly statement. Turn-on is refused (no payer mode is on), and the fee notice, wallet holds and spend watcher stay off.

**Rollback:** set both wd-test values to `false` and redeploy (the routes answer 503 again), then set the two config values back to `false` and run `node scripts/generate-runtime-bindings.mjs`. Paused campaigns stay in the test account; they can't spend.

**Customers:** nothing reaches them until `release` moves. On 2 December wd-mena had no Google or Connect setting names. In the browser the Google campaign section follows config only, so before any rollout either set the config back to `false` or accept that a customer would see the section with its actions answering 503.

## TikTok after both approvals (24 December 2026)

TikTok approved the ads app on 7 December and the posting app on 24 December. They are two apps with separate keys. Each step below needs its own yes; merging this file switches nothing on by itself.

### Posting: move TEST from the sandbox keys to the production keys

TEST has used the sandbox client key and secret since 29 November. App approval makes the production keys usable. It does **not** make posts public: until TikTok's separate Direct Post audit passes, posts are "Only me", the posting account must be private, and at most 5 accounts may post in 24 hours (`docs/marketing/platforms/tiktok.md` §2.8). `tiktokAuditPassed` stays `false`.

Do it in this order:

1. In `/m/connections`, disconnect the sandbox TikTok account. TikTok's account id (`open_id`) belongs to one app, so the same profile is expected to come back under a new id. With the old row still connected, publishing sees two accounts and stops with `several_accounts`.
2. Check that no TikTok post is waiting in `/m/publishing`; a scheduled job is tied to the old account id.
3. Add the production client key and secret as new versions of `wd-test-app-app-tiktok-client-id` and `wd-test-app-app-tiktok-client-secret`. Use a secret that was never shown on a screen recording or screenshot. Deploy a new revision, because Cloud Run reads `latest` when an instance starts.
4. Connect the private test account again and check the granted scopes include `video.publish`.
5. Make one approved "Only me" post and wait for `PUBLISH_COMPLETE`.

Domain check: `wassel.re` is verified for Production, and a verified domain covers its subdomains, so the video address on `test.app.wassel.re` needs no new file.

**Rollback:** disconnect, re-enable the earlier secret versions (do not delete them), deploy, connect again.

### Ads stage 1: advertiser sign-in and account read only

| Where | Setting | Value |
| --- | --- | --- |
| `config/ad-platforms.json` | `platforms.tiktok.adsEnabled` | `true` |
| `config/tiktok-snapchat-ads.json` | `tiktok.advertiserAuthEnabled` | `true` (`campaignsEnabled` and `activationEnabled` stay `false`) |
| Cloud Run `test-app` | `APP_TIKTOK_ADS_AUTH_ENABLED` | `true`, to set with a yes (`APP_TIKTOK_ENABLED` is already there for posting) |

What this allows on TEST: "Connect a TikTok ad account" in Paid ads (`/m/campaigns`), TikTok's permission page, and reading each account's name, currency, time zone and status. It cannot create a campaign or spend.

**Rollback:** unset `APP_TIKTOK_ADS_AUTH_ENABLED` and deploy, then set the two config values back to `false` and run `node scripts/generate-runtime-bindings.mjs`.

**Customers:** the browser follows config only. Before any rollout to a customer, either set the config back to `false` or accept that the customer sees the TikTok ads section with its actions answering 503.

### Later ads stages

Stage 2 (paused campaigns) needs `campaignsEnabled` and `APP_TIKTOK_ADS_CAMPAIGNS_ENABLED`. Stage 3 (turn-on) needs `activationEnabled` and a payer check. When the customer pays TikTok directly, the turn-on path opens no wallet hold and does not wait for TikTok's answer about Wassel as payer; only "Wassel pays" does.
