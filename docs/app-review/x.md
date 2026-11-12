# X: developer app, pay-per-use credits and Ads API access

Spec: `docs/marketing/platforms/x.md` (read 2026-11-11). Plan: Phase 0 item 0.5, tasks X1–X2. Test company only (see [README](README.md)).

X has **no app-review screencast** for posting. The cost is per post: about $0.015, and $0.200 for a post with a link (spec §4; plan marks the price NOT VERIFIED). **Every post is real and billed**, and there is no organic test mode.

## 1. What the owner creates and submits

- [ ] An **X developer account and App** at `console.x.com`. Accept the Developer Agreement and Policy.
  - Type **Web App** (a confidential client).
  - Callback URL: `https://connect.wassel.re/callback/x`.
  - The OAuth 2.0 Client ID and Secret go in `APP_X_CLIENT_ID` and `APP_X_CLIENT_SECRET`. They are shown once.
- [ ] Use-case description for the developer account (draft):
  > "Wassel is software for Saudi real-estate developers. A developer's marketing manager connects the developer's own X account, and Wassel posts approved property updates, with an image, at a scheduled time. Each post's cost is charged to the developer's Wassel wallet before it is sent. Wassel does not read timelines, follow, like or send direct messages."
- [ ] **Prepaid X API credits:** save a card and make a first credit purchase. This needs the owner's yes and an amount. Set a spending limit. Requests are blocked when the balance goes negative.
- [ ] Scopes the Connect flow requests: `tweet.read`, `tweet.write`, `users.read`, `media.write`, `offline.access`.
- [ ] **Ads API Access Form**, once per app, choosing **Standard Access**. After approval, user tokens must be regenerated. The form's fields and review time are **NOT VERIFIED — check the platform's form**.
- [ ] For live ads: an X ads account with a funding instrument that the authorizing user can access.
- [ ] Note: **the Ads API uses OAuth 1.0a user context**, not the OAuth 2.0 token used for posting (spec §7.1). It is a second, separate login.

## 2. Recording scripts

X asks for no recording in the spec. Record these for Wassel's own records once they are possible.

Before recording, on the test company only:
- Config: `config/social-connect.json` `connectEnabled: true`, `platforms.x.enabled: true`; `config/ad-platforms.json` `x.organicEnabled: true`; `config/social-adapters.json` `"x": "x"`.
- Environment names: `APP_ORIGIN`, `APP_CONNECT_ENABLED`, `APP_CONNECT_STATE_SECRET`, `APP_X_CLIENT_ID`, `APP_X_CLIENT_SECRET`, `APP_X_ENABLED`.
- The price-list services `x_post` and `x_post_link` must be priced on the test company. Without a working meter, the app sends nothing.

**R1. Connect**
**Cannot complete today.** On `/m/connections`, the card «إكس» goes to X's consent page, but the code exchange returns `spec_gap`. The page then shows «ربط هذه المنصة غير متاح بعد» / "Connecting this platform is not available yet".

**R2. Post with wallet charge**
**Cannot be recorded today.** The publishing screen offers no X channel. Later: schedule an approved image post, show the wallet charge, then the live post on Wassel's test X account.

**R3. Ads**
**Cannot be recorded today.** The X ads adapter is a disabled placeholder.

## 3. What the app does NOT do
- It never sends a post before the cost is recorded in the wallet. An unavailable meter stops the post.
- It never retries an unclear create blindly.
- It uploads images in one request only; it has no video, chunked upload, post status or deletion.
- It does not quote-post (that needs an Enterprise plan). Text is limited to 280 characters.
- It does not create X ad accounts. Creating a production ad account is not documented.

## 4. Status today in this code
| Piece | Status |
| --- | --- |
| Connect | Built to the authorize step; **exchange blocked by a spec gap**. Switched off. |
| Organic adapter (`api/_lib/social/adapters/x.ts`), `POST /2/tweets` with wallet metering | Built, off, **not selected** (`"x": "none"`), and **no publishing screen**. |
| Ads adapter (`api/_lib/ads/adapters/x.ts`) | Disabled placeholder; nothing built. `xAdsApproved` is false. |

## Gaps to settle before submitting
- Complete the spec's confidential-client token exchange (the Authorization header and the response fields), then lift the `spec_gap`.
- The two X pages disagree on the authorize host (`x.com/i/oauth2/authorize` against `api.x.com/2/oauth2/authorize`). Confirm it in the Developer Console.
- An X channel on the publishing screen.
- Whether "Post: Create" pricing maps to `POST /2/tweets`, and the HTTP status for an empty balance, are not documented.
- Ads would need OAuth 1.0a, which is not built.
