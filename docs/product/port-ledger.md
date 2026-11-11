# Marketers port ledger

Scope: Marketers CRM feature areas added or changed after the product copy on 5 October 2026, through Marketers
`main` `3810709` on 10 November. Sources are plan §1.3, read-only Git history, directory listings and `vercel.json`.
This is a feature ledger, not a list of commits. Small interface fixes are folded into their feature area.

Buckets are **core** (shared), **developers**, **marketers** and **Wassel-only**. **Ported** means the product has
equivalent base behavior, not copied code or exact interface parity. **Not ported** means the behavior is absent.
**Dropped** means it is intentionally not a port candidate. A ported capability can still be switched off.

## Pages: `src/pages/*`

| Area | Features since the copy | Bucket | Status |
| --- | --- | --- | --- |
| `Sales`, `Followups`, `Clients` | Core client lists, tasks, follow-ups, visit outcomes and deals | core | ported |
| `Sales/command`, `Sales/review` | Owner command center, AI checks and chat review, and guided weekly reviews | marketers | not ported |
| `Sales`, `Chats` | AI/person handover, one next step and AI activity approvals | marketers | not ported |
| `Sales/portals` | Lead registration status and portal work inside the sales workspace | marketers | not ported |
| `Chats` | Personal chat pins, project-officer routing and voice-note chat flow | marketers | not ported |
| `Projects`, `ProjectsInventory`, `Geo*` | Project and unit catalog, inventory details, maps and geographic review | core | ported |
| `ProjectFinder`, `Matching`, `Clients` | Multiple preference profiles, detailed amenities and closest-alternative matching | marketers | not ported |
| `Projects`, `ProjectsInventory` | External project updates, source libraries and Update Operations | marketers | not ported |
| `Marketing/studio` | Base campaign, content, calendar and results workspace | core | ported |
| `Marketing/studio`, `Dashboard` | Year-plan generation of posts and ads, and custom marketing dashboards | marketers | not ported |
| `Marketing/designer` | Editable ad-design canvas, profiles, group libraries and reviewed generation | marketers | not ported |
| `Marketing/brochures` | Brochure intake, generation, maps, editing, review and export | marketers | not ported |
| `Marketing/contentSettings`, `Marketing/library` | Writing and design profiles, learned libraries, post groups and multi-slide posts | marketers | not ported |
| `Marketing/ads` | Paid-ad rules, automatic replacements, approvals and results automation | marketers | not ported |
| `CompetitorWatch`, `MarketingIntelligence`, `MarketIntelligence` | Competitor attribution, visual reads, reference companies and market reports | marketers | not ported |
| `TrackedLink` | Basic tracked project links in `sales` | core | ported |
| `TrackedLink/card` | Rich one-page project card for tracked links in `sales`, with brochure and video presentation | core | not ported |
| `BrokerPortal` | Project, unit, plan and marketing-library sharing | developers | ported |
| `Financing` | Sales financing calculator | core | ported |
| `Files`, `Documents`, `DocumentTemplates` | File library, media metadata and generated documents | core | ported |
| `Records`, `Settings` | Device record/config caches and startup refinements | core | ported |
| `PublicShare`, project public pages | Public project and website presentation | core | ported |
| `Careers`, `Hire` | Recruiting and hiring; future HR placement is owner question 7 | Wassel-only | not ported |
| `Builder`, `Workflow` | Model and workflow builder changes | Wassel-only | dropped |
| `MarketAutomation` and retired legacy pages | Archived market listings and superseded sales/marketing experiments | Wassel-only | dropped |

## Server libraries: `api/_lib/*`

| Area | Features since the copy | Bucket | Status |
| --- | --- | --- | --- |
| `salesAgent` | Step engine, matching, follow-up plans, booking and sales automation | marketers | not ported |
| `handover`, `nextStep`, `outcomeAutoApply`, `visitFlow` | AI handover, next-step ownership and outcome/visit automation | marketers | not ported |
| `leadPortals`, `portalRegistrations`, `portalInterest` | Portal lead intake, registration and interest handling | marketers | not ported |
| `projectOfficers`, `officer*` | Project-officer questions, notices and office outreach | marketers | not ported |
| `clientPrefs`, `geoPreference`, `matchAgent`, `projectFinderAI` | Preference extraction and specialized project matching | marketers | not ported |
| `marketing/adDesigner`, `marketing/creative` | Ad-design planning, generation, editing and proofing | marketers | not ported |
| `marketing/brochures` | Brochure AI and its review workflow | marketers | not ported |
| `marketing/planning`, `creationWorkspace`, `dashboards` | Year planning, creation groups and custom dashboards | marketers | not ported |
| `marketing/meta*`, `adRules`, `paidAds` | Meta synchronization and paid-ad automation | marketers | not ported |
| `marketing/bundle*`, `publishRelease` | Automatic social publishing, metrics and status through the bridge provider | marketers | not ported |
| `hatif*` | Hatif calling and contact-name synchronization | marketers | not ported |
| `retell` | AI calling (deferred) | marketers | not ported |
| `maqsam*` | Maqsam ingestion, recordings and call-analysis foundation | core | ported |
| `aiUsage`, `aiBalance`, `textLlm` | AI metering, budget controls and model wrappers | core | ported |
| `chatIngest`, `waha`, `whatsapp*` | WhatsApp ingestion, sending, media and line-health foundation | core | ported |
| `trackedLinks` | Tracked-link server foundation in `sales` | core | ported |
| `brokerPortal` | Broker-portal server foundation | developers | ported |
| `files`, `signedUrlCache` | Private files, signing and media handling | core | ported |
| `careers` | Recruiting and hiring backend | Wassel-only | not ported |
| `builderAgent`, `workflow*` | Builder and workflow automation | Wassel-only | dropped |

