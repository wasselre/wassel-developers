# Pruned inherited API code (2026-10-16)

> **Since then (2026-11-01):** `/api/files/delete` and `/api/files/delete-folder` are back, because a company cannot run a file library it cannot delete from. The screens that call the other removed routes no longer show them: `AGENTS.md` Product rule 10 and `scripts/product/check-services.mjs`, which lists each path and why nothing reaches it.

`api/` had 126 Vercel function entry points; 115 of them were copied from the source app in the foundation commit (`3605645`). Only 18 can ever be served: `middleware.ts` answers every other `/api/*` path with `503 CAPABILITY_DISABLED` before routing. This change deletes 99 entry points and the 136 `api/_lib` modules that only they imported (235 files, 79,298 lines). All 235 files were unchanged since the foundation copy. The full typecheck, every test run and every Vercel deploy paid for them.

No response changes. Disabled paths returned 503 from the middleware before; they still do, whether or not a function file exists.

## What can still run (kept)

`apiPathEnabled()` in `src/lib/isolation/policy.ts` decides which `/api/*` paths reach a function. `middleware.ts` enforces it at the edge, and `isolatedHandler` (`api/_lib/isolation.ts`) repeats it inside every function. The table lists every path it can allow, including paths that only a config switch turns on. Config-gated paths count as reachable and were kept.

| Capability | Paths | Switch | Today |
| --- | --- | --- | --- |
| Deployment version | `/api/version` | always | served by the middleware |
| Instagram (bundle.social) | `/api/instagram`, `/api/cron/instagram` | routes always allowed; runtime needs `APP_INSTAGRAM_ENABLED` | forwarded |
| WhatsApp (WAHA) | `/api/whatsapp/session`, `/api/webhook/waha`, `/api/haberchat/chats/<wid>`, `/api/haberchat/files/<id>`, `/api/haberchat/messages`, `/api/whatsapp/upload-url`, `/api/haberchat/files`, `/api/whatsapp/send-project` | `config/whatsapp.json` `pairingEnabled`, `inboundEnabled`, `sendingEnabled`, `mediaSendingEnabled` | all forwarded |
| Meta | `/api/meta` | `config/meta-ads.json` `connectionChecksEnabled` | forwarded |
| Maqsam | `/api/maqsam/session`, `/api/maqsam/settings`, `/api/maqsam/sync-calls`, `/api/maqsam/recording` | `config/maqsam.json` `enabled` | 503 (`enabled: false`), kept because the switch can turn them on |

The other WhatsApp flags (`scheduledSendingEnabled`, `aiRepliesEnabled`, `portalRelayEnabled`, `mediaWorkerEnabled`) gate behaviour inside kept routes and modules; `whatsappPathEnabled` never reads them. `src/lib/isolation/whatsapp.test.ts` and `isolation.test.ts` assert that `/api/haberchat/scheduled`, `/api/whatsapp/ai-send`, `/api/whatsapp/send-media-batch` and `/api/haberchat/chats` stay blocked with the path flags on.

### Disabled but kept

These nine entries are also blocked today and no config switch opens them. Alkhoyool commits have adapted each one, so they look like prepared work rather than leftovers. They were kept, with everything they import (`api/_lib/appAgent/*`, `aiUsage`, `textLlm`, `deepseek`, `clientPrefs/profileTarget`, `salesAgent/{decide,features,guard,texts}`; about 2,500 lines). Delete them in a follow-up if the owner confirms they will not be activated.

| Entry | Adapted in |
| --- | --- |
| `api/sales/intake.ts`, `api/sales/sweep.ts` | `1e4f508` Build Alkhoyool Sales operating model |
| `api/client-summary.ts` | `1e4f508` (Alkhoyool prompt) |
| `api/whatsapp/agent-turn.ts`, `api/whatsapp/basic-reply.ts` | `3b6d0ce` Rebuild Alkhoyool project-only WhatsApp sales agent |
| `api/haberchat/chats.ts`, `api/haberchat/chats/[wid]/messages.ts` | `72f2562` Integrate WhatsApp Chats with Alkhoyool sales |
| `api/haberchat/devices.ts` | `9dda0d6` a reviewed list of lines instead of the single session |
| `api/webhook/maqsam-call.ts` | `4e84006` (replaced by a 503 stub "outside the allowlist") |

