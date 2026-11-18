# Marketing activation engineering — 18 November 2026

This task branch is not a release receipt. All new provider delivery and monitor switches remain off. The private review job `marketing-activation-20261118` records the exact candidate, checks, open findings and independent verdicts. No new migration has been applied by this work.

## Implemented scope

- New wallet quotes and holds use the owner's 0% fee decision. Stored historical hold factors remain unchanged.
- Day-30 retention removes revoked social identities and Vault tokens even when an accounting hold remains open. Financial identifiers remain for settlement. Pending publication destinations are scrubbed and leases invalidated. A provider request already attempted is marked uncertain; erasure does not claim it was cancelled remotely.
- `/api/cron/ads` has its own paid-ads module, capability and constant-time scheduler credential checks. Per-account leases, health and fair retry ordering are persisted. Account discovery includes Wassel payer accounts with no open hold. New Wassel-funded activation needs a successful account check within five minutes.
- Protection discovers active campaigns before their first reported cost. Only app campaigns backed by an open hold are exempt from account-wide pausing. A stop persists before provider work, and financial operator controls remain available after the client's identity has been erased. Google/LinkedIn monitoring checks real billing removal before pausing an account that may now have another payer.
- TikTok, Snapchat and X have permission-checked activate, pause, end, check and report paths. Full parent/child status, parent links, lifetime budget and end date are verified before activation. Children are enabled before the paused parent. Unclear replies retain financial responsibility and require reconciliation.
- X Ads uses OAuth 1.0a separately from organic OAuth 2.0, expiring one-time Vault request secrets, signed callback state carried by a short-lived Secure/HttpOnly relay cookie keyed to the request token, a fixed provider callback URI, registered account/funding/post pickers and paused creation. X reports read every documented placement in seven-day account-timezone windows, persist retry deadlines and allow fourteen days for final billing corrections.
- Native Arabic/English controls cover confirmations, failures, retry and stopped-account follow-up. The enabled-state local preview uses synthetic APIs; it cannot establish live permission, payment or persistence results.

## Provider-dependent boundary

A manual billing reference cannot prove that Wassel can continue protecting a payer account after a client disconnects. The TikTok/Snapchat/X production routes therefore refuse Wassel-funded verification and activation with `provider_billing_pending`. Company-paid activation still requires verified billing, approved provider capability, a usable SAR non-test account and the activation permission.

The financial gates downstream of independent payer access have isolated functional tests. Those tests inject that access; they do not prove a production operator-credential or billing arrangement. Completing wallet-funded support for these providers needs their actual approved billing/control contract and a separately reviewed implementation of independently renewable Wassel access. This remains unresolved engineering dependent on provider answers, not a switch the owner can safely turn on today.

Snap's published ad-account currencies omit SAR. The app deliberately refuses a live non-SAR account and does not add an exchange-rate workaround. A provider-approved SAR arrangement is required before a live Snap trial. Source: [Snap ad accounts](https://developers.snap.com/marketing-api/Ads-API/ad-accounts).

