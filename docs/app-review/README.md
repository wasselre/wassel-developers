# Platform app reviews: guides for the owner

This folder tells the owner what to create, what to submit, and what to record for each platform's app review. Six platforms are covered: Meta, TikTok, Snapchat, Google Ads, LinkedIn and X.

Sources: the build plan (`Coding/Docs/build-plans/marketing.md`, Phase 0 and M5), `BUILD-DECISIONS.md`, the platform specs in `docs/marketing/platforms/`, `docs/social-connections.md`, and the screens under `src/pages/Marketing/`. Written 12 November 2026 from branch `claude/social-ads-a47ddc55`.

**Labels.** "Spec" means the platform spec file in `docs/marketing/platforms/`. **NOT VERIFIED — check the platform's form** means the spec or plan does not settle the point, so the owner must confirm it on the platform's own form before submitting.

## Owner actions only

Code does none of the steps in these guides.

- Creating developer apps, business accounts, Business Centers, Cloud projects, manager accounts and ad accounts: **owner**.
- Making screen recordings: **owner** (or a person the owner names).
- Submitting reviews, audits, access forms and allowlist emails: **owner**.
- Contacting platforms (a Snap contact, a Meta representative, LinkedIn or X support): **owner**.
- Buying anything, including X credits, ad spend and a paid Google Cloud billing tier: **owner**, with an amount.
- Creating the reviewer login on the test company: **owner**. No credential belongs in chat or in any file, these guides included.

## Order to apply in (plan Phase 0)

Paperwork can start now for every platform. Each review is filed once its recording exists, in this order:

| Step | Platform | Start now | File when |
| --- | --- | --- | --- |
| 1 | [Meta](meta.md) | Business verification of Wassel's business portfolio; the Meta app | The Meta recordings exist (Connect, publish, paused campaign, turn-on) |
| 2 | [TikTok](tiktok.md) and [Snapchat](snapchat.md) | TikTok developer app and Business Center; Snap Business account, Organization, and a Snap contact for the allowlist | The TikTok posting screen is mounted and recorded; the Snap client ID is ready |
| 3 | [Google Ads](google-ads.md) | Cloud project on a paid tier, brand verification, manager account | The Connect spec gap is closed and the paused Search campaign is reachable from a screen |
| 4 | [LinkedIn](linkedin.md) and [X](x.md) | LinkedIn app with Page verification; X developer account | Their publishing screens exist (none do today) |

The plan's reasons: most reviews need a recording of a finished feature. Meta is mostly built and shares business verification with the official WhatsApp line. TikTok and Snapchat take the longest to approve. LinkedIn and X matter least for Saudi residential sales.

## Everything happens on the TEST company

- **Address:** `https://wd-test-wassel1.vercel.app`. Every recording, reviewer login, Connect and test post uses this address only.
- **Name no other company.** A recording, form, use-case text or screenshot must not show or name any customer company. Check the company switcher, page titles and sample data before recording.
- **Sample data:** use clearly fake projects, clients and captions on the test company. Use a test REGA advertising licence number (7 to 12 digits) entered on a test project.
- **Posts and ads go only to Wassel's own test accounts.** Never connect a customer's Page, profile or ad account for a recording.
- **Real spend needs the owner's yes for that test, with an amount.** The plan suggests SAR 40 for one day. Otherwise campaigns stay paused.
- **Reviewer login:** the owner creates a reviewer account on the test company and gives it to each platform through that platform's own form. The deployed sign-in review is blocked on this Mac until the owner restores `.fleet/test.json` (BUILD-DECISIONS 2d-2). Do not create accounts as a workaround.

## Switches to turn on before recording, on the test company only

Everything ships off. Config switches are repository files: a change reaches the test company through `main`, and reaches a customer company only through `scripts/fleet/rollout.mjs`, which must **not** run for these changes. Environment variables are set only on the test company's own Vercel project. Names only are listed here; values belong in the server secret store, never in a file or in chat.

### Shared by every platform

| What | Config switch | Environment variable names |
| --- | --- | --- |
| Company address | — | `APP_ORIGIN` must be the test company address exactly |
| Connect flow | `config/social-connect.json` `connectEnabled: true` and `platforms.<platform>.enabled: true` for the platform being recorded | `APP_CONNECT_ENABLED`, `APP_CONNECT_STATE_SECRET` |
| Connect relay (`connect.wassel.re`, project in `infra/connect-relay/`) | — | On the relay: `APP_CONNECT_ENABLED`, `APP_CONNECT_STATE_SECRET` (same secret as the company), `CONNECT_ALLOWED_ORIGINS` |
| Pre-flight landing-page check (optional) | `config/marketing-compliance.json` `landingPageChecksEnabled: true` | `APP_MARKETING_LANDING_CHECK_ENABLED` |
| Wallet holds before turning ads on | `config/ads-billing.json` `holdsEnabled: true` (and `settlementEnabled: true` for the daily statement) | `APP_ADS_HOLDS_ENABLED` |