After this change `api/` holds 27 entry points (18 reachable plus these 9) and 74 shared modules and tests.

## What was removed

| | Files | Lines |
| --- | ---: | ---: |
| Entry points (`api/**/*.ts` outside `_lib`) | 99 | 32,175 |
| Shared modules (`api/_lib/**`) | 136 | 47,123 |
| Tests | 0 | 0 |
| **Total** | **235** | **79,298** |

No test covered only deleted code, so no test was removed. `config/api-isolation-inventory.json` lost the 99 deleted entries; `scripts/audit-isolation.mjs` requires its count to equal the number of entry files.

### Entry points, by area

**AI assistants and text tools** (12 routes, 2,482 lines): `/api/ai-actions`, `/api/analyze-reel`, `/api/builder-agent`, `/api/chat-ai-activity`, `/api/client-ai-changes`, `/api/doc-assist`, `/api/project-ai`, `/api/research-project`, `/api/translate`, `/api/transliterate-name`, `/api/value-translate`, `/api/workflow-agent`

**Client preferences, geography and maps** (11 routes, 2,926 lines): `/api/client-prefs/from-text`, `/api/client-prefs/review`, `/api/geo-elements`, `/api/geo-elements-admin`, `/api/geo-preference/backfill`, `/api/geo-preference/chat-card`, `/api/geo-preference/labeling`, `/api/geo-preference/proposals`, `/api/geo-preference/review`, `/api/geo-preference/simple-grade`, `/api/resolve-maps-url`

**Matching, project finder and market data** (6 routes, 1,959 lines): `/api/match`, `/api/project-finder`, `/api/suggest-projects`, `/api/rega-lookup`, `/api/market-intelligence`, `/api/market-listing/translate`

**Marketing OS, social publishing and image generation** (11 routes, 13,719 lines): `/api/marketing-os`, `/api/marketing`, `/api/marketing/generate`, `/api/icons/generate`, `/api/webhook/bundle-social`, `/api/cron/bundle-metrics`, `/api/cron/bundle-status`, `/api/cron/meta-sync`, `/api/cron/perf-sweep`, `/api/cron/planning-sweep`, `/api/cron/release-sweep`

**Documents, files, share links and tracked links** (17 routes, 2,005 lines): `/api/document-status`, `/api/generate-document`, `/api/send-document`, `/api/files/compress-pdf`, `/api/files/delete-folder`, `/api/files/delete`, `/api/files/office-preview`, `/api/files/sign-download-url`, `/api/files/sign-view-url`, `/api/files/sign-view-urls`, `/api/files/used-in`, `/api/share-links/create`, `/api/share-links/revoke`, `/api/share/download`, `/api/share/view`, `/api/tracked-link`, `/api/tracked-links/create`

**Listing and project message templates** (4 routes, 1,220 lines): `/api/templates/clean-listing-images`, `/api/templates/listing-message`, `/api/templates/project-message-ai`, `/api/templates/project-message`

**WhatsApp AI and legacy messaging (outside the WhatsApp allowlist)** (11 routes, 1,071 lines): `/api/whatsapp/agent-answer`, `/api/whatsapp/ai-handover`, `/api/whatsapp/ai-notify`, `/api/whatsapp/ai-pause`, `/api/whatsapp/ai-send-project`, `/api/whatsapp/ai-send`, `/api/whatsapp/ai-settings`, `/api/whatsapp/notify-officer`, `/api/whatsapp/send-media-batch`, `/api/haberchat/scheduled`, `/api/webhook/haberchat`

**Telephony: Hatif and Retell** (6 routes, 2,063 lines): `/api/hatif/outbound-ivr`, `/api/hatif/upload-audio`, `/api/webhook/hatif-call`, `/api/retell/agent-tools`, `/api/retell/create-call`, `/api/webhook/retell-call`