## Workers: `worker/src/*`

| Area | Features since the copy | Bucket | Status |
| --- | --- | --- | --- |
| `adDesigner` | Design composition, rendering, editing and learning lanes | marketers | not ported |
| `brochures` | Brochure planning, rendering, proofing and export | marketers | not ported |
| `projectUpdates`, `ingest` | External source readers, project/unit reconciliation and media capture | marketers | not ported |
| `portals`, `runPortalRegistrationJob` | Browser portal registration and library collection | marketers | not ported |
| `runProjectUpdateJob` | Scheduled external project updates | marketers | not ported |
| `marketing/content`, `marketing/script` | Marketing row writing and video-script generation | marketers | not ported |
| `marketing/cv`, `marketing/discovery` | Competitor visual intelligence and collection | marketers | not ported |
| `creative` and runner integration | Claude subscription runner and creative runner lanes | Wassel-only | dropped |
| `runSalesAiJob`, `runChatOutcomeJob` | AI sales automation and chat-outcome application | marketers | not ported |
| `runAdRulesJob`, `runMetaAdJob`, `runRefreshCycleJob` | Paid-ad rules, publishing and metric refresh | marketers | not ported |
| `runVoiceNoteJob` | Voice-note queue and language-specific handling | marketers | not ported |
| `runCallAnalysisJob` | Call transcription and analysis foundation | core | ported |
| `documents`, media and enrichment lanes | Documents, compression, metadata, repair and file enrichment | core | ported |
| Notification and push lanes | Notification delivery and push jobs | core | ported |
| Migration, script and source-specific listing jobs | Direct migration/script execution and listing mirrors | Wassel-only | dropped |

## Services from plan §1.3

The status is for the Marketers implementation. A separate product foundation does not make that implementation ported.

| Service | Product today | Module | Bucket | Status |
| --- | --- | --- | --- | --- |
| WhatsApp AI agent | `appAgent`, off | `ai_agent` | marketers | not ported |
| AI designer | Studio designer worker, off | `ai_designer` | marketers | not ported |
| AI writer | Studio writer worker, off | `ai_writer` | marketers | not ported |
| Brochure AI | None | `ai_brochures` | marketers | not ported |
| Transcription | Audio transcription behind the AI budget; the voice-note flow remains unported | `ai_transcription` | core | ported |
| Hatif | No Hatif connection | `calling` | marketers | not ported |

## Marketers' 17 Vercel crons

Each destination remains **to decide (ED-74, deferred)**: a module's database cron, a worker lane, or dropped.

| Cron path | Intended destination |
| --- | --- |
| `/api/sweep-due-followups` | to decide (ED-74, deferred) |
| `/api/sweep-appointment-noshows` | to decide (ED-74, deferred) |
| `/api/cron/watchdogs` | to decide (ED-74, deferred) |
| `/api/cron/meta-sync` | to decide (ED-74, deferred) |
| `/api/cron/bundle-metrics` | to decide (ED-74, deferred) |
| `/api/cron/build-project-templates` | to decide (ED-74, deferred) |
| `/api/cron/bundle-status` | to decide (ED-74, deferred) |
| `/api/cron/perf-sweep` | to decide (ED-74, deferred) |
| `/api/cron/reconcile-stranded-clients` | to decide (ED-74, deferred) |
| `/api/cron/planning-sweep` | to decide (ED-74, deferred) |
| `/api/cron/release-sweep` | to decide (ED-74, deferred) |
| `/api/cron/ai-balance-probe` | to decide (ED-74, deferred) |
| `/api/cron/portal-auto-register` | to decide (ED-74, deferred) |
| `/api/cron/portal-status-sync` | to decide (ED-74, deferred) |
| `/api/cron/chat-auto-read` | to decide (ED-74, deferred) |
| `/api/cron/ai-sales-automation` | to decide (ED-74, deferred) |
| `/api/cron/hatif-contact-sync` | to decide (ED-74, deferred) |
