# Marketing: seven sections and a settings gear

The owner approved the full Marketing product on 15 December 2026 (`research/marketing-product/APPROVED-STRUCTURE.md` in the Wassel folder). Its workspace is one bar of seven sections and the settings gear (design-standard choice B: one navigation bar, no second row of sections). The sections and their views are `WORKSPACE_TABS` in `src/pages/Marketing/workspace/nav.ts`; `MarketingShell.tsx` draws them as the shared workspace section bar (P13.F2): the open section as a picker at its start (its sheet lists the seven), that section's views after it with «المزيد» for those that do not fit, and the tools at its end. On a phone the client and project filters take a line of their own under the bar (coordinator decision, owner may reverse). `/m` opens the home, or else the first section a person's role holds that has content today; a section whose own page is still empty (Plans, Engagement, Market) opens at its first view with content, such as Plans at Projects.

Every page kept its address when it moved into a section, so old links still open it. Addresses of pages that no longer exist land on `/m`. A campaign's own page stays open to someone working on its content; row security decides which campaigns they see. The content requests (`/m/content`, `/m/my-work`) stay open to every marketing member, because an assignee works from them.

| Section | Address | Views (address: opens with) |
| --- | --- | --- |
| «الرئيسية» Home | `/m` | Home and readiness: `overview.view` |
| «الخطط» Plans | `/m/plans` | Plans: `plans.view`; the plans themselves in `docs/marketing/plans.md`. Projects' marketing facts `/m/projects`: `facts.view`, until the project page's Marketing tab in Projects & Inventory replaces it |
| «الحملات» Campaigns | `/m/campaigns` | Campaigns: `campaigns.view`. Rules `/m/rules`: `rules.view`. Spend `/m/spend`: `ads.spend_view`. Connections `/m/connections`: `marketing.connections_manage` or `campaigns.view` |
| «المحتوى» Content | `/m/content` | Requests: every member. Writer `/m/studio`: `studio.view`. Designer `/m/studio/designer`: `designer.view`. Brochures `/m/studio/brochures`: `studio.brochure_make` or `.brochure_release`. Brand `/m/studio/brand`: `studio.brand_view`. Marketing material `/m/library`: `assets.library`. Calendar `/m/calendar`: `content.calendar_view`. Publishing `/m/publishing`: `content.publishing_view`. Publishing accounts `/m/social`: `content.accounts_view`. Packages `/m/packages`: `content.packages_view`. Outdated materials `/m/outdated`: `content.outdated_view`. Styles `/m/styles`: `content.styles_view` (`docs/marketing/content.md`) |
| «التفاعل» Engagement | `/m/engagement` | `engagement.view` (empty until the engagement session fills it) |
| «السوق» Market | `/m/market` | `market_watch.view` (empty until the market session fills it). Competitor watch `/m/competitors`: `performance.view`, offered only while `/api/marketing` is served |
| «النتائج» Results | `/m/results` | Results and return: `performance.view`. Post results `/m/social/results`: `performance.posts_view` |
| Settings gear | `/m/settings` | each block's own key: paid ad settings, team and roles, connections, the writer's switch |

A section with nothing in it yet says in one line what it will hold (OWNER-UI-RULES 16), and never shows sample numbers (`src/pages/Marketing/frame/SectionPending.tsx`). Where a page that exists today is the real first step it offers that page, only to a role that may open it.

The top of every Marketing page keeps a place for the agencies' client picker (`src/pages/Marketing/frame/ClientPickerSlot.tsx`, built by the client layer): first in the tools row, before the project filter. It draws nothing for a company with no agency clients. The chosen client is the address's `?client=`, and the shell carries it, with `?project=`, to every section.

Migration `20261217600000_marketing_frame_sections.sql` added the frame's keys and seeded them so that no one's access changed: the views that shared a key got their own, given to every role that opened them before (`content.calendar_view`, `content.publishing_view`, `content.accounts_view` from `content.view` or `publishing.schedule`; `studio.brand_view` from `studio.view`; `performance.posts_view` from `performance.view`). The empty sections' keys went to the roles that do that work (coordinator decision, owner may reverse): `plans.view` from `content.view`, `content.plan`, `campaigns.view` or `campaigns.manage`; `engagement.view` from `content.view` or `publishing.schedule`; `market_watch.view` from `performance.view` or `campaigns.view`. These keys open pages; the data behind each page keeps its own checks.