DAY reports use account calendar dates. Snapchat timestamps must be midnight in that account's timezone, including daylight-saving changes; a UTC timestamp's date prefix is not necessarily its reporting date. Source: [Snap measurement](https://developers.snap.com/marketing-api/Ads-API/measurement), [Snap FAQ](https://developers.snap.com/marketing-api/Ads-API/faq). X final billing may be revised for up to fourteen days: [X analytics](https://docs.x.com/x-ads-api/analytics).

## Per-company scheduler setup

Use the registered company slug. Each command is a dry run until `--apply`; it checks hosting/database/origin identity before accessing secrets. It never prints the generated credential or stores it in tracked files.

```sh
node scripts/marketing/ads-monitor.mjs configure --slug test
node scripts/marketing/ads-monitor.mjs status --slug test
```

After independent review and explicit capability activation authority, enable `config/ads-billing.json` `monitorEnabled`, provision matching Vercel/Vault settings with `configure --stage-enabled --apply`, and deploy through the normal project release process. Only then run `enable --apply`. That command proves the deployed authenticated route before scheduling the first cron call. Failed accounts cannot activate new funded campaigns.

`disable --apply` disables the database schedule first and stages the runtime flag off. A normal redeployment is still required to disable authenticated manual ticks. Rotate with `configure --rotate --apply` only after disabling scheduling. No scheduler is enabled merely by applying the migration.

## Release prerequisites still tracked

The owner approved the prepared shared-file patch on18November. The paid_ads module now owns the two new routes, X capability and two cron jobs; generated bindings match. Brokers work and its reservation were preserved. Projects & Inventory was notified through the expressly authorized chat coordination. No addressable Brokers Codex chat was found.

The full verifier currently reports a new upstream development-tool dependency advisory, [GHSA-fc5q-39xc-vjpf](https://github.com/advisories/GHSA-fc5q-39xc-vjpf). The latest registry picomatch is 4.0.7 and the advisory lists no patched version at inspection time. Do not suppress the audit or blindly downgrade Vite/Vitest to obtain a passing check. The owner expressly approved a documented TEST-only exception on18November: independent review and the existing scoped TEST release may proceed if all other required checks and all three reviews pass. The audit remains failed and is carried in release evidence; no customer rollout or live marketing activation is covered by that exception. The private job stores the exact proposal and approval.

Three independent acceptance passes, the locked additive-migration process, exact TEST deployment identity and three deployed verification passes are required before this work can be called released. Customer rollout, provider submissions, live marketing publication and real ad spend are separate authorizations.

## Inputs the owner will eventually supply

Use secure project settings for secrets; never paste them into a handoff or repository.

| Area | Required input or external result |
| --- | --- |
| Bundle organic bridge | A dedicated TEST Bundle organization/team and API credential, eligible social accounts and the account owner's OAuth consent. Bundle remains backend-only; all account management and publishing screens are in Wassel. The separate Bundle chat owns this integration and its acceptance. |
| Meta | Final review scopes/contact details, approved API permissions and account-owner consent. Meta bills the client directly under the existing decision. |
| Google Ads | Explorer approval was found in the owner’s 16 November provider email; Basic/Standard access is still required for billing services. OAuth/brand review, Wassel manager access and refresh credential, SAR payments account, provider answer on manager/account budget exposure, payment/VAT terms and live trial budget. |
| LinkedIn Ads | Advertising API approval, Wassel billing-admin identity and independently usable credential, approved card/invoicing arrangement and payment/VAT terms. |
| TikTok Ads | Business API approval, developer credential/advertiser consent and the provider-approved payer/control arrangement (T1). Wallet-funded implementation depends on that answer. |
| Snapchat Ads | Marketing/Public Profile API access, OAuth consent, supported SAR account and approved payer/control arrangement (S2/S3). Wallet-funded implementation depends on those answers. |
| X Ads | Ads API approval, separate OAuth1 consumer key/secret and registered relay callback, accepted SAR account and funding instrument, eligible existing post, approved payer/control arrangement. Wallet-funded implementation depends on that answer. |
| Any live trial | The chosen company/accounts, spending limit, permitted dates, approved creative and explicit authority to spend or publish. |

Existing provider applications and recording guides remain in `docs/app-review/` and `docs/marketing/recordings.md`. This list does not turn unresolved engineering or missing review evidence into owner setup work.


Google distinguishes the approved Explorer tier from billing access: `PaymentsAccountService`, `BillingSetupService` and `AccountBudgetProposalService` require Basic or Standard. Do not ask the owner to repeat Explorer signup, and verify that any approval matches the configured Cloud project. Source: [Google Ads access levels](https://developers.google.com/google-ads/api/docs/api-policy/access-levels).

The privacy migration also preserves the existing publishing immutability trigger. It permits only the exact removal of an erased identity from approvals and service-marked execution/publication records, leaving approved captions, media and unrelated metadata protected. Local SQL runs exercise the real trigger with an authenticated caller and verify that later caption edits remain rejected.