**Broker and lead portals, careers** (10 routes, 2,422 lines): `/api/broker-portal`, `/api/broker-portal-send`, `/api/portal-registration`, `/api/cron/portal-auto-register`, `/api/cron/portal-status-sync`, `/api/careers/experience`, `/api/careers/file-url`, `/api/careers/send-experience`, `/api/careers/submit`, `/api/careers/upload-url`

**Workflows, sweeps and other crons** (11 routes, 2,308 lines): `/api/run-button-workflow`, `/api/internal/run-workflow-job`, `/api/internal/send-notification-wa`, `/api/sweep-appointment-noshows`, `/api/sweep-due-followups`, `/api/cron/ai-balance-probe`, `/api/cron/ai-sales-automation`, `/api/cron/build-project-templates`, `/api/cron/chat-auto-read`, `/api/cron/reconcile-stranded-clients`, `/api/cron/watchdogs`

### Shared modules, by directory

**`api/_lib/marketing/`** (44 modules, 13,510 lines): `bundleAccountMetrics.ts`, `bundleMetrics.ts`, `bundleStatusSync.ts`, `completionEffects.ts`, `completionEvent.ts`, `contentPreviews.ts`, `creative/apply.ts`, `creative/brandKit.ts`, `creative/examples.ts`, `creative/handoff.ts`, `creative/onPublished.ts`, `creative/packages.ts`, `creative/performance.ts`, `creative/reads.ts`, `creative/rights.ts`, `creative/settings.ts`, `creative/targets.ts`, `creative/wake.ts`, `instagramGrid.ts`, `metaAutoAd.ts`, `metaPush.ts`, `metaSkeleton.ts`, `metaSync.ts`, `modalCv.ts`, `normalize.ts`, `ourLeads.ts`, `periodScope.ts`, `planning/actions.ts`, `planning/content.ts`, `planning/monthActions.ts`, `planning/monthCompiler.ts`, `planning/monthMeta.ts`, `planning/releaseActions.ts`, `planning/snapshot.ts`, `providers/apify.ts`, `providers/browserbase.ts`, `providers/youtube.ts`, `publishRelease.ts`, `registry.ts`, `releaseMaterial.ts`, `routes.ts`, `rowTasks.ts`, `sha256.ts`, `types.ts`. Kept: `bundleSocial.ts` (Instagram) and `metaMarketingApi.ts` (Meta).

**`api/_lib/` top level** (37 modules, 15,061 lines): `actorMapping.ts`, `aiBalance.ts`, `aiSend.ts`, `aiSendProject.ts`, `brokerPortal.ts`, `builderAgent.ts`, `careers.ts`, `constraints.ts`, `files.ts`, `geoVerify.ts`, `hatif.ts`, `imageGen.ts`, `marketBadge.ts`, `matchAgent.ts`, `officerNoticeDraft.ts`, `outcomeAutoApply.ts`, `paseetMapper.ts`, `paseetRunner.ts`, `portalInterest.ts`, `portalRegistrations.ts`, `prefExtract.ts`, `projectFinder.ts`, `projectFinderAI.ts`, `projectMessageAi.ts`, `projectOfficers.ts`, `projectSheet.ts`, `recordLang.ts`, `recordSaveRetry.ts`, `reelAnalyst.d.mts`, `reelAnalyst.mjs`, `retell.ts`, `suggestGroups.ts`, `trackedLinks.ts`, `workflowAgent.ts`, `workflowRecordLoad.ts`, `workflowRunner.ts`, `workflowSweeper.ts`

**`api/_lib/geoPreference/`** (all 29 modules, 11,488 lines): `anchorPrep.ts`, `backfillClaim.ts`, `backfillPorts.ts`, `backfillRunner.ts`, `chatCard.ts`, `companyRules.ts`, `compiler.ts`, `distanceText.ts`, `evalHarness.ts`, `extractor.ts`, `gate.ts`, `hatifDialogue.ts`, `invariants.ts`, `labelingInstrument.ts`, `latinNames.ts`, `llmBudget.ts`, `matching.ts`, `metrics.ts`, `observability.ts`, `ontology.ts`, `orchestrator.ts`, `placementText.ts`, `projectGuard.ts`, `referenceInterpreter.ts`, `resolver.ts`, `resolverDb.ts`, `satisfiability.ts`, `verifier.ts`, `versioning.ts`