Notes on the relay:
- `CONNECT_ALLOWED_ORIGINS` must list the test company address. The relay accepts company addresses of the form `{slug}.app.wassel.re` by itself, but the test company records on its `vercel.app` address, which is not one of them.
- Whether the relay is deployed at `connect.wassel.re` is **NOT VERIFIED**. Hosting is owned by `plan-fleet-ops`. Without it, no Connect can complete.
- Every platform's redirect URI is `https://connect.wassel.re/callback/<platform>`, where `<platform>` is `meta`, `tiktok`, `snapchat`, `google_ads`, `linkedin` or `x`.

### Per platform

Each platform file lists its own switches and credential variable names under "Switches for the recording". In short:

| Platform | Config | Environment variable names |
| --- | --- | --- |
| Meta | `config/social-adapters.json` `metaOrganicEnabled: true`, `"instagram": "meta"`, `"facebook": "meta"`; `config/meta-ads.json` is already on (keep `writesEnabled: false`) | `APP_META_CLIENT_ID`, `APP_META_CLIENT_SECRET`, `APP_META_CONFIG_ID`, `APP_META_ORGANIC_ENABLED`, `APP_META_DRAFTS_ENABLED`, `APP_META_WORKFLOW_ENABLED`, `APP_META_MANAGE_ENABLED`, `APP_META_SPENDING_ENABLED` (only for an owner-approved spend test), `APP_META_INSIGHTS_ENABLED` |
| TikTok | `config/ad-platforms.json` `tiktok.organicEnabled: true`; `tiktokAuditPassed` stays `false` until the audit passes; `config/social-adapters.json` `"tiktok": "tiktok"` | `APP_TIKTOK_CLIENT_ID`, `APP_TIKTOK_CLIENT_SECRET`, `APP_TIKTOK_ENABLED` |
| Snapchat | `config/ad-platforms.json` `snapchat.organicEnabled: true`; `snapchatAllowlisted: true` only after Snap allowlists the client ID; `config/social-adapters.json` `"snapchat": "snapchat"` | `APP_SNAPCHAT_CLIENT_ID`, `APP_SNAPCHAT_CLIENT_SECRET`, `APP_SNAPCHAT_ENABLED` |
| Google Ads | `config/ad-platforms.json` `google_ads.adsEnabled: true` | `APP_GOOGLE_ADS_CLIENT_ID`, `APP_GOOGLE_ADS_CLIENT_SECRET`, `APP_GOOGLE_ADS_ENABLED` |
| LinkedIn | `config/ad-platforms.json` `linkedin.organicEnabled: true`; `config/social-adapters.json` `"linkedin": "linkedin"` | `APP_LINKEDIN_CLIENT_ID`, `APP_LINKEDIN_CLIENT_SECRET`, `APP_LINKEDIN_ENABLED` |
| X | `config/ad-platforms.json` `x.organicEnabled: true`; `config/social-adapters.json` `"x": "x"` | `APP_X_CLIENT_ID`, `APP_X_CLIENT_SECRET`, `APP_X_ENABLED` |

Turning a switch on does not mean the platform approved anything (`docs/social-connections.md`). After each recording session, decide whether to turn the switches back off on the test company.

## Permissions the recording person needs on the test company

Give these through the test company's Marketing roles. Never use a system owner, because it passes every check and would hide a missing permission.

- `marketing.connections_manage`: connect and disconnect accounts (`/m/connections`).
- `publishing.schedule` and `publishing.publish`: schedule and send posts (`/m/publishing`).
- `campaigns.view`, `campaigns.manage`, `campaigns.push`, `campaigns.activate`, `campaigns.budget`: campaigns (`/m/campaigns`).
- `ads.spend_view`: the spend statement (`/m/spend`).
- `ads.review`: the Wassel ad-review queue (`/m/ad-reviews`). Only a Wassel system owner who holds `ads.review` can approve or reject, and never the person who asked; record the approval as that second person. The rule above about not using a system owner applies to the person making the main recording.

## What every platform asks for that does not exist yet

- **Wassel's own privacy policy, terms of service and data-deletion page.** The app's `/privacy` page is each company's customer policy for reservations, built from the company profile. It does not cover data from connected social and ad accounts, and it is not Wassel's policy. No terms page and no data-deletion page or callback exist in this repository. These belong on `wassel.re` under Wassel's legal name. The owner decides their wording and who publishes them.
- **An app icon and a public website** on `wassel.re` showing the same legal name as the business verification documents.

## Files

- [meta.md](meta.md)
- [tiktok.md](tiktok.md)
- [snapchat.md](snapchat.md)
- [google-ads.md](google-ads.md)
- [linkedin.md](linkedin.md)
- [x.md](x.md)
