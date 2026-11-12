# Snapchat: Public Profile API allowlist and Marketing API

Spec: `docs/marketing/platforms/snapchat.md` (read 2026-11-11). Plan: Phase 0 item 0.4, tasks S1–S2. Test company only (see [README](README.md)).

Snap documents **no app-review screencast and no sandbox** (spec §4). Organic posting is allowlist-only, through a Snap contact.

## 1. What the owner creates and submits

- [ ] A **Snapchat Business account**, and an **Organization** in Snap Business Manager. Organizations cannot be created by API.
- [ ] Wassel's user must be an **Organization Admin**.
- [ ] The **OAuth app from Business Manager → Business Details**, **not** the Developer Portal. A Developer Portal app does not work with the Public Profile API.
  - Accept the Snap Developer Terms and the Snap Business Tools Terms.
  - Redirect URI: `https://connect.wassel.re/callback/snapchat`.
  - The `client_secret` is shown once. Store it straight in the server secret store as `APP_SNAPCHAT_CLIENT_SECRET`; the client ID goes in `APP_SNAPCHAT_CLIENT_ID`.
- [ ] Scopes the Connect flow requests: `snapchat-marketing-api` (read and write Marketing API) and `snapchat-profile-api` (Public Profile API).
- [ ] A Business **Public Profile** for Wassel's test account.
- [ ] **Public Profile API allowlist:** email a **Snap contact** the **OAuth client ID** (never the secret) and the use case. Draft wording:
  > "Wassel is software for Saudi real-estate developers. A developer's marketing manager connects their Snapchat Public Profile in Wassel and publishes approved property Stories and Spotlight videos to that profile at a scheduled time. Wassel stores tokens on the server only, publishes only content the developer approved, and never reads Snapchatters' personal data."

  How to get a Snap contact without one is not documented. The plan says Wassel must find one (Snap sales or a partner). Time unknown.
- [ ] **For ads:** a **funding source** (card, PayPal or line of credit) in Business Manager, then an ad account. Set account-level `regulations.restricted_delivery_signals: true` for housing; once true it cannot be undone.
- [ ] **Ask Snap whether a SAR ad account is possible.** SAR is not in the documented account-currency list, but it is in the bid table (spec §3.4, a CONFLICT). The app refuses any currency other than SAR.
- [ ] No Marketing API allowlist is documented. Who may create ad accounts by API is **NOT VERIFIED — check with Snap**.

## 2. Recording scripts

Snap asks for no recording in the spec. Record these anyway for the Snap contact and for Wassel's own records, on the test company.

Before recording, on the test company only:
- Config: `config/social-connect.json` `connectEnabled: true`, `platforms.snapchat.enabled: true`; `config/ad-platforms.json` `snapchat.organicEnabled: true`, and `snapchatAllowlisted: true` **only after** Snap confirms the allowlist; `config/social-adapters.json` `"snapchat": "snapchat"`.
- Environment names: `APP_ORIGIN`, `APP_CONNECT_ENABLED`, `APP_CONNECT_STATE_SECRET`, `APP_SNAPCHAT_CLIENT_ID`, `APP_SNAPCHAT_CLIENT_SECRET`, `APP_SNAPCHAT_ENABLED`.

**R1. Connect**
1. Open `https://wd-test-wassel1.vercel.app/m/connections`.
2. On the card «سناب شات», click «ربط الحساب» / "Connect". Sign in with the Wassel test Snapchat login and approve.
3. **Show:** the Snapchat card «متصل» / "Connected", with the profile row.

**R2. Before the allowlist**
1. Open `/m/social` (Social → Accounts).
2. **Show:** the Snapchat account reads «بانتظار موافقة سناب» (waiting for Snap's approval), and nothing can be published.

**R3. Publish a Story or Spotlight (after the allowlist)**
1. On `/m/publishing`, schedule an approved vertical video to «سناب شات», using a Story or Spotlight placement.
2. Wait for it to publish, then show it on the Wassel test Public Profile.
3. Note: a Story overlay accepts only Latin, Greek and Cyrillic letters, digits and punctuation, so an Arabic overlay is refused. Spotlight uses the `en_US` locale.

**R4. Ads**
**Cannot be recorded today.** No screen or route reaches the Snapchat ads adapter. Later: a paused campaign → ad squad → ad on a `test: true` ad account, which can never serve.

## 3. What the app does NOT do
- It does not publish anything until Snap allowlists the client ID and the switch records that.
- It does not put Arabic text in Story overlays, and it does not invent an Arabic locale for Spotlight.
- It does not read Story or Spotlight status, cancel a post, or read organic metrics. These are undocumented and refused.
- It does not create ads in any currency other than SAR, and it never substitutes one.
- It creates campaigns, ad squads and ads paused, with lifetime budgets only.
- It does not create Organizations or funding sources.

## 4. Status today in this code
| Piece | Status |
| --- | --- |
| Connect | Built, switched off. Fakes only. |
| Direct organic adapter (`api/_lib/social/adapters/snapchat.ts`) | Built, off; blocked until `snapchatAllowlisted`. bundle.social is still selected. |
| Ads adapter (`api/_lib/ads/adapters/snapchat.ts`) | **Library only, no route or screen.** Fakes only. |
| Ad-account creation | Dry-run plan only. |

## Gaps to settle before submitting
- A Snap contact is needed, and there is no documented route to one.
- SAR ad-account support is unresolved.
- Which profile role may post Stories or Spotlight is not documented.
- The spec records a CONFLICT: one page calls the Public Profile APIs read-only, another documents POST endpoints. Confirm with Snap.
- Publishing goes through the bundle.social-gated publish route (see the Meta gaps). A direct Snapchat post is NOT VERIFIED.