**`api/_lib/salesAgent/`** (16 of 20 modules, 4,530 lines): `brain.ts`, `catalog.ts`, `clip.ts`, `conversation.ts`, `escalation.ts`, `followupDraft.ts`, `geoGate.ts`, `places.ts`, `plans.ts`, `prefReading.ts`, `runLog.ts`, `savedProfile.ts`, `search.ts`, `turn.ts`, `understand.ts`, `units.ts`. Kept for the Alkhoyool agent: `decide.ts`, `features.ts`, `guard.ts`, `texts.ts`.

**`api/_lib/clientPrefs/`** (10 of 11 modules, 2,534 lines): `autoSave.ts`, `callAudit.ts`, `card.ts`, `dueSelection.ts`, `extractChatPrefs.ts`, `keywordGate.ts`, `quoteMatch.ts`, `readChat.ts`, `readState.ts`, `wishRouter.ts`. Kept: `profileTarget.ts`.

## Why none of it could run

1. **No policy path.** None of the 99 routes is in `apiPathEnabled()` for any value of the config switches above. Enabling one needs a reviewed code change to the policy, not a config change.
2. **Middleware first.** `middleware.ts` (matcher `/api/:path*`) returns the 503 before Vercel routes the request, so a function file for a blocked path is never invoked. `isolatedHandler` repeats the check inside each function.
3. **Untouched since the copy.** `git diff 3605645 324a3a7 -- <the 235 files>` is empty: no Alkhoyool commit changed any of them.
4. **Nothing else imports them.** A resolver built on the TypeScript compiler followed every static import, `export ... from`, dynamic `import()`, `require`, `vi.mock`/`vi.importActual` path and `ssrLoadModule` string in the repository. No file outside `api/`, no kept entry and no kept test reaches a deleted module. `src/` imports only `api/_lib/geoMatch.ts` (kept); `scripts/meta-ads/*` load kept modules; `worker/` and `supabase/functions` import nothing from `api/`. After the deletion, no import in the repository resolves to a missing file.

## How disabled paths respond now

The same as before: HTTP 503 with `{"error":"This capability is disabled during Alkhoyool setup.","code":"CAPABILITY_DISABLED"}`.

- **Production, 2026-10-16** (serving `324a3a708fbe`, the base of this change): `GET /api/marketing-os` (a function file existed), `GET /api/this-path-has-no-function-xyz` and `GET /api/cron/no-such-cron/deeper` (no function file) all returned that 503 and body. Their `X-Vercel-Id` carries only the edge region, so no function ran. A deleted path behaves like the second two.
- **The real middleware, bundled with esbuild:** all 99 deleted routes, with GET and POST and with and without a trailing slash (398 requests), returned that 503. The 14 live routes still pass through (`/api/version` is answered by the middleware).
- **Without the middleware:** the SPA rewrite in `vercel.json` excludes paths starting with `api/`, so a path with no function would get Vercel's 404, never `index.html` with 200.
- **Callers:** `src/` still references 70 of the deleted routes, mostly `fetch` calls in UI code (for example `/api/translate`, `/api/files/*`, `/api/marketing-os`); `worker/` and `wa-agent/` reference a few more. They received this 503 before and still do. The production SPA build is byte-identical: same 404 files, same hashes, built with the same commit SHA.

No catch-all handler was added; the middleware already covers every path.

## Before and after

Measured on 2026-10-16 with Node 24.14.1. Before is `origin/main` at `324a3a7`; after is this change rebased on it. Every typecheck ran cold (no `.tsbuildinfo`) with `npx tsc -p tsconfig.api.json --noEmit --extendedDiagnostics`, in two runs each, alternating.

