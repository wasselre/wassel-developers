# Wassel for Developers

This is the product Wassel sells to real-estate developers. One codebase runs every company. Each company has its own Supabase project, Vercel project, worker and address (`companyname.app.wassel.re`). Plan and decisions: https://claude.ai/artifact/Q7NmX6AWMobAb4oDgNnhdv

## Product rules

1. **Every feature has a permission.** However small, a feature ships with its own permission that roles control in that workspace's settings. See "Access comes from workspace roles" below. A feature without one is not done.
2. **No company-specific code.** A company differs only through settings: marketing brand, workspaces, roles, workflows, fields, assistant and connections. A customer's request becomes a setting every customer can switch on. `scripts/product/check-neutral.mjs` fails on any company's facts in runtime files.
3. **One company, one project.** Companies never share a database. A deployment talks only to its own project: the ref in its environment (`APP_PROJECT_REF`, `VITE_APP_PROJECT_REF`) must match every Supabase URL, and the guards fail closed when it does not. Never read or write another company's database or storage, and never copy credentials, business rows or files between companies.
4. **The app is Wassel's, the customer's view is the company's.** App screens carry the Wassel identity. Everything a company's customers see (designs, captions, assistant, reservation forms, documents) carries that company's identity from its company profile.
5. **Migrations are the company chain.** `scripts/fleet/apply-chain.mjs` applies `supabase/migrations` to each company and records every file. Add new files only, never edit one a company has applied, keep them backward compatible, keep company data out of them, and keep the chain replayable on a blank database.
6. **New companies come from one command.** `scripts/fleet/new-company.mjs` builds a company from nothing. If a step needs a person, fix the command.
7. **No ManyChat.** The product has no ManyChat connection. WhatsApp runs on the current cloud setup (cloud phone and WAHA gateway) behind one connection in the code, until our own messaging layer replaces it.
8. **Releases are staged.** The test company follows `main`; every other company follows `release`, which only `scripts/fleet/rollout.mjs` moves. A push to `main` never reaches a customer by itself.
9. **The source repository stays separate.** Alkhoyool OS is the source of this code. Changes taken from it pass through `scripts/product/neutralize.mjs` first, and each migration is checked by hand, because some carry that company's data.
10. **No screen calls a service this product does not have.** Only the paths in `apiPathEnabled()` are served; every other `/api` path answers 503. A control or page that depends on one is hidden with `serviceOn(path)` (`src/lib/services.ts`) or `<RequireService>`, and comes back by itself once the path is served. A feature that must work without its service degrades honestly: labels are typed by hand when no translator exists (`translateLabel.ts`, `LabelPrompt`), never copied. `scripts/product/check-services.mjs` fails on a call nobody decided on, and lists what is hidden and why.

External actions are switched per capability, not globally: see "Capabilities as configured in code" below. Do not enable further integrations, crons, workers, webhooks or arbitrary HTTP actions without a reviewed capability change.

## Editions and modules (2026-11-11)

Every edition uses one schema and one migration chain. A company may use a feature only when its module entitlement **and** its switch allow it: the entitlement records what Wassel sold, and the switch records what the company chooses. `core` and `technical` are always on.

Every new feature belongs to exactly one module in `config/modules.json`, checked by `scripts/product/check-modules.mjs`. The module map is in `docs/product/modules.md`. An edition contradiction goes to `docs/product/contradictions.md`; a custom customer request goes to `docs/product/custom-requests.md`.

## A deployment is one company (2026-11-01)

Every company has its own Supabase project (Mumbai, `ap-south-1`) and its own Vercel project (`bom1`) built from this one repository, at its own address. `.env.example` lists every variable.

