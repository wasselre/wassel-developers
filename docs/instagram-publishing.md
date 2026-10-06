# Instagram automatic publishing

This capability targets only Alkhoyool Instagram **@alkhoyool_ar**, selected external ID `17841404329715151`, Bundle account `a464979c-70b6-4948-9bb2-99a855a1d73c`, team `e8773247-17ee-425b-a131-50fb4e6cbfe2`. The owner's existing Bundle subscription is reused. This change activates no other team or platform. The separately released Alkhoyool file-only AI worker remains available.

## Flow

Final approval snapshots the confirmed caption and ordered final files. Marketing → Organic Publishing → Schedule sends that immutable version to Bundle as a scheduled Instagram feed post, carousel, or single-video Reel. The media comes from signed Alkhoyool Storage URLs; image masters are served as 1080 × 1920 maximum renditions without changing the approved file. This uses Supabase image transformations, which must be available on the project's plan/settings ([documentation](https://supabase.com/docs/guides/storage/serving/image-transformations)). Other platforms and Stories are deferred.

Bundle performs publication at the selected Riyadh time while the app is closed. `/api/cron/instagram` checks one queue item every five minutes, including pending/recovered jobs and provider status. Only `POSTED` with a provider timestamp becomes published. Errors and unconfirmed outcomes remain visible; a missing permalink does not invalidate a confirmed post.

The service-only queue uses exclusive, expiring leases. Before the create request it durably records `create_attempted_at`. Recovery checks that same reference key; **it never sends another create request after an uncertain handoff**, even if reference lookup returns 404. The provider documentation describes reference lookup but does not promise create idempotency. Such uncertainty may require provider reconciliation rather than an automatic retry.

Cancellation is confirmed with Bundle before the local schedule is cancelled. A durable cancellation intent survives timeout/crash. Already published posts are preserved. A provider job currently processing may finish before cancellation, in which case its published result is reported. Rescheduling cancels the previous provider schedule and creates a new queue generation. If a replacement schedule subsequently fails validation, the previous schedule remains cancelled and the app reports that error.

The execution API requires a verified Supabase user and the existing database foundation-administrator check. The cron requires `CRON_SECRET`. Service clients validate the independent Supabase binding. Provider HTTPS is confined to explicit Bundle routes; team, organization and selected account are checked again before handoff. Legacy API handlers, arbitrary outbound fetch, general workers, Meta Ads, other social networks and source data remain disabled. Approved media evidence/Storage bytes and queued revisions cannot be replaced behind a provider handoff.

## Release requirements

File-AI coordination: the Instagram reservation covers only `database/public/files/triggers/alkhoyool_instagram_file_guard`. The file-analysis session may separately reserve the inherited `files_enqueue_enrichment` AFTER INSERT trigger, preserving its `social_intake` exclusion. The guard permits descriptive AI annotations, classification and record/project links after approval. It continues to block changes to approved media identity, bytes, storage location, checksums, MIME/size/dimensions, lifecycle state and deletions. The guard is part of the pending Instagram migration, not a live trigger installed by this coordination.

Reconciled locally with main `e4a4bd43c0888e6de28b3eab02967323481fa975` and the already-applied `20261006071240_alkhoyool_file_ai_autolink` migration. The combined database test executes that migration's actual completion function with the pending Instagram guard installed: descriptions, classifications, additive tags/subjects and `document_links` succeed, human-approved title and human-modified rights are preserved, and approved media replacement/deletion remains denied. Do not reapply the file-AI migration.

Use the repository's release lock and explicit deploy authorization. The new migration is `20261006060238_alkhoyool_instagram_publishing.sql`; inspect live migration history before applying it. It has **not been applied by implementation/testing**. Existing marketing migrations must not be reapplied.

The shared routing owner must integrate the reviewed routes from `config/instagram-capability.json`. Its middleware intercepts all API routes before handlers. `config/instagram-routing.patch` contains the two-line addition for the Maqsam owner's updated policy; **the patch is a proposal and has not been applied**. That session's middleware already forwards allowed routes. The Instagram additions to the API inventory are kept in their own capability manifest to avoid overlapping another session's reserved inventory file. `scripts/audit-isolation.mjs` validates the union of inventories and the exact cron allowlist.

Independent server settings required for activation:

- Existing staged `BUNDLE_SOCIAL_API_KEY` and exact `BUNDLE_SOCIAL_TEAM_ID`.
- Own `SUPABASE_URL`, anon/publishable key and `SUPABASE_SERVICE_ROLE_KEY`.
- Fresh random `CRON_SECRET` of at least 32 characters.
- `ALKHOYOOL_INSTAGRAM_ENABLED=true` on the reviewed deployment only.

Do not expose server keys to Vite or preview deployments. Leave the runtime switch unset until the migration, routing and bindings are verified. The Bundle binding config records production activation separately from the implementation's code allowlist. The broad `externalActionsEnabled` and `workersEnabled` flags stay false.

## Verification

`node scripts/test-instagram-database.mjs` executes the actual new migration on synthetic local Postgres tables, checks approval binding, exclusive leases, stale consumers, browser denial, immutable bytes, recovery, cancellation, publication evidence and compatibility with the deployed file-AI completion function. Vitest covers provider scope, approved-media handoff, uncertain create recovery, cancellation and cron/auth denial. `scripts/verify-session.ps1` includes this database test and the full build/audits. Tests never submit a real Instagram post.

After deployment, verify the intended SHA, administrator status/readiness, denial without authentication, wrong cron-secret denial and inherited API isolation. Verify the connected selected channel against the binding. The first real publishing test should use owner-approved content and an explicitly selected time; no dummy post is authorized by this implementation task.