| | Before | After | Change |
| --- | ---: | ---: | ---: |
| `api/` files | 336 | 101 | −235 |
| `api/` lines | 91,123 | 11,825 | −87% |
| Vercel function entry points | 126 | 27 | −99 |
| Typecheck files | 2,598 | 2,276 | −12.4% |
| Lines of TypeScript | 376,713 | 297,491 | −21.0% |
| Lines of definitions (`.d.ts`) | 310,242 | 253,564 | −18.3% |
| Symbols | 2,703,324 | 1,444,007 | −46.6% |
| Types | 828,141 | 525,300 | −36.6% |
| Instantiations | 4,928,412 | 2,026,685 | −58.9% |
| Memory used (two runs) | 2,496,938K / 2,499,352K | 1,464,516K / 1,689,744K | −32% to −41% |
| Check time (two runs) | 134.0 s / 135.0 s | 107.8 s / 109.3 s | −19.3% |
| Total time (two runs) | 143.9 s / 145.5 s | 116.0 s / 119.2 s | −18.8% |
| Wall time (two runs) | 146.9 s / 148.7 s | 118.7 s / 122.1 s | −18.5% |
| With a 2 GB heap cap (`--max-old-space-size=2048`) | passes at the limit: 2,132,033K used, 161.9 s total | 1,483,442K used, 122.8 s total | −24% time |
| `npx vitest run --maxWorkers=2` | 128 files, 810 tests pass | 128 files, 810 tests pass | none |

The timings come from a shared workstation running other jobs, so check time was about twice what an idle machine shows. The relative change is the useful number. The counts (files, lines, symbols, types, instantiations) do not depend on load. Check time falls less than instantiations do because the unchanged SPA (`src/`) now dominates the program.

Memory matters for CI. V8 caps Node's default heap at about 2 GB on machines with less than 15 GB of RAM. The old typecheck sat at that ceiling: CI ran out of heap on Node 22, and locally on Node 24 it squeezed in only with heavy garbage collection. The pruned typecheck leaves about 0.5 GB of headroom under the same cap, so the raised `NODE_OPTIONS` in `ci.yml` becomes a safety margin, not a requirement.

Also verified after the change: `npm ci`, `npm run check:isolation`, `node scripts/audit-isolation.mjs` (27 guarded entries), `npm run check:service-clients`, `npm run build` (cold, `NODE_OPTIONS=--max-old-space-size=6144`), `npm run build:deploy`, `node scripts/test-sales-settings-database.mjs`, `node scripts/engineering-preflight.mjs`, `npm run test:sessions` (11 pass), worker `npm ci` and typecheck, `npm audit` (root and worker: 0 vulnerabilities), `node scripts/meta-ads/check-native.mjs` and `node scripts/instagram-qa/test-native.mjs`.

## Restoring

The deleted files are in history. Find the pruning commit on any branch, even after a rebase:

```sh
git log --diff-filter=D --format=%H -1 -- api/marketing-os.ts
```

Then either undo the whole change or restore single paths from the commit before it:

```sh
git revert <prune-sha>                              # everything, as a new commit
git checkout <prune-sha>~ -- api/marketing-os.ts    # one file
git checkout <prune-sha>~ -- api/_lib/geoPreference # one directory
git checkout 324a3a7 -- api/translate.ts            # or from the last commit that had them
```

A restored route usually needs its `api/_lib` modules too; the lists above show which. For a restored route to run:

1. Add it back to `config/api-isolation-inventory.json`. `audit-isolation` fails while the count differs.
2. Allow its path in `apiPathEnabled()` through a reviewed capability change.
3. Run `npm run typecheck`. The restored files compiled at `324a3a7`, but later `src/` changes may need follow-up.

## Left outside this change

- Comments in 76 files in `src/` and `worker/` still name a deleted module, mostly "twin of", "copy of" or "keep in sync with" notes (for example `src/lib/matching/constraints.ts`, `worker/src/lib/recordLang.ts`). They are comments only. The client or worker copy keeps working and is now the only copy.
- `scripts/instagram-qa/smoke.mjs` and `scripts/meta-ads/check-native.mjs` still expect `/api/marketing-os` to return 503, which the middleware still does.
