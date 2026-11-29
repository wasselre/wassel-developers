# X: developer app, credits and Ads API

Spec: `docs/marketing/platforms/x.md` (read 2026-11-11; token exchange confirmed 2026-11-15 for B13). Recordings: X-R1 and X-R2 in [recordings.md](../marketing/recordings.md). Rules for TEST and who does what: [README](README.md). Rewritten 16 November 2026.

X has **no app review or screencast** for posting. Every post is real and billed; there is no test mode for posting (`platform-applications.md` §9, question X4). The recordings here are for Wassel's own records.

## 1. Where it stands (status file, 15 Nov)

| Item | State |
| --- | --- |
| Developer account | wasselre. |
| App | Read and write, type **Web App** (confidential client). Callback `https://connect.wassel.re/callback/x`. Website, organisation, terms and privacy filled. |
| Credentials | Owner regenerated the client secret and set `APP_X_CLIENT_ID` and `APP_X_CLIENT_SECRET` on wd-test. |
| Connect in the app (B13) | Built; on for TEST since 2026-11-29 (Connect only; posting and X Ads off; `docs/marketing/test-switch-on.md`). The token exchange follows X's documented confidential-client flow (`POST https://api.x.com/2/oauth2/token` with a Basic header: [user access token](https://docs.x.com/fundamentals/authentication/oauth-2-0/user-access-token), cited in `platform-applications.md` §9.2). Not observed live. |
| Posting route | Built (`api/_lib/social/adapters/x.ts`), off: `config/ad-platforms.json` `platforms.x.organicEnabled`, env `APP_X_ENABLED`. bundle.social is not selected for X. |
| Credits | Bought by the owner on 22 Nov (Pay Per Use); that day the billing-cycle cap was USD 5.00 and auto-recharge off. Check the balance before each live test: every Connect makes one charged `GET /2/users/me`. |
| Ads API | Standard Access requested on 22 Nov for app 33642943 (X answered "Success!", no request number); waiting for X's decision. |

## 2. Scopes

`tweet.read`, `tweet.write`, `users.read`, `media.write`, `offline.access` (`api/_lib/connect/platforms.ts`).

Use-case description (already in the developer account; keep it matching):
> Wassel is software for Saudi real-estate developers. A developer's marketing manager connects the developer's own X account, and Wassel posts approved property updates, with an image, at a scheduled time. Each post's cost is recorded in the developer's Wassel wallet before it is sent. Wassel does not read timelines, follow, like or send direct messages.

## 3. Credits (owner)

X is pay-per-use with prepaid credits: about USD 0.015 a post and USD 0.200 for a post with a link ([pricing](https://docs.x.com/x-api/getting-started/pricing), cited in `platform-applications.md` §9.1). Before X-R2:
- the owner buys credits, with an amount the owner names, and sets a spending limit;
- the TEST price list prices the services `x_post` and `x_post_link`. Without a working meter the app sends nothing (`api/_lib/social/adapters/x.ts`).

## 4. Ads API

- The Ads API Access Form, once per app, choosing Standard Access ([Ads API getting started](https://docs.x.com/x-ads-api/getting-started), cited in `platform-applications.md` §9.1). Claude fills it; the owner submits.
- The Ads API takes OAuth 1.0a user context only, a second login separate from posting ([authenticated requests](https://docs.x.com/x-ads-api/fundamentals/making-authenticated-requests)). Not built (B19); the ads adapter is a disabled placeholder.

## 5. What the app does not do

- It never sends a post before its cost is recorded in the wallet.
- It never retries an unclear create blindly.
- It uploads images in one request; no video, chunked upload or deletion.
- It does not quote-post. Text is limited to 280 characters.

## 6. Gaps

- Which X pricing line applies to `POST /2/tweets`, and the HTTP status when credits run out, are not documented (question X3).
- No credits yet, so X-R2 cannot be recorded.
