# Platform app reviews

This folder says what each platform needs before it lets Wassel's clients connect their own accounts, and what Wassel must record and submit. Six platforms: [Meta](meta.md), [Google Ads](google-ads.md), [TikTok](tiktok.md), [X](x.md), [LinkedIn](linkedin.md) and [Snapchat](snapchat.md).

**Rewritten 16 November 2026** (B22), replacing the 12 November text. Sources: `Coding/Docs/build-plans/v1/marketing.md`, `Coding/Docs/build-plans/status/marketing.md` ("Platform setup (15 Nov)" and later), `Coding/Docs/build-plans/platform-applications.md`, the platform specs in `docs/marketing/platforms/`, `docs/marketing/providers/meta-data-deletion.md`, and the code on `origin/main` (`e37ae1a9`).

**The recordings list is [docs/marketing/recordings.md](../marketing/recordings.md).** It has one row per recording, what each needs first, who records it, and the [order to record in](../marketing/recordings.md#order-to-record).

**Labels.** "Spec" means the platform spec in `docs/marketing/platforms/`. **NOT VERIFIED** means no official page read for this file settles the point; the text says what to check.

## Owner's to-do

Everything not in this table is Claude's work.

| Platform | What you do | When | What it unblocks |
| --- | --- | --- | --- |
| All | Start and stop the Mac screen recording (Shift-Cmd-5) for each recording session. Claude's Chrome tools make GIFs, not video files. | Each recording session | Every recording in [recordings.md](../marketing/recordings.md) |
| All | Say "go" before Claude switches anything on in Vercel for TEST, and say whether to switch it off after. | Before each recording session | The switches each recording needs |
| All | Say yes before Claude creates the TEST recording person and reviewer person; set their passwords in the password manager. | Before the first recording | All recordings; reviewer logins for Meta, TikTok, LinkedIn, Google Standard |
| All | Say yes before Claude submits any review or form. | At each submission | The review itself |
| Meta | Sign in as the Facebook test user when Claude stops at that screen. | M-R1, M-R8 | Connect and deletion recordings |
| Meta | Add a card to Wassel's test ad account in Meta; say yes with an amount for any spend test. | Before M-R6 | Turn-on recording |
| Meta | Answer Data Handling Questions 4 to 6 (legal entity, national security requests, public-authority policies). | Before submitting | Meta App Review |
| Meta | Confirm two wordings in [meta.md](meta.md) section 4: Wassel staff see client data only for support, and Meta data is not used for AI training. | Before submitting | Meta App Review |
| Meta | The purge migration `20261112302100` is live on TEST (release `connector-2026-11-16T20:14:14.037Z-2325be126965`; `app-connection-purge` at `20 22 * * *` UTC, 29 days); production companies pending. Confirm the first nightly run (an `app_platform_data_deletions` `retention_purge` row or `cron.job_run_details`) before answering that records are deleted within 30 days of disconnect; if a campaign on that account still holds wallet money, the night after it closes ([meta.md](meta.md) section 7). | After the first TEST nightly run, before submitting | A truthful data-use answer |
| Meta | Accept the Platform Onboarding Terms when Claude asks. | At submission | Meta App Review |
| Google | Sign in to Hostinger for the Search Console DNS record, and to Google for G-R1. | Before brand verification; G-R1 | Brand verification, Basic access, OAuth verification |
| Google | Pay for a paid billing tier, only if Google refuses Basic on the current billing. | If asked | Basic access |
| Google | Send Claude's drafted replies to Google's Trust & Safety emails from r.abanumay@wassel.re. | During verification | OAuth verification |
| TikTok | Sign in to each sandbox test TikTok account. | Before T-R1 | T-R1, T-R2, saving the app |
| TikTok | Say yes to submit; accept terms when asked. | After T-R1, T-R2 | App review, then the audit |
| X | Buy prepaid credits with an amount you name, and set a spending limit. | Before X-R2 | The one real test post |
| X | Sign in to X when Claude stops at that screen. | X-R1 | Connect recording |
| LinkedIn | Sign in to LinkedIn. | Now | Everything on LinkedIn |
| LinkedIn | Verify each app as super admin of Wassel's LinkedIn Page, if Claude cannot click it. | After the apps are made | Development tier |
| LinkedIn | Copy the client secret and run `~/Coding/Tools/set-secret.sh <project> APP_LINKEDIN_CLIENT_SECRET`. | After the main app is made | L-R1 |
| Snapchat | Sign in to Snapchat Business; accept the Snap Developer and Business Tools terms when asked. | Now | Everything on Snapchat |
| Snapchat | Copy the client secret (shown once) and run `set-secret.sh` for `APP_SNAPCHAT_CLIENT_SECRET`. | When the app is made | S-R1 |
| Snapchat | Send Claude's drafted allowlist email to a Snap contact. | After S-R1, S-R2 | S-R3 |

## Words used here

| Word | Meaning |
| --- | --- |
| B-number (B7, B13…) | A build item in `Coding/Docs/build-plans/v1/marketing.md`. "Blocked by B14" means that item must be built first. |
| Scope / permission | One kind of access a platform grants an app, for example "post to a Page". Meta says permission; Google, TikTok and others say scope. |
| Sandbox | A platform's practice area with test accounts, where nothing is public. |
| Allowlist | A platform's list of apps allowed to use an API; Snap adds Wassel by email. |
| Relay | `connect.wassel.re`, Wassel's one return address for every platform sign-in. |
| Tech Provider | Meta's status for a business that serves other businesses' accounts; Wassel has it. |
| TEST | Wassel's own test company, `wd-test-wassel1.vercel.app`. |

## What changed since 12 November

| Then | Now |
| --- | --- |
| Pre-flight checked a REGA licence; Wassel reviewed a company's first campaign | **Removed (B9).** No licence check and no Wassel ad review. `/m/ad-reviews` redirects to `/m/campaigns`; `ads.review` is retired. Clients answer for their own licences under [Wassel's terms](https://wassel.re/terms) (section 5). |
| Wassel would manage clients' ad accounts | **Clients connect their own accounts (client-owned).** Meta: business portfolio, ad account, Page and Instagram picker (B7). Google Ads: Google login, then the client chooses the account (B13). X connect (B13). |
| Wassel would pay Meta from the wallet | **Meta bills the client directly.** Wassel shows an overview and opens Meta's own pop-ups (B23). **No Wassel fee on Meta spend for now** (owner, 16 November); the fee switch `metaClientFeeEnabled` stays off. |
| Publishing needed bundle.social | **bundle.social is the default bridge**, and each platform also has Wassel's own route behind its own switch (B1). See "Posting routes" below. |
| No privacy, terms or data-deletion page | **Live on wassel.re** (below), plus the Meta deletion callback on the relay and an in-app erase (B12). |
| Relay not deployed | **Deployed** at `connect.wassel.re`; answers 503 while `APP_CONNECT_ENABLED` is unset. |
| Owner does every console step | **Claude does the console work in the owner's Chrome** (below). |

## Where each platform stands (16 November)

| Platform | App / project | State | Next blocker |
| --- | --- | --- | --- |
| Meta | App "Wassel Marketing", App ID 2643950019445026, business portfolio وصل العقارية (**verified**). **Tech Provider** (owner, 16 Nov). | Basic Settings, Facebook Login for Business redirect and data-deletion callback, ten permissions, configuration "Wassel client connect" (ID 1761920818632709) done 15 Nov. | Recordings, then App Review, then Live. Icon still to drag in. |
| Google Ads | Cloud project "Wassel Marketing" (`wassel-marketing`), org wassel.re. Google Ads API enabled. | **Explorer access granted 16 Nov.** Auth Platform External, **Testing**. OAuth web client "Wassel connect relay". Client id and secret set on wd-test. | Brand verification (for Basic), then **sensitive-scope** verification of `adwords` before anyone outside the test users can sign in. The console's Data Access page lists `adwords` as sensitive and `openid` as non-sensitive (checked 16 Nov), so no security assessment is needed. |
| TikTok | App "Wassel Marketing", org wasseltech. wassel.re verified by DNS TXT. | Login Kit and Content Posting API (Direct Post) added, review text written. | **Cannot be saved until a sandbox demo video is uploaded** (T-R1, T-R2). A duplicate org exists; the owner may delete it. |
| X | Developer account wasselre, Web App, read and write. | Callback, website, terms and privacy set; owner regenerated the secret and set it. | Prepaid credits (owner's yes and an amount) before any real post. |
| LinkedIn | — | **Owner not signed in yet.** | Owner signs in; then the apps (see [linkedin.md](linkedin.md)). |
| Snapchat | — | **Owner not signed in yet.** | Owner signs in; Business Manager app; a Snap contact for the allowlist. |

## Legal links (checked live 16 November 2026)

Each answered HTTP 200 and showed the page named. Use exactly these in every platform form.

| Page | URL | What it covers |
| --- | --- | --- |
| Privacy policy | https://wassel.re/privacy | Last updated 13 Nov 2026. Section 4: what is read from Meta, TikTok, Snapchat, Google Ads, LinkedIn and X, and how long it is kept. Section 5: Google Limited Use. |
| Terms of service | https://wassel.re/terms | Last updated 13 Nov 2026. The client owns its accounts and ads; the client alone answers for licences, including REGA; Wassel does not review ads. |
| Data deletion | https://wassel.re/data-deletion | Steps per case, including connected social accounts; contact info@wassel.re. |
| Meta deletion callback | https://connect.wassel.re/data-deletion/meta | Registered in the Meta app 15 Nov. Answers 503 until the relay's deletion env is set. |
| Website | https://wassel.re | Live. |

To check before submitting:
- The privacy page links its deletion page as `wassel.re/en/data-deletion`. Both addresses should open the same page. NOT VERIFIED.
- The public deletion page does not mention the Meta status link (`https://connect.wassel.re/data-deletion/status?code=…`). It need not, but one line about it would match what Meta's callback returns.
- The privacy and terms pages name the legal entity "Wasl Alasl Company Real Estate" (شركة وصل الأصل العقارية); the Meta portfolio shows وصل العقارية. Platforms check that the website's legal name matches the business documents. Check that the portfolio's legal name in Business Settings matches the commercial registration. NOT VERIFIED.
- Whether the exact URLs above are the ones typed into the Meta, TikTok and X apps on 15 November is NOT VERIFIED (the status file records "legal links" without the addresses). Claude checks each app's settings page.

## Who does what

**Claude does the platform console work in the owner's Chrome**: app settings, products and redirect URLs, use-case and data-use text, the icon and recordings, driving the test company during recordings, and submitting a review once the owner has said yes to that submission.

**The owner only does these:**
- types passwords and sign-in or 2-step codes;
- solves CAPTCHAs;
- types commercial registration, VAT or national ID numbers, and uploads those documents;
- makes any payment (X credits, ad spend, a paid Cloud billing tier);
- accepts terms or policies when Claude asks;
- moves secret keys into Vercel with `~/Coding/Tools/set-secret.sh <project> <NAME>` (clipboard to Vercel, never printed). Claude never sees, prints or writes a secret value.

**Rules that stay:**
- **Everything on the TEST company:** `https://wd-test-wassel1.vercel.app`. Every recording, reviewer login, connect and test post uses this address only.
- **No customer company shown.** No recording, form, screenshot or use-case text shows or names a customer company. Check the company switcher, page titles and sample data first.
- **Posts and ads only to Wassel's own test accounts.** Never connect a customer's Page, profile or ad account for a recording.
- **No real spend without the owner's yes and an amount.** Otherwise campaigns stay paused.
- **No credential in any file or chat**, these guides included. A reviewer login is given only through the platform's own form.

**Reviewer login.** Meta, TikTok, LinkedIn and Google (Standard access) reviewers need a login to TEST: a separate TEST person with the Marketing roles (see the technical section). Meta reviewers also use their own Facebook test users to sign in to Meta, so Meta gets the TEST login and written instructions ([meta.md](meta.md) section 3). Claude creates the person on TEST once the owner says yes; the owner sets its password in the password manager.

## Order

1. **Meta** first (most built; portfolio verified; Tech Provider).
2. **TikTok** in parallel (the app cannot be saved without its sandbox video).
3. **Google** OAuth verification (brand verification, then sensitive-scope verification of `adwords`).
4. **X** (no review; one real post once credits exist).
5. **LinkedIn** and **Snapchat** after the owner signs in; LinkedIn allows one submission only.

## For Claude/Kimi (technical)

Switch names, environment variables and roles. The per-recording switches are in [recordings.md](../marketing/recordings.md).

### Posting routes (B1)

Each platform's posts go one of two ways, chosen per platform by `api/_lib/instagram/route.ts`:

1. **Wassel's own route** ("in-house"), when its switch is on and the company has one healthy connected account with the posting scopes.
2. Otherwise **bundle.social**, when it is selected for the platform in `config/social-adapters.json` (`"bundle"`) and set up for the company.
3. Otherwise the platform cannot be posted to, and the screen says why.

| Platform | Own-route switch (`false` today, except `metaOrganicEnabled`: on in config since 28 Nov for the TEST recordings) | Env (must be `true`) | bundle.social selected |
| --- | --- | --- | --- |
| Instagram, Facebook | `config/social-adapters.json` `metaOrganicEnabled`, **and** `config/social-connect.json` `metaAdAccountPickerEnabled` | `APP_META_ORGANIC_ENABLED` | Instagram yes, Facebook no |
| TikTok | `config/ad-platforms.json` `platforms.tiktok.organicEnabled` | `APP_TIKTOK_ENABLED` | yes |
| Snapchat | `platforms.snapchat.organicEnabled` **and** `snapchatAllowlisted` | `APP_SNAPCHAT_ENABLED` | yes |
| LinkedIn | `platforms.linkedin.organicEnabled` | `APP_LINKEDIN_ENABLED` | no |
| X | `platforms.x.organicEnabled` | `APP_X_ENABLED` | no |

Platform reviews need **Wassel's own route**: the reviewer must see Wassel's app using the permission, not a partner service.

Publishing itself also needs `config/bundle-social.json` `automaticPublishingEnabled: true`, env `APP_INSTAGRAM_ENABLED=true`, and the `/api/cron/instagram` job every 5 minutes in `vercel.json` (`crons` is empty today, and `scripts/audit-isolation.mjs` requires it empty while publishing is off). That is a reviewed capability change, not only a switch (status file, B1 "Activation needs").

### Switching on for a recording (TEST only)

Config switches are repository files. A change reaches TEST through `main` and reaches customers only through `scripts/fleet/rollout.mjs`, which must **not** run for these changes. Each switch change is a reviewed capability change and updates the capabilities table in `AGENTS.md`. Environment variables are set only on the TEST Vercel project (wd-test) or the relay project (`wassel-connect`). Plain on/off flags: Claude sets them in Vercel with the owner's go for that session. Secrets: the owner, with `set-secret.sh`.

| What | Config | Env on wd-test | Env on the relay |
| --- | --- | --- | --- |
| Connect | `config/social-connect.json` `connectEnabled: true`, `platforms.<platform>.enabled: true` | `APP_CONNECT_ENABLED=true`, `APP_CONNECT_STATE_SECRET` (set), `APP_<PLATFORM>_CLIENT_ID`, `APP_<PLATFORM>_CLIENT_SECRET` (Meta also `APP_META_CONFIG_ID`) | `APP_CONNECT_ENABLED=true` (unset today: 503), `APP_CONNECT_STATE_SECRET` (set), `CONNECT_ALLOWED_ORIGINS=https://wd-test-wassel1.vercel.app` (a `vercel.app` address is not accepted without it) |
| Meta picker (B7) | `config/social-connect.json` `metaAdAccountPickerEnabled: true` | — | — |
| Meta billing overview and pop-up (B23) | `src/lib/isolation/metaBilling.ts` `overviewEnabled`, `paymentDialogEnabled` (keep `metaClientFeeEnabled: false`) | `APP_META_BILLING_ENABLED`, `VITE_META_APP_ID`, `VITE_META_PAYMENT_DIALOG_ENABLED`, `VITE_META_PAYMENT_DIALOG_ORIGIN` | — |
| Data deletion and erase (B12) | `src/lib/isolation/platformDataDeletion.ts` `enabled: true` | `APP_PLATFORM_DATA_DELETION_ENABLED=true` | `META_DATA_DELETION_ENABLED=true`, `META_APP_SECRET` (set), `DATA_DELETION_COMPANY_ORIGINS=https://wd-test-wassel1.vercel.app` |
| Meta ads | `config/meta-ads.json` already on (keep `writesEnabled: false`) | `APP_META_DRAFTS_ENABLED`, `APP_META_WORKFLOW_ENABLED`, `APP_META_MANAGE_ENABLED`, `APP_META_INSIGHTS_ENABLED`; `APP_META_SPENDING_ENABLED` only for an approved spend test | — |
| Google Ads | `config/ad-platforms.json` `platforms.google_ads.adsEnabled: true` | `APP_GOOGLE_ADS_ENABLED=true` | — |

Turning a switch on does not mean a platform approved anything. After each session, decide with the owner whether to switch back off.

### The recording person on TEST

Use a person with Marketing roles, **not** a system owner (a system owner passes every check and would hide a missing permission):
- `marketing.connections_manage`: connect, disconnect and choose accounts (`/m/connections`);
- `marketing.connections_erase`: delete stored data for one account;
- `publishing.schedule`, `publishing.publish`: posts (`/m/publishing`);
- `campaigns.view`, `campaigns.manage`, `campaigns.push`, `campaigns.activate`, `campaigns.budget`: campaigns (`/m/campaigns`);
- `ads.spend_view`: `/m/spend`, the Meta account overview and the payment pop-up.


## Files

- [meta.md](meta.md): Tech Provider App Review, data-use answers per permission, screencast plan
- [google-ads.md](google-ads.md): access levels and OAuth app verification
- [tiktok.md](tiktok.md): app review and the Content Posting audit
- [x.md](x.md): developer app, credits, Ads API
- [linkedin.md](linkedin.md): Community Management and Advertising API
- [snapchat.md](snapchat.md): Public Profile allowlist and Marketing API
- [../marketing/recordings.md](../marketing/recordings.md): the recordings list