- **Identity comes from the environment:** `src/lib/isolation/deployment.ts` reads `APP_PROJECT_REF` and `APP_ORIGIN` on the server and `VITE_APP_PROJECT_REF` in the browser. Edge Functions use `supabase/functions/_shared/deployment.ts`, the worker `worker/src/lib/isolationPolicy.ts`, scripts `deploymentBinding()` in `scripts/validate-project-env.mjs`.
- **It fails closed:** `assertProjectUrl` refuses a Supabase URL that is not that ref's, and refuses everything when the ref is missing. `middleware.ts` and `isolatedHandler` answer 503 `DEPLOYMENT_NOT_BOUND`, and `check-isolation` and the build stop. A real project is refused outside production: local work, CI and tests use a clearly fake ref (`fake…`, ending in a digit).
- **`config/` holds product defaults only:** capability switches, provider origins, limits. Phones, ad accounts, gateways, cloud projects and addresses come from the environment or the database. `scripts/audit-isolation.mjs` fails if a company value, a real Supabase host or a Vercel project id appears outside `docs/`, or if a database client skips `assertProjectUrl`.
- **Approved WhatsApp lines are rows of `app_whatsapp_connections`:** holders of the Technical `connections.manage` permission open, pair and activate them in Settings → WhatsApp, with no deployment. The egress guard (`permitsWhatsAppLine`, `api/_lib/networkIsolation.ts`) asks that registry.
- **A line that is not WORKING is a line down:** `app_whatsapp_line_observe` is the one writer of its state, and `app_channel_health`, the alert, the banner and the send gates read it. People are told in the app, never over WhatsApp. An automated message that would leave on a dead line waits with nothing recorded: `wa_agent_block` answers `line_down`, and that reason alone must never suppress, cancel or fail anything. Details: `docs/whatsapp/line-alerts.md`.

## Access comes from workspace roles (owner rule, 2026-10-29)

Every section, tab, page, panel, action, report or list is opened by a workspace permission, so the owner can switch it per role in that workspace's Roles settings (`src/pages/Settings/Workspaces/RolesSection.tsx`). That includes what everyone gets today: its permission goes to the workspace's default role. No access decision lives only in code. This holds for everything new, and for existing code whenever you change its access.

When you build something:
- **Give it a permission.** A new area or action gets its own key in `app_permission_catalog`, added by the feature's migration, with Arabic and English labels the owner understands. Make it `scoped` when it decides how many rows someone sees, so the role picks own, team or all. Share a key only when the access really is the same (`sw_whatsapp` and `sw_unanswered` both follow `conversations.view`), never as a shortcut: the Sales «الصفقات» tab borrowed `clients.view`, so no role setting could change it.
- **Seed it in the same migration**: to the roles that had the access before, so the release changes no one's access; for something new, to the roles the owner named (the default role when it is for everyone). The owner changes it per role afterwards.
- **Check that one key at every layer:**
  - pages and tabs: `PAGE_GRANTS` in `src/lib/access/pages.ts`, read with `useCanAccessPage` and the guards `RequirePageAccess` / `RequireConfigAccess`;
  - buttons and forms: `useCan` / `useHas` (`src/lib/access/useAccess.ts`);
  - the database: `app_private.can` / `has` / `sees` in RPCs and row security, applying the role's own / team / all;
  - record types: `app_model_grants`, one row per model, read by `record_save`, `record_delete`, row security and the browser alike;
  - server endpoints: `requirePermission` through `api/_lib/workspaceAccess.ts`.
- **A new record type** gets a row in `app_model_grants` in its migration; until then it is on the `custom_models.*` keys. **A new workspace kind** is one row of `app_workspace_kinds` and no code.
- `scripts/product/check-access.mjs` (in `scripts/verify.mjs` and CI) fails a route or tab with no `PAGE_GRANTS` entry, an `api/` entry point that checks no permission, and a key that is not in the catalog. A new entry on its public or webhook lists needs a reason.

  The database or the endpoint enforces it; the browser only hides what the person cannot use.
- **Never decide access at runtime by** a role's name or key, a user id or email, a "manager" flag, a fixed rule such as "agents see their own, managers see all", the workspace-administration permissions standing in for a feature's own permission, or a check that exists only in the browser.

These are not access decisions and stay as they are: system owners pass every check; an assignee completes their own assigned step (rule 2 in `docs/workspaces-access.md`); a display mode such as the phone simple view may hide a screen but grants nothing. Capability switches (next section) decide whether the app may do something at all, never who may. Neither do retired pages: Settings pages carried over from Wassel's own CRM that this product does not run are listed in `src/lib/access/retired.ts`, which `canAccessPage` reads, so they stay shut for everyone, system owners included, and Roles does not offer the permissions that open only them. Known gaps: "Known follow-ups" in `docs/workspaces-access.md`.

## Capabilities as configured in code (2026-10-16)

