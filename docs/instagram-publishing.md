# Instagram automatic publishing

This capability targets only Alkhoyool Instagram **@app_ar**, selected external ID `17841404329715151`, Bundle account `a464979c-70b6-4948-9bb2-99a855a1d73c`, team `e8773247-17ee-425b-a131-50fb4e6cbfe2`. The owner's existing Bundle subscription is reused. This change activates no other team or platform. The separately released Alkhoyool file-only AI worker remains available.

## Flow

Final approval snapshots the confirmed caption and ordered final files. Marketing → Organic Publishing → Schedule sends that immutable version to Bundle as a scheduled Instagram feed post, carousel, or single-video Reel. The media comes from signed Alkhoyool Storage URLs; image masters are served as 1080 × 1920 maximum renditions without changing the approved file. This uses Supabase image transformations, which must be available on the project's plan/settings ([documentation](https://supabase.com/docs/guides/storage/serving/image-transformations)). Other platforms and Stories are deferred.

After a separately authorized activation, Bundle performs publication at the selected Riyadh time while the app is closed. The reviewed activation cron would check one queue item every five minutes at `/api/cron/instagram`, including pending/recovered jobs and provider status. **This inactive release schedules no cron and creates no provider post.** Only `POSTED` with a provider timestamp becomes published. Errors and unconfirmed outcomes remain visible; a missing permalink does not invalidate a confirmed post.

The service-only queue uses exclusive, expiring leases. Before the create request it durably records `create_attempted_at`. Recovery checks that same reference key; **it never sends another create request after an uncertain handoff**, even if reference lookup returns 404. The provider documentation describes reference lookup but does not promise create idempotency. Such uncertainty may require provider reconciliation rather than an automatic retry.

Cancellation is confirmed with Bundle before the local schedule is cancelled. A durable cancellation intent survives timeout/crash. Already published posts are preserved. A provider job currently processing may finish before cancellation, in which case its published result is reported. Rescheduling cancels the previous provider schedule and creates a new queue generation. If a replacement schedule subsequently fails validation, the previous schedule remains cancelled and the app reports that error.

The execution API requires a verified Supabase user and the existing database foundation-administrator check. The cron requires `CRON_SECRET`. Service clients validate the independent Supabase binding. Provider HTTPS is confined to explicit Bundle routes; team, organization and selected account are checked again before handoff. Legacy API handlers, arbitrary outbound fetch, general workers, Meta Ads, other social networks and source data remain disabled. Approved media evidence/Storage bytes and queued revisions cannot be replaced behind a provider handoff.

## Release requirements

File-AI coordination: the Instagram reservation covers only `database/public/files/triggers/app_instagram_file_guard`. The file-analysis session may separately reserve the inherited `files_enqueue_enrichment` AFTER INSERT trigger, preserving its `social_intake` exclusion. The installed guard permits descriptive AI annotations, classification and record/project links after approval. It continues to block changes to approved media identity, bytes, storage location, checksums, MIME/size/dimensions, lifecycle state and deletions.

Reconciled with main `7e43836faab1a68046b2d068fc4a23fe9a881030` and the already-applied `20261006071240_file_ai_autolink` migration. Local and actual-foundation transaction checks execute that migration's completion function with the Instagram guard installed: descriptions, classifications, additive tags/subjects and `document_links` succeed, human-approved title and human-modified rights are preserved, and approved media replacement/deletion remains denied. All test rows are rolled back. Do not reapply the file-AI migration.

Use the repository's release lock and explicit deploy authorization. The new migration is `20261006082135_instagram_publishing.sql`; was applied to the independent project on 2026-10-06 under the release lock and reconciled to its assigned version. Do not reapply it or existing marketing migrations. Production publishing remains inactive.

Routing must allow only the reviewed Instagram routes from `config/instagram-capability.json`; middleware forwards them to handlers that authenticate callers before reporting inactive readiness. The Instagram additions to the API inventory are kept in their own capability manifest. `scripts/audit-isolation.mjs` validates the union of inventories and requires an empty cron list when `automaticPublishingEnabled` is false.

An authenticated administrator readiness GET returns HTTP 200 with `ready:false` on the inactive release. Schedule/cancel/recheck and authenticated cron execution return 503 before creating a service client or contacting Bundle. Anonymous requests and wrong cron credentials return 401. The inactive card therefore renders as a normal setup state.

Independent server settings required for activation:

- Existing staged `BUNDLE_SOCIAL_API_KEY` and exact `BUNDLE_SOCIAL_TEAM_ID`.
- Own `SUPABASE_URL`, anon/publishable key and `SUPABASE_SERVICE_ROLE_KEY`.
- Fresh random `CRON_SECRET` of at least 32 characters.
- `APP_INSTAGRAM_ENABLED=false` for this completed inactive release.

