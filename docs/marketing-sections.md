# Marketing: three sections and a settings gear

`/m` opens the first section a person's role holds (`src/pages/Marketing/sections.ts`). The older pages have no routes: their API was removed, and their addresses land on `/m`. A campaign's own page stays open to someone working on its content; row security decides which campaigns they see.

| Section | Address | Opens with | What it does |
| --- | --- | --- | --- |
| Paid ads | `/m/campaigns` | `campaigns.view` | Campaigns, ad sets and ads with budget and results, leads by ad, create paused, pause, resume, rename and budget |
| Social | `/m/social` | `content.view` or `publishing.schedule` | Connected accounts, calendar, posts and results, through one publishing path |
| Studio | `/m/studio` | `studio.view` | The writer, writing profiles, Brand, and an empty place for the designer |
| Settings gear | `/m/settings` | each block's own key | Paid ad settings, team and roles, connections, the writer's switch |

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
| `assets.library` | The asset library |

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

The designer is not built. `/m/studio/designer` is a labelled empty place, and approved words go to production as text.

The prompts name no company: they read the name and facts from Brand (`app_marketing_brand`), then the company profile (`app_company_profile_public()`). The model has no way to write under a guessed name: without a name, a job fails with a message that says so.

### Running it

The endpoint queues; `worker/src/studioWriter.ts` claims with `FOR UPDATE SKIP LOCKED`; the screens follow the rows through Realtime. Stuck jobs are swept by `mos_writing_jobs_watchdog`. A failed provider call is recorded in `ai_usage`.

To switch it on for a company, in order:

1. Deploy the worker from `infra/studio-writer` to that company's own Fly app, with `APP_PROJECT_REF`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `ANTHROPIC_API_KEY`.
2. Set `activation.enabled` in `config/studio-writer.json` and run `node scripts/generate-runtime-bindings.mjs`.
3. Someone with `ai.manage` turns on the writer in the settings gear.

The default models are `claude-opus-5-5` to write and `claude-sonnet-5-5` to read and check. `ai.manage` can change them in the settings gear.

The worker cannot import `src/`: `node scripts/sync-writer-core.mjs` copies `src/lib/studioWriter/core` to `worker/src/studioWriter/core`, and a test fails when the two differ.
