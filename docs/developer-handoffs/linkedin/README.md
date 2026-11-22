# LinkedIn developer handoff

Continue Wassel’s Company Page integration through Community Management Development and Standard, and verify Advertising access separately. The [review package](../../app-review/linkedin.md) has the permission rationale, draft form answers, reviewer roles, recording scripts and payer checks. The [provider specification](../../marketing/platforms/linkedin.md) documents the API contracts.

## Verified state on 22 November 2026

| Area | Observation |
| --- | --- |
| Developer app | [Wassel app 265145321](https://www.linkedin.com/developers/apps/265145321/settings) exists with the Wassel Property Technology Page association verified. LinkedIn also confirmed the company work email. |
| OAuth | The app’s [Auth settings](https://www.linkedin.com/developers/apps/265145321/auth) show `https://connect.wassel.re/callback/linkedin`. No OAuth grant or provider token exchange was observed. |
| Community Management | The [Development request dialog](https://www.linkedin.com/developers/apps/265145321/products) requires separate Marketing API Program terms. The latest observation found the checkbox clear. The product request and 21-day vetting form were unsubmitted. |
| Advertising | [Advertising Development](https://www.linkedin.com/developers/apps/265145321/products) was available and unrequested. The inspected Campaign Manager workspace showed first-account setup. No entitled app, authorized advertising fixture, or provider billing role was observed. |
| TEST | [Wassel TEST](https://test.app.wassel.re/api/version) and its [Vercel alias](https://wd-test-wassel1.vercel.app/api/version) served `9b28d859bce2`, matching main. The Vercel project is `wassel1/wd-test`, bound to Supabase `wd-test` ref `rcuynkyurmclemfbccvj`. The separately bound Connect relay rejected a request without state. Neither hosting project listed LinkedIn-specific environment variables. |
| Live capabilities | Native LinkedIn Connect, Page publishing, Ads and funded activation remain off. The TEST direct callback and Ads routes returned HTTP 503 with these gates off. Bundle-based account setup is a separate workflow and does not establish Wassel’s own LinkedIn API grants. |
| Existing baseline | The TEST fleet ledger contains the two LinkedIn migrations `20261116300200` and `20261117300000` and the November 18 marketing migrations. Three historical deployed passes at `28a162a8` cover guarded, inactive engineering only. |

## Work order

1. **Continue with the verified app.** Obtain the owner’s separate approval when LinkedIn presents its Marketing API Program terms. Start Community Management Development and submit the organization/use-case survey within the portal’s actual deadline. Copy the official business details from the [Wassel terms](https://wassel.re/en/terms), and use the owner’s verified registration evidence if the form asks for it. Record the status and deadline.
2. **Coordinate native Page Connect.** Check active ownership in the project session board. At handoff, TikTok owns the shared Connect callback, platform configuration and direct-account resolver, Google owns the Connections UI, and Bundle owns the organic job engine and LinkedIn comments UI. Add organization ACL discovery, explicit Page selection and failure/reconnect handling in that coordinated work. Update the restricted egress rules and verify the app’s actual granted scopes. [Minimum Page scopes proposal](proposed-minimum-page-scopes.patch) is an unapplied diff against main `9b28d859bce2`. It removes the unused profile scope from the request and updates scope tests. It supplies neither Page discovery nor an Advertising OAuth flow.
3. **Verify TEST and prepare the Standard review.** Once the product grant is available, provision the credentials in the verified TEST server settings through the approved secret workflow. Verify OAuth, persistence, role denials, the authorized Page publication and comment scenarios, and the 10-day requested-deletion and offboarding workflows with applicable accounting holds. Use the existing reviewer setup and a disposable authorized LinkedIn fixture. The [recording matrix](../../app-review/linkedin.md#recording-and-reviewer-instructions) describes the expected evidence. Real Page posts require explicit permission for the fixture and content.
4. **Verify Advertising independently.** Recheck which product paths the verified app offers after Community Management. Preserve separate OAuth consent for independently authorized Ads use. Development testing needs the provider-granted app and either a reviewed non-delivery TEST-account path or an authorized dedicated active SAR account with delivery kept off. Current UI excludes provider test accounts. Advertising Standard, when justified by the required account-write volume, also needs evidence of creation, editing and optimization or written acceptance of narrower evidence. [Advertising access requirements](https://learn.microsoft.com/en-us/linkedin/shared/linkedin-api-partner-support-guide#how-do-i-request-a-tier-upgrade-for-the-ads-api)
5. **Keep funded activation gated.** Verify the exact account’s sole billing administrator and independent Wassel operator grant, including renewal and the approved payment route. Agree on the account authority, card or invoicing, and protections for settlement, zero-fee and stopped-account handling before enabling spend. Follow the repository’s [session and release process](../../session-process.md) and complete independent source and deployed checks for any authorized changes.

## Published local candidate and checks

The direct adapter change in commit `d32b42e831f27b97f11690697635d20011caa908` verifies the same Page post with the existing guarded author-context read after a comment-list 404. An explicitly published post can show zero comments. An unconfirmed post shows retry, and a refused grant shows reconnect. Successful lists still use a single provider read. No shared callback, UI, migration or capability switch changed.

The fast project verifier, 80 targeted tests, and 10 synthetic Arabic and English phone states passed. Commands from the repository checkout:

```sh
npm ci
cp -n .env.example .env.local
node scripts/verify.mjs
npm exec -- vitest run api/_lib/social/adapters/linkedin.test.ts api/_lib/instagram/linkedinComments.test.ts src/lib/isolation/adPlatforms.test.ts src/pages/Marketing/social/LinkedInComments.test.tsx
node scripts/product/rendered/linkedin-comments.mjs
git apply --check docs/developer-handoffs/linkedin/proposed-minimum-page-scopes.patch
```

The rendered command uses the shipped synthetic fixture and a local supported Chromium browser. The patch check confirms applicability to this branch only. Review the latest shared code before using the proposal. This candidate has no independent source or deployed acceptance verdict. The required three roles need an authorized rehearsal fixture and exact target revision. For any authorized deployment, repeat all three on the deployed build. A legacy local review initializer can reject a completed Projects record missing a worktree field. Preserve historical reviews and counters if the initializer needs repair.
