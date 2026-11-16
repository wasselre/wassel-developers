# Snapchat: Public Profile API allowlist and Marketing API

Spec: `docs/marketing/platforms/snapchat.md` (read 2026-11-11). Recordings: S-R1 to S-R3 in [recordings.md](../marketing/recordings.md). Rules for TEST and who does what: [README](README.md). Rewritten 16 November 2026.

**State: not started. The owner has not signed in to Snapchat Business yet** (status file; plan v1, 15 Nov).

Snap has no app review or screencast for its Marketing API ([authentication](https://developers.snap.com/api/marketing-api/Ads-API/authentication), cited in `platform-applications.md` §6.1). Posting to a Public Profile is **allowlist-only**, through a Snap contact ([Public Profile API get started](https://developers.snap.com/api/marketing-api/Public-Profile-API/GetStarted)).

## 1. Steps

1. **Owner signs in** to Snapchat Business in Chrome.
2. A Snapchat Business account and an **Organization** in Business Manager, with Wassel's user as Organization Admin (organisations cannot be made by API).
3. The **OAuth app from Business Manager → Business Details**, not the Developer Portal ("Do not use the Developer Portal": [authentication](https://developers.snap.com/api/marketing-api/Ads-API/authentication)). The owner accepts the Snap Developer Terms and Business Tools Terms when Claude asks.
   - Redirect URI `https://connect.wassel.re/callback/snapchat`.
   - The client secret is shown once: the owner copies it and runs `set-secret.sh` for `APP_SNAPCHAT_CLIENT_SECRET`. `APP_SNAPCHAT_CLIENT_ID` is not secret.
4. Scopes the connect flow requests: `snapchat-marketing-api`, `snapchat-profile-api`.
5. A Business **Public Profile** for Wassel's test account.
6. **Allowlist email** to a Snap contact with the **client ID only** ("Please do not send your client secret": [get started](https://developers.snap.com/api/marketing-api/Public-Profile-API/GetStarted)). Draft:
   > Wassel is software for Saudi real-estate developers. A developer's marketing manager connects their Snapchat Public Profile in Wassel and publishes approved property Stories and Spotlight videos to it at a scheduled time. Wassel keeps tokens on the server only, publishes only content the developer approved, and does not read Snapchatters' personal data.

   How to reach a Snap contact is not documented. Claude drafts; the owner sends from r.abanumay@wassel.re.
7. After Snap confirms: `config/ad-platforms.json` `snapchatAllowlisted: true` (a reviewed change), then S-R3.

## 2. Status in code (origin/main)

| Piece | State |
| --- | --- |
| Connect | Built, switched off. Fakes only. |
| Own posting route (`api/_lib/social/adapters/snapchat.ts`) | Built, off: `platforms.snapchat.organicEnabled`, `snapchatAllowlisted`, env `APP_SNAPCHAT_ENABLED`. bundle.social stays selected. |
| Ads | Library only; no route or screen (B14). |

## 3. What the app does not do

- It publishes nothing on its own route until the allowlist switch is on.
- It puts no Arabic text in Story overlays (Snap accepts Latin, Greek and Cyrillic letters only, spec) and invents no Arabic locale for Spotlight.
- It does not read Story or Spotlight status or organic metrics.
- The ads library (no screen reaches it yet) would create ads only in SAR, paused, with lifetime budgets.

## 4. Gaps

- No documented route to a Snap contact.
- One Snap page calls the Public Profile APIs read-only, another documents POST endpoints: CONFLICT (spec). Ask Snap.
- Whether a SAR ad account is possible is unresolved (spec §3.4).