Do not expose server keys to Vite or preview deployments. The committed Bundle binding has `automaticPublishingEnabled:false`, so even an accidentally true environment flag cannot start posting. The broad `externalActionsEnabled` and `workersEnabled` flags stay false.

## Separate activation

An explicit owner activation request is required. In a reserved worktree and under the release lock, reconcile current database/provider state and confirm there are no stale jobs, set the reviewed binding's `automaticPublishingEnabled` to true, copy `activationCron` to both capability and Vercel cron lists, set the production-only environment flag to true, pass release checks and verify the deployment. Activation also needs a private-storage image rendition check on the project's enabled transformation service. Never create a dummy public post; the first publication requires owner-approved creative and a selected time.

## Activation on the test company (28 November 2026, Meta App Review, board M4b)

Owner's request relayed by Saad ("Yes, start it", 28 Nov). Done for the test company only; `release` was not moved.

- **No stale jobs:** wd-test's `app_instagram_jobs` held no rows at all (read-only count, 28 Nov).
- **Binding and timer:** `automaticPublishingEnabled: true`; `activationCron` copied to `config/instagram-capability.json` and `vercel.json` (the isolation audit passes with one reviewed cron).
- **Every other company:** `vercel.json` carries the timer to every deployment once `release` moves. `/api/cron/instagram` now answers before the module gate reads the company's database: 401 without the right `CRON_SECRET`, 503 while publishing is not switched on there (`instagramCronPreGate`, tested in `api/_lib/instagram/cronPreGate.test.ts`). On 28 Nov wd-mena had neither `APP_INSTAGRAM_ENABLED` nor `CRON_SECRET` nor Bundle settings (names read, never values).
- **wd-test environment (production only, 28 Nov):** `APP_INSTAGRAM_ENABLED=true` added by Claude and `CRON_SECRET` by Saad (a fresh random value, never shown; `_onboarding/tools/set-test-cron-secret.ps1`). The service key and Bundle settings were already there. Vercel reads them at deploy time: the push of this change is the redeploy.
- **Image renditions:** the organization is on the Pro plan, which includes Supabase image transformations. No real rendition was requested: that needs the service key to sign a URL. The first owner-approved post will use it, and a failed rendition stays visible on that post; no dummy post was made.
- The helpers `scripts/instagram-release.mjs` and `scripts/instagram-qa/smoke.mjs` were written for the inactive release and still assert it. `scripts/instagram-qa/test-native.mjs` now runs without the publishing flag, so it still checks an inactive deployment. (On 28 Nov it already failed earlier on plain `main`, at its middleware forwarding check, `x-middleware-next`; that is older than this change.) None of them runs in `verify.mjs` or CI (the "full verification" line under Verification is older than this note).
- **Provider state:** with no jobs in the database, the app has nothing in flight at Bundle. Bundle's own schedule for the TEST team was not read (no provider access from here).
- **Release steps:** the push is done under the release lock with the fast checks; TEST's `/api/version` must serve the commit, and an anonymous `GET /api/cron/instagram` must answer 401. The first real post (clip 7, owner-approved creative and time) is the live check of publishing and of the image rendition.

## Verification

`node scripts/test-instagram-database.mjs` executes the actual new migration on synthetic local Postgres tables, checks approval binding, exclusive leases, stale consumers, browser denial, immutable bytes, recovery, cancellation, publication evidence and compatibility with the deployed file-AI completion function. Vitest covers provider scope, approved-media handoff, uncertain create recovery, cancellation and cron/auth denial. `scripts/verify-session.ps1` includes this database test and the full build/audits. Tests never submit a real Instagram post.

`scripts/instagram-qa/test-native.mjs` executes the actual unbundled Node module graph for both Instagram entrypoints and middleware. It preserves import specifiers, verifies forwarding and authentication, and refuses any outbound request during disabled cron execution. Runtime configuration uses plain TypeScript and explicit `.js` imports because Vercel's server compiler rejects JSON import attributes. The isolation audit requires exact parity with the reviewed JSON manifests. The full verification script runs the native graph before building.

After deployment, verify the intended SHA, administrator status/readiness, denial without authentication, wrong cron-secret denial and inherited API isolation. Verify the connected selected channel against the binding. The first real publishing test should use owner-approved content and an explicitly selected time; no dummy post is authorized by this implementation task.

`scripts/instagram-release.mjs` runs only under this worktree's release lock. `--dry-run` installs the pending migration inside a rolled-back real-foundation transaction, `--verify` runs the same Instagram/file-AI/marketing rollback checks after application, and `--provision --vercel-cli <installed entrypoint>` stages only independent server settings with the posting flag false. Migration application uses the connected Supabase migration transport; reconcile its assigned version with the local filename before release. The helper neither activates Instagram nor calls Bundle.