## Permissions

| Key | What it allows |
| --- | --- |
| `campaigns.view` / `.manage` | See campaigns and ads / create, plan and edit them, and save paid ad settings |
| `campaigns.push` | Create, rename and pause at Meta. Never spends |
| `campaigns.activate` | Turn a paused object on at Meta. Spends money |
| `campaigns.budget` | Change a daily budget at Meta. Spends money |
| `performance.view` | See numbers: spend, leads, post results |
| `content.view` / `.plan` | See and plan content |
| `publishing.schedule` | Put an approved post on the calendar |
| `publishing.publish` | Release it to go out. Without this key a scheduled post waits |
| `studio.view` | See the writer, profiles and Brand |
| `studio.make` | Learn from posts, draft profiles, write cards |
| `studio.approve` | Approve a profile or a card's words |
| `studio.brand` | Change Brand and the default profile |
| `designer.view` | See the designer: design profiles and designs |
| `designer.make` | Learn from designs, draft design profiles, draw designs, send them to content |
| `designer.approve` | Approve a design profile or a finished design |
| `assets.library` | The asset library |
| `plans.view`, `engagement.view`, `market_watch.view` | Open the Plans, Engagement and Market sections |
| `content.calendar_view`, `content.publishing_view`, `content.accounts_view` | Open the calendar, the publishing list and the publishing accounts |
| `studio.brand_view` | Open Brand (changing it needs `studio.brand`) |
| `performance.posts_view` | Open post results |
| `assets.add` | Upload on Marketing material. Seeded to the roles that held `assets.library` (migration `20261213204000`) |

The server enforces every key: `app_authorize` in `api/_lib/studio/actions.ts`, `api/_lib/meta/http.ts` and `api/_lib/instagram/http.ts`, `app_private.has` in the database functions.

## Paid ads

Nothing changes at Meta until two switches are on, and neither is a permission:

- `APP_META_MANAGE_ENABLED=true`: pause and rename work.
- `APP_META_SPENDING_ENABLED=true`, on top of that: resume and budget work.

Each change is one `app_meta_changes` row, recorded before the request goes out. When the outcome is unclear the row stays open, the object shows "Waiting for confirmation", and the person presses Check; the app reads Meta rather than sending the change again.

`app_marketing_ad_settings` holds the company's placements, WhatsApp destination, currency, smallest budget, Saved Audience and fallback link. A plan copies them when it is prepared. `META_*` stay per company in the environment.

Spend and conversations are Meta's numbers, so the totals and table cells say how much of the chosen period Meta's import covers (`coverage` from `app_paid_ads`, worked out by `app_private.meta_import_coverage`, the same rule as the cost per reservation report). Never imported: "Unknown" in the cards and a dash in the cells. A period reaching beyond the import: "at least" the known amount, with a note naming the imported days. Covered: the totals. Cost per lead shows only for a covered period. Leads are the app's own records and are always counted. Preview each state with `marketing-preview.html?coverage=never` or `?coverage=partial`.

## Social

`BUNDLE_SOCIAL_API_KEY`, `BUNDLE_SOCIAL_TEAM_ID` and `BUNDLE_SOCIAL_ORGANIZATION_ID` name the company's own team. The channel of each platform is read from that team, and only `BUNDLE_SOCIAL_INSTAGRAM_*` is pinned. `/m/social` shows each platform's state and tells the person what to do when one is not connected. Publishing stays off until `automaticPublishingEnabled` and `APP_INSTAGRAM_ENABLED` are on (`docs/instagram-publishing.md`).

## The writer

A writing profile is one way of writing, learned from one company's posts of one post type.

1. A person adds past posts (pasted, or approved content from the app). Posts are text; images are not read.
2. A reading job describes every post and finds the post types itself.
3. A person ticks types and picks a project. A build job drafts each profile and writes three checked samples.
4. A person approves a profile. Five neutral starter profiles ship approved (`20261102400300_starter_writing_profiles.sql`), so a new company can write before it has posts.
5. A brief picks a project, goals and an approved profile. The profile writes the design's words and the caption, and a checker compares every claim with the project's facts.
6. A person approves the words and sends them to a content item.

