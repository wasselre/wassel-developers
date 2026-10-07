# Meta paused advertising workflow

Marketing → Settings verifies the approved token, ad account and both Instagram identities. Open a saved campaign and select **Create paused campaign in Meta**, then confirm the paused-only review. Saving a campaign locally alone does not send it to Meta. A confirmed result stores the Meta ID, link and verification time and marks the campaign structure as created.

The campaign action creates the parent with `status=PAUSED`, housing declaration and the saved objective. The **Instagram ad sets and ads** section then prepares approved media, separate feed/vertical ad sets, creatives and ads. See [the full workflow and evidence](meta-workflow.md). Creation is explicitly requested; activation is unavailable. Global external-action/worker flags and cron remain disabled.

## Binding and environment

`config/meta-ads.json` binds app 1128382246299747, account 1516717759052853, Page 251416288052862, Instagram 17841404329715151 / @alkhoyool_ar and Graph v26.0. Runtime bindings are generated with `node scripts/generate-runtime-bindings.mjs` and audited for exact parity. Reviewed reads stay bound to this account, its Page lead forms and Saudi city search. Strictly validated paused workflow POSTs are separately gated. Redirects, foreign accounts, generic legacy writes and all activation/node updates stay blocked.

Server environment: `META_APP_ID`, `META_APP_SECRET`, `META_SYSTEM_USER_TOKEN`, `META_AD_ACCOUNT_ID`, `META_PAGE_ID`, `META_INSTAGRAM_ID`, `META_GRAPH_VERSION=v26.0`, `ALKHOYOOL_META_DRAFTS_ENABLED=true`, `ALKHOYOOL_META_WORKFLOW_ENABLED=true` after the workflow migration, and the independent Supabase server/anon settings. Tokens/app secrets/service-role keys must stay in the server secret manager and outside VITE variables, source, browser storage and API responses. Local credentials are private/ignored; local API verification uses `WASSEL_DEV_LOCAL_API=meta` and port 5200.

## Authorization and creation receipts

Every request verifies the Supabase JWT and existing `alkhoyool_instagram_authorize` administrator gate. The caller's RLS-protected campaign read runs before privileged ledger access. `GET /api/meta?campaign_id=<uuid>` reads the saved receipt. POST accepts only `{action: create_paused | retry_paused | recheck, campaign_id: <uuid>}`; callers cannot supply status, assets, budgets, names or objectives to override the saved record.

Migration `20261007100044_alkhoyool_meta_paused_campaigns.sql` adds a ledger keyed by the local campaign ID and an immutable creation snapshot. A service-only RPC locks the campaign and receipt in a fixed order, records the attempt before HTTP, and claims creation once. Browser roles have administrator-filtered reads only and cannot write receipts or invoke transitions. A successful create ID is recorded before checking that the returned campaign belongs to this account, has the expected name/objective and is PAUSED. No execution is marked published or running.

Timeouts, ambiguous errors and persistence failures never automatically retry a possibly accepted create. Recheck looks up the deterministic campaign name/ID. Only a definite validation/auth/permission rejection may be explicitly retried, at most five times; attempt tokens reject stale results. Known legacy remote IDs prevent a duplicate creation. A later change made directly in Ads Manager can be detected by manual recheck; this feature does not activate or automatically pause externally changed campaigns.

## Verification and deployment

Run the full session checks plus `node scripts/meta-ads/test-database.mjs`, `node scripts/meta-ads/check-native.mjs`, and the credential-safe `node scripts/meta-ads/check-live.mjs`. The latter uses Meta `validate_only` and creates no object. Focused tests cover authorization, spending-field and ACTIVE rejection, wrong accounts, duplicate creates, uncertain responses, proof verification, sanitization, database/RLS permissions, stale attempts and explicit retry.

Deployment is authorized by the owner's follow-up. Hold the Alkhoyool release lock, reconcile migration history, apply only the new migration, install server settings in bound Vercel project prj_3JCxT3zGMQ1nKh955sobce5A2HAx, publish the verified SHA and check production. Other sessions' unpublished AI/content changes remain separate; future integration must preserve both capability predicates and content flows. No Wassel environment is used.