`config/isolation.json` still says `externalActionsEnabled: false` and `workersEnabled: false`, but it is not a master switch. An API route runs when `apiPathEnabled()` in `src/lib/isolation/policy.ts` allows it (enforced by `middleware.ts` and `isolatedHandler` in `api/_lib/isolation.ts`). Server egress passes `guardedFetch` (`src/lib/isolation/network.ts`) when a capability's own `permits` callback allows it (wired in `api/_lib/networkIsolation.ts`). Workers and Edge Functions read their own configs. So each capability's own allowlist overrides `isolation.json`.

| Capability | Config switch | Gate | Configured |
| --- | --- | --- | --- |
| WhatsApp (WAHA) pairing | `config/whatsapp.json` `pairingEnabled` | `whatsappPathEnabled`, `permitsWhatsAppPairing` (`src/lib/isolation/whatsapp.ts`); DB `app_whatsapp_connections.pairing_enabled` | On |
| WhatsApp inbound | `whatsapp.json` `inboundEnabled` | same, plus `/api/webhook/waha`; DB `inbound_enabled` and a matching paired phone | On |
| WhatsApp sending and media | `whatsapp.json` `sendingEnabled`, `mediaSendingEnabled` | same; `assertSendingEnabled` (`api/_lib/whatsappConnection.ts`) | On |
| WhatsApp scheduled sends, portal relay, media worker | `whatsapp.json` `scheduledSendingEnabled`, `portalRelayEnabled`, `mediaWorkerEnabled` | `api/_lib/whatsappConnection.ts`, `api/_lib/waha.ts` | Off |
| WhatsApp AI replies | `whatsapp.json` `aiRepliesEnabled`; `config/whatsapp-agent.json` `enabled`, `providerEnabled`, `workerEnabled`, `sendingEnabled`, plus the assistant's mode setting (Sales settings → WhatsApp assistant, `assistant.manage`) | `api/_lib/appAgent/runtime.ts`, `whatsappPathEnabled`, `permitsAssistantModel` (`src/lib/isolation/whatsapp.ts`); every send also passes `app_private.wa_agent_block`; the agent worker also needs `workersEnabled` | Off |
| WhatsApp lines | `app_whatsapp_connections`, from Settings → WhatsApp | `connections.manage` (`api/whatsapp/session.ts`, `app_whatsapp_pairing_set`); `permitsWhatsAppLine` | Per company |
| WhatsApp official lines (Meta's Cloud API: receiving, replies, files, templates, flows, broadcasts; `docs/whatsapp/official-platform.md`) | `src/lib/isolation/whatsappCloud.ts` `whatsappCloudCapability`: `inboundEnabled`, `sendingEnabled`, `templateSendingEnabled`, `mediaEnabled`, `templateManagementEnabled`, `flowsEnabled`, `broadcastsEnabled`; env `APP_WA_CLOUD_APP_SECRET`, `APP_WA_CLOUD_VERIFY_TOKEN`, `APP_WA_CLOUD_TOKEN`, `APP_WA_CLOUD_TICK_SECRET` | `whatsappCloudPathEnabled` (`policy.ts`), each route by its own switch; `permitsWhatsAppCloud`, `permitsWhatsAppCloudLine` (`api/_lib/networkIsolation.ts`: only the number or account of an open line in `app_whatsapp_cloud_lines`); the webhook checks Meta's signature; the gateway's own draft and activation refuse an official line | On in code since 2026-11-03 (owner, for testing); a company without its four values and a registered, active official line cannot reach Meta. Only the test company has them |
| Maqsam API (`/api/maqsam/*`) | `config/maqsam.json` `enabled` | `apiPathEnabled` (`policy.ts`), `api/_lib/networkIsolation.ts` | Off |
| Maqsam incoming alerts and voice (Edge Function `maqsam-incoming-alerts`) | `config/maqsam-incoming.json`, `config/maqsam-voice.json` `enabled`; env `MAQSAM_INCOMING_ENABLED`, `MAQSAM_VOICE_ENABLED` | `supabase/functions/maqsam-incoming-alerts/index.ts`; DB `app_maqsam_incoming_settings.enabled` | On in config; env and DB flag not visible |
| Maqsam auto-import (Edge Function `maqsam-auto-import`) | `config/maqsam-auto-import.json` `enabled`, schedule `* * * * *`; env `MAQSAM_AUTO_IMPORT_ENABLED` | `supabase/functions/maqsam-auto-import/index.ts`, `handler.ts`; scheduler only in `scripts/maqsam-auto-import/activate-scheduler.sql` | On in config; env, DB flag and scheduler not visible |
| File AI worker | `config/file-ai.json` `activation.enabled` (`automaticBackfill` false) | `worker/src/fileAi/capability.ts` with its own egress allowlist; DB `file_enrichment_settings.is_enabled` | On (Fly app `app-file-ai`, one machine always running) |
| Studio writer worker | `config/studio-writer.json` `activation.enabled` | `worker/src/studioWriter/capability.ts` with its own egress allowlist; `/api/marketing-studio` refuses to queue AI work while off (`api/_lib/studio/actions.ts`); DB `mos_writing_settings.is_enabled` | Off (`infra/studio-writer`, no Fly app yet, `docs/marketing-sections.md`) |
| Studio designer worker | `config/studio-designer.json` `activation.enabled`; picture edits also need the company's `mos_design_settings.picture_edits_enabled` and `FAL_KEY` | `worker/src/studioDesigner/capability.ts` with its own egress allowlist (this project, `api.anthropic.com`, `queue.fal.run`, `*.fal.media`); `/api/marketing-studio` refuses to queue design work while off (`api/_lib/studio/designActions.ts`); DB `mos_design_settings.is_enabled`; the company's AI budget for `image_design` (`docs/ai-billing.md`) | Off (`infra/studio-designer`, no Fly app yet, `docs/marketing-sections.md`) |
| Model and workflow builders (Model Builder, Menu Arrangement, Workflow Builder, its logs and webhooks) | `config/builders.json` `modelBuilderEnabled`, `workflowBuilderEnabled` | `builderPageClosed` (`src/lib/isolation/builders.ts`, read by `canAccessPage`, so system owners are refused too); Roles hides their keys (`builderKeyClosed`); DB triggers `aa_app_building_closed` refuse a signed-in person adding or deleting a row. Reopening is the switch plus a migration dropping those triggers | Off |
| Team invites and user deletion | `config/team-invitations.json` `enabled` | `supabase/functions/invite-user`, `delete-user` handlers | On |
| File and folder deletion | `src/lib/isolation/files.ts` `enabled` | `/api/files/delete`, `/api/files/delete-folder`: per file and folder by `wassell_can_access_file` and `wassell_can_access_folder`, as the `/files` routes are; the guards on `files` refuse issued documents | On |
| Meta | `config/meta-ads.json` `connectionChecksEnabled`, `pausedCampaignCreationEnabled`, `pausedWorkflowEnabled`, `managementEnabled` true, `writesEnabled` false; env `APP_META_DRAFTS_ENABLED`, `APP_META_WORKFLOW_ENABLED`, `APP_META_MANAGE_ENABLED`, `APP_META_SPENDING_ENABLED` | `metaPathEnabled` (`src/lib/metaConnection/policy.ts`); pause, resume, rename and budget only, per object, through `src/lib/metaConnection/management.ts`; `scripts/audit-isolation.mjs` requires `writesEnabled` false | Connection checks on; paused drafts, workflow and management on in config, env not visible; generic writes off |
| Social publishing (bundle.social: Instagram, TikTok, Snapchat) | `config/bundle-social.json` `automaticPublishingEnabled`, `connectionChecksEnabled`; env `APP_INSTAGRAM_ENABLED` | routes allowed (`src/lib/isolation/instagram.ts`); `runtimeReady()` in `api/_lib/instagram/http.ts` | Publishing off; account checks on |
| AI client summary (`/api/client-summary`, Kimi K3) | `src/lib/isolation/clientSummary.ts` `enabled`; env `APP_CLIENT_SUMMARY_ENABLED`, key `KIMI_API_KEY` | `clientSummaryPathEnabled`, `permitsClientSummaryAi` (one POST to `https://api.moonshot.ai/v1/chat/completions`) | On in code; env not set in Vercel yet (docs/client-summary.md) |
| AI budget before every call (docs/ai-billing.md) | migration `20261103800000_ai_billing_core.sql`; company settings from the fleet (`scripts/fleet/ai-billing.mjs`), ceiling and alerts from Settings → AI use (`ai.usage_manage`) | every wrapper in `api/_lib/aiUsage.ts` (and its worker copy), the role lanes and audio transcription take a hold (`app_ai_reserve`) first and fail closed; per-feature breakers and hourly caps; queues wait for budget (`20261103800100_ai_budget_waits.sql`) | On; no outbound request |
| AI billing card payments (Moyasar: top-ups and AI invoices) | `src/lib/isolation/aiBilling.ts` `cardPaymentsEnabled`; env `APP_AI_PAYMENTS_ENABLED`, `APP_MOYASAR_SECRET_KEY`, `APP_MOYASAR_WEBHOOK_TOKEN` | `aiBillingPathEnabled` (`policy.ts`), `permitsAiBillingPayments` (only `POST /v1/invoices`, `GET /v1/invoices/<id>` on `api.moyasar.com`); payments credited only after the server reads them back from Moyasar | Off |
| Wallet billing (top-ups, add-ons) | `src/lib/isolation/billing.ts` switches; env `APP_BILLING_ENABLED`, `APP_MOYASAR_SECRET_KEY`, `APP_MOYASAR_WEBHOOK_TOKEN` | `billingPathEnabled`, `permitsBillingPayments`; DB `app_wallet.billing_mode`, `subscriptions_enabled` | Off |
| Runner and Claude subscriptions | — | refused for every company: `claude_jobs` takes no rows (`aa_runner_refused`), `worker/src/creative/runnerProvider.ts` refuses, a runner ledger row is flagged and never billed | Off, by rule |
| Broker portal (`/api/broker-portal`, `/api/broker-portal-send`; docs/sales/broker-portal.md) | `src/lib/isolation/brokerPortal.ts` `enabled`, `sending` | `brokerPortalPathEnabled` (`policy.ts`); every step through `app_broker_portal_public` (service role only): the link's hash, an active broker, a live mandate; approved files only, one open at a time (`api/_lib/publicFiles.ts`); no outbound request | On; sending from the company's line for a broker not built (`sending` false) |
| Tracked links (`/api/tracked-link`, `/api/tracked-links/create`; docs/sales/broker-portal.md) | `src/lib/isolation/trackedLink.ts` `enabled` | `trackedLinkPathEnabled` (`policy.ts`); `app_tracked_link_public` (service role only); making a link needs Sales `conversations.send` and a conversation the person can see; no outbound request | On |
| `app-capture-drain` database cron | migration `20261012100000_capture_queue.sql` | pg_cron every 15 seconds: `CALL app_private.capture_drain()` (calls and WhatsApp messages, `docs/level-zero.md`); DB `settings.capture.enabled` | On |
| `app-sales-board-sweep` database cron | migration `20261102250200_sales_board_alarms.sql` | pg_cron every 5 minutes: `SELECT app_private.board_sweep_job()` (alarms on the manager board, `docs/sales/manager-board.md`); it reads and writes only the board's tables, and escalation notices follow `settings.escalation.mode`. Rules in `app_sales_alarm_rules` | On |
| `app-whatsapp-cloud-tick` database cron | migration `20261103210200_whatsapp_broadcasts_flows.sql` | pg_cron every minute: `app_whatsapp_cloud_due()`; only while flow steps, broadcast messages or template reviews are due and the vault holds `app_origin` and `whatsapp_cloud_tick_secret` does it post to `/api/whatsapp/cloud-tick` (bearer `APP_WA_CLOUD_TICK_SECRET`), which opens with the flows, broadcasts and template management switches | On; posts only where the vault holds the secret (the test company) and work is due |
| `app-cron-history-trim` database cron | migration `20261103200200_cron_history_trim.sql` | pg_cron every hour at minute 41: `SELECT app_private.cron_history_trim()`, which deletes the scheduler's own finished runs older than 7 days and keeps each job's newest 10 (`docs/fleet/releases.md`); it touches only `cron.job_run_details` and makes no outbound request | On once a release applies it (owner approved 2026-11-03) |
| Vercel crons | `vercel.json` `crons: []`; `config/instagram-capability.json` `crons: []` | `scripts/audit-isolation.mjs` requires both empty while Instagram publishing is off | Off |
| Generic worker (`worker/src/index.ts`; the file AI lane is separate) | `config/isolation.json` `workersEnabled` | `worker/src/isolation.ts` throws on import; `npm start` runs `check-isolation.mjs --worker`, which throws | Off |
| Runner (`runner/`) | none (package only) | `npm start` runs `check-isolation.mjs --worker`, which throws | Off |

Live status on Fly/Supabase not verified by this table.

The Marketing workspace's three sections, the writer and the designer are described in `docs/marketing-sections.md`.

## Read replica (2026-10-16)

This section describes the source project's set-up. Fleet companies run in Mumbai and use no replica unless `VITE_SUPABASE_READ_URL` is set.

With Vercel Production `VITE_SUPABASE_READ_URL` set to the API load balancer, the browser reads from a Frankfurt read replica (`src/lib/supabaseReadRouting.ts`):
- table GET/HEAD requests;
- calls to the database functions listed in `READ_ONLY_RPCS`, which are re-sent as GET.

A replica cannot write. A function in that list must never write, directly or through anything it calls: remove it from the list before adding a write.

The browser network guard (`src/lib/isolation/browser.ts`) admits the load balancer for reads only.

Rollback: unset the variable and redeploy before removing the replica.

The device record cache's functions (`record_cache_*`, `PRIMARY_READ_RPCS`) only read but stay on the primary: a replica half a second behind would report false mismatches.

Any other RPC counts as a write and keeps the tab's next 2 s of reads on Sydney. A new read-only function the app calls — above all on the home page or at login — belongs in `READ_ONLY_RPCS` once its call tree is checked (2026-10-20: the dashboards' unlisted functions sent a first open's records to Sydney, usable after 8.6 s). One that cannot run on a replica (temporary tables) but writes nothing goes in `PRIMARY_READ_RPCS`, as `app_dashboard_card` does.

## Device caches (2026-10-19)

- **Record cache:** `src/lib/recordCache/` keeps the login's records in IndexedDB per signed-in person (flag `feature_flags.record_cache`, the kill switch; per device `wassell_record_cache = '1' | '0'` in the app's namespaced localStorage). A reload paints from it, then `record_cache_delta` fetches what changed and `record_cache_digest` (row count + sum of `version` per model, under the person's own row security) finds deletes and rows that left their scope. So every change to `records` or a frozen table must move `updated_at` and `version` — the triggers do; never bypass them. Bump `CACHE_FORMAT` in `core.ts` when the boot row shape changes. The copy is tied to the users row and `app_access_me`; it is wiped on sign-out, for other people on a shared device, and when the flag goes off.
- **Client options after the first paint:** with the record cache on, `client_property_options` (`PAINT_DEFERRED_MODEL_NAMES`) lands a moment after `initialized` and stays in `bootPendingModelIds` until then. Anything that writes or derives a value from them must wait — `await whenModelsReady([...])` / `useModelsPending([...])` (`src/lib/bootReadiness.ts`) — never treat "not loaded yet" as "none". `src/lib/matching/clientOptions.ts` already waits for every write.
- **Config copy:** `src/lib/configCache/` paints settings and menus from the device (flag `feature_flags.config_cache`); until the server's answer replaces it (`configFromDevice`), record writes wait, writes to `CONFIG_TABLES` are refused and admin screens and access denials wait. Store only server data in it.
- **Display-only keys (2026-10-20):** `records_boot`, the record cache and its catch-up leave out clients' `notes` and the calls' `maqsam_segments` / `transcription_text` (`BOOT_SLIM_KEYS` in `src/lib/bootRecords.ts`). A row without them is "not read yet", never "empty": read them with `useDisplayKeysPending` / `whenModelDisplayKeysRead` (`src/lib/recordHydration.ts`) before showing, searching, sorting or exporting them. A save that leaves one out keeps the stored value, and clients' notes only gain entries (trigger `a0_alk_keep_server_keys`; a deliberate cleanup needs `SET LOCAL app.drop_server_keys = 'on'`).
- Details, checks and measurements: `docs/device-cache.md`.

## Shared process for Claude and Codex

Read `README.md`, `config/isolation.json`, and `docs/session-process.md` before working. `CLAUDE.md` points Claude to these same rules. Preserve the independence and capability rules above.

### Sessions

- One session per feature worktree and `claude/<topic>-<id>` or `codex/<topic>-<id>` branch. Never edit the main checkout, another session's files, or nested worktrees. The main checkout is for Git administration only.
- Start with `node scripts/session.mjs start --agent codex --topic <topic> --claim <path> --port <port>` (or `--agent claude`). It fetches and shows recent `origin/main`, reserves claims and a port, and creates a sibling worktree.
- Run `npm ci` inside your worktree, and `npm ci --prefix worker` only when you change `worker/`. Copy `.env.example` to `.env.local` for its fake project; never copy environment files from a real company. Dependencies and build outputs belong to each worktree.
- Read `app-sessions/SESSIONS.md` beside the main checkout (currently `/Users/rayyanabanumay/Coding/Projects/Wassel/app-sessions/SESSIONS.md` on the Mac). Use `scripts/session.mjs claim/status` to update it; do not hand-edit the generated board. Claim files, directories, database areas (`database/<schema>/<object>`), and exact migration filenames before editing. Overlapping reservations must be resolved with the owning session. The board is cooperative: it cannot prevent an editor or Git command from bypassing it.
- Marketing already owns port 5183 and its listed files/migrations. Reserve another port and use `npm run dev -- --port <port> --strictPort`.

### Git and verification

- Before starting and before any push: fetch `origin main`, inspect `git log origin/main --oneline -20`, and check your diff/status.
- Commit explicit paths. Never use force-push, `--no-verify`, `git stash pop`, destructive resets on shared branches, or bulk staging unrelated/line-ending changes. Never hand-edit generated PRDs if introduced later.
- Rebase, never merge. Run `git rebase origin/main` alone, on a clean worktree, and inspect `git status`. Keep shared main behavior and reapply your intent; stop for a user decision when behavior conflicts. Do not blindly choose whole-file ours/theirs.
- Rebasing a published branch may rewrite its history. Preserve its remote ref; create a new uniquely named feature branch and register it to transfer your reservations. Push the new branch normally. No force-push exception is needed.
- Check with `node scripts/verify.mjs` (also `scripts/verify-session.ps1`). It runs in parallel and only what your diff against `origin/main` can break: whitespace, isolation/service-client guards, one incremental typecheck, tests related to changed files, and — when their files changed — session-tool tests, worker typecheck and dependency audits. It skips the local Vite build: Vercel builds every push to `main` (the `ignoreCommand` in `vercel.json` skips other branches), CI builds pull requests, and a failed build leaves production unchanged. Use `--full` for everything CI runs; required for migration releases and dependency upgrades. Add feature-specific checks when needed.

### Shipping — only on an explicit push/deploy request

- A main push can trigger production, so a request to publish a feature branch for handoff does not authorize a main push.
- **Code-only release (no `supabase/migrations` changes): `node scripts/ship.mjs`.** No release lock. It requires committed work, refuses migrations and a held release lock, fetches and rebases onto `origin/main` (on conflicts it aborts the rebase — resolve with the rebase rule above and rerun), runs the fast checks unless they already passed on that exact HEAD, pushes `HEAD:main`, retries a rejected push after rebasing and rechecking, waits for production `/api/version` to serve your commit or a later one containing it, and records the result on the board. Then open the changed feature in production once and mark the session complete. If production does not update within 15 minutes, inspect the Vercel deployment for that SHA; a failed build leaves the previous version live.
- **Migration release:** take the project release lock with `node scripts/session.mjs lock --note <release-description>` and preserve the owner token; `ship.mjs` refuses to run while it is held. Never take the source project's deployment lock. While holding it: fetch, rebase, inspect, pass `node scripts/verify.mjs --full`, reconcile migration history, apply reviewed backward-compatible migrations to the bound project, and push `git push origin HEAD:main`. Rejected push means fetch/rebase/recheck; never force it. Verify production serves the intended SHA (or a later one containing it) and smoke-test the changed feature, record migration versions/results and deployment evidence on the board, then release with `node scripts/session.mjs unlock --token <owner-token>`. Keep a failed/uncertain release visible and coordinate recovery before allowing another shipment.
- Shipping never changes a capability: workers, Fly deployments, integrations, crons, and external actions stay as the capabilities table above records. Activating anything more requires a separate reviewed capability change and independent resources.

### Handoff and cleanup

- Commit WIP and record next steps, checks, migrations applied/not applied, environment prerequisites, and release-lock state. Push `git push -u origin HEAD` only if the user explicitly authorized that publication.
- Set status `handoff`; claims remain reserved until transferred or explicitly released. For a shipped and verified session, stop only your own server and mark `complete` to release claims/port.
- Remove only your clean worktree after confirming its commits are on main or a retained handoff branch. Delete a local branch only when Git confirms it is safe; never force-delete unintegrated work.