Approved words go to a content item as text, or to the designer.

The prompts name no company: they read the name and facts from Brand (`app_marketing_brand`), then the company profile (`app_company_profile_public()`). The model has no way to write under a guessed name: without a name, a job fails with a message that says so.

### Running it

The endpoint queues; `worker/src/studioWriter.ts` claims with `FOR UPDATE SKIP LOCKED`; the screens follow the rows through Realtime. Stuck jobs are swept by `mos_writing_jobs_watchdog`. A failed provider call is recorded in `ai_usage`.

To switch it on for a company, in order:

1. Deploy the worker from `infra/studio-writer` to that company's own Fly app, with `APP_PROJECT_REF`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `ANTHROPIC_API_KEY`.
2. Set `activation.enabled` in `config/studio-writer.json` and run `node scripts/generate-runtime-bindings.mjs`.
3. Someone with `ai.manage` turns on the writer in the settings gear.

The default models are `claude-opus-5-5` to write and `claude-sonnet-5-5` to read and check. `ai.manage` can change them in the settings gear.

### On Vercel (AI-12, 12 November 2026; off)

Jobs now have a lane (migration `20261112500005_studio_writer_tick.sql`). A new job is in lane `vercel`: the database timer `app-studio-writer-tick` posts to `/api/studio-writer-tick` every 15 seconds while one is due and none is running, and that route runs it with the same `runOne` (`api/studio-writer-tick.ts` imports `worker/src/studioWriter/runner.ts` directly; it answers at once and works for up to 800 seconds, `vercel.json`). Jobs that existed when the migration ran are set to lane `worker`, their runner until then. A stage that times out twice on Vercel (a provider timeout, or the function cut off and swept by the watchdog, which waits 14 minutes for a Vercel run, longer than it may last) moves the job to lane `worker`, which only the Fly worker claims; the timed-out attempts are given back. The Fly worker's claim (`mos_writing_job_claim`, same name and signature) also takes a `vercel` job more than 2 minutes overdue, so with a backup worker no job is stranded when the tick is off. Without one (`mos_writing_settings.backup_worker`, false by default; set it true only where the Fly writer runs), the second timeout fails the job instead of parking it: the card, run or profile shows "This job is too large to finish here. Split the posts into smaller batches." / «هذه المهمة أكبر من أن تكتمل هنا. قسّم المنشورات إلى دفعات أصغر.». While the AI budget is closed the timer does not post, and its due check labels the waiting `vercel` jobs (`waiting_for`), so AI use counts them; the label clears when the budget opens. Calls above 16,000 output tokens stream through `trackedAnthropicStream`. To use it, besides step 2 above: set `APP_STUDIO_WRITER_TICK_SECRET` and `APP_ANTHROPIC_API_KEY` on the company's Vercel project and put the same secret in its vault as `studio_writer_tick_secret`, with `app_origin`. No Studio page lists jobs, so a job waiting in lane `worker` shows only as its card's «يُكتب الآن» / "Being written" step.

The worker cannot import `src/`: `node scripts/sync-writer-core.mjs` copies `src/lib/studioWriter/core` to `worker/src/studioWriter/core`, and a test fails when the two differ.

## The designer

A design profile is one way of designing, learned from one company's own designs of one type. It is a set of settings a person edits on screen: where the words sit, the headline (a selling line, or the project's name big), the lines and the price, how details are drawn (sentences, or icon pieces in a row, grid, card, band, big numbers or pills), the logo's place, the shading, which of the project's pictures suit it and where the building goes, and what happens when words land on the building. `src/lib/studioDesigner/core/designProfile.ts` turns the settings into the layout the composer draws.

1. A person uploads images of the company's past designs, or takes the final files of its content (`mos_design_learn_examples`).
2. A reading job (`design_read`) describes every design and finds the design types itself.
3. A person ticks or merges types and picks a project. A build job (`design_build`) drafts each profile's settings from the type's examples, and a samples job (`design_samples`) draws three samples (the first also as 9:16) on that project's own pictures.
4. A person changes settings (every save is a new version with new samples) and approves a version. Approval needs drawn samples.
5. A design takes words approved in the writer and an approved profile. `design_make` picks the project's best picture for the profile, draws each size, checks it and fixes it, then a person approves it and sends it to a content item as its final files.

Review, then fix: a design is drawn, checked (text that overflows, collides or is too faint, the safe areas, words on the building), and the one thing wrong is fixed: shorter lines, a soft band behind faint words, and, when the main words sit on the building, more sky (the shown part of the picture moves down and shrinks, fal's Bria Expand paints only the new sky, the original pixels are put back). More sky is a paid picture edit (about $0.04, recorded in `ai_usage`) and runs only with the company's picture-edit switch on and `FAL_KEY` set; otherwise the words stay flagged for a person.

The company's identity is its own: colours are roles (light, soft, accent, dark, shade) filled from Brand's colours (`paletteFromBrand`), the logo is Brand's logo file at its own shape, the footer shows the company's website. The fonts are the product's two (Amiri, Tajawal). Nothing reads competitor tables, and the old `mos_design_examples` table is not this one.

AI use is the company's (`docs/ai-billing.md`): every model call and every picture edit takes a hold under the feature **image design** (`trackFeature: 'image_design'` on the worker's calls), the queue takes nothing while that budget is closed (`app_private.ai_budget_closed`, marked in `waiting_for`), and a job refused mid-way waits with its attempt given back (`mos_design_job_wait`). Before reading the designs or drafting profiles the screen shows the likely cost in riyals (`useAiCostConfirm`). No table a person reads holds a cost or a model: the job queue, which records each job's cost, is the service role's alone, and people see AI use only on Settings > AI use.

Drawn pictures stay in the private bucket `studio-designer`; the screens show them through ten-minute signed links (`design_urls`), and sending to content copies them into Files.

### Running it

The designer runs as the `studioDesigner` lane of the company's combined AI worker (`worker/src/aiWorker.ts`, `infra/ai-worker`, AI-20 and AI-23), with its own capability, `config/studio-designer.json`, its own validator and its own network allowlist; the lane runs the same `runOne` and `sweep` (`worker/src/studioDesigner/runner.ts`). The machine has Chromium and 2 GB, is woken by the database when a design job is queued and stops after five idle minutes. `worker/src/studioDesigner.ts` and `infra/studio-designer` are retired. To switch it on for a company, in order:

1. The company's plan offers the designer (`ai_designer`, feature `image_design`). Outside the plan the settings gear says «ليست ضمن باقتك» / "Not in your plan" and shows no switch, and `/api/marketing-studio` refuses switching it on and every action that would queue a design job with «ليست ضمن باقتك. تواصل مع وصل.» / "Not in your plan. Ask Wassel." (`designerInPlan`, `api/_lib/studio/designActions.ts`); a job queued before the plan changed is closed as `feature_not_offered` by the AI worker's timer (`app_private.ai_worker_close_not_offered`). The company's AI worker exists (`scripts/fleet/ai-worker.mjs`) with `APP_PROJECT_REF`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `APP_ANTHROPIC_API_KEY`, `AI_WORKER_SECRET` and `FAL_KEY`; the company's vault holds `ai_worker_url` and `ai_worker_secret` (`infra/ai-worker/README.md`). `FAL_KEY` is one secret shared by the worker's lanes: file AI needs it (audio and video, `docs/file-ai-configuration.md`), the designer uses it only for picture edits and draws without them when it is missing.
2. Set `activation.enabled` in `config/studio-designer.json` and run `node scripts/generate-runtime-bindings.mjs`.
3. Someone with `ai.manage` turns on the designer, and if wanted its picture edits, in the settings gear (`DesignerSettingsCard`, action `designer_switch`, checked for `ai.manage` and the plan on the server; the gear reads the plan through `designer_plan`, `designer.view`).

The default models are `claude-sonnet-5-5` to read designs and pictures and `claude-opus-5-5` to draft profiles. The worker cannot import `src/`: `node scripts/sync-designer-core.mjs` copies `src/lib/studioDesigner/core` (with the fonts) to `worker/src/studioDesigner/core`, and a test fails when they differ. `designer-preview.html` shows every screen with sample data.
