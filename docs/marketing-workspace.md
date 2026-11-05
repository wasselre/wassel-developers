# Marketing workspace: one journey per project

Last updated: 2026-11-05.

Rebuilt on 2026-11-03 from the marketing platform study (`D:/Coding/Projects/Wassel/research/2026-11-03-marketing-platforms`: eleven competitors, the source audit and its 24-ticket plan). The old workspace sorted work by tool (Paid ads, Social, Studio), so a developer could not see a project's marketing in one place, or what was waiting on them. The new one follows the developer's own path:

**Approved project facts → designs and words → review → a post or a paused campaign → enquiries → visits → signed reservations → the next brief.**

Nothing here sends, spends or publishes by itself. Every external action keeps its own switch (`AGENTS.md`, capability table) and its own permission.

## Sections

| Tab | Address | Opens with | What a developer does there |
| --- | --- | --- | --- |
| Home | `/m` | `overview.view` | What needs them now, every project's journey, and what the company has connected |
| Projects | `/m/projects`, `/m/projects/:id` | `facts.view` | A project's approved facts against live inventory, and everything made, posted and advertised for it |
| Studio | `/m/content`, `/m/studio/*` | `content.view` / `studio.view` | Requests from brief to approved file, the writer, the designer and the brand |
| Social | `/m/calendar`, `/m/social`, `/m/social/results` | `content.view` / `publishing.schedule` | The plan (target dates), what is scheduled at the provider, the accounts, and post results |
| Ads | `/m/campaigns`, `/m/rules` | `campaigns.view` / `rules.view` | Campaigns, ad sets and ads with budget owner and results; notify-only rules and their checks |
| Results | `/m/results` | `performance.view` | Per project and campaign: leads, clients, visits, signed reservations, cancellations, sales and cost, with coverage |

The settings gear keeps its blocks, plus what can work for this company today (readiness).

## Approved facts and freshness

A project's marketing facts are the quotable fields of its record: name, status, the available price, area and bedroom ranges, unit types, handover, payment plan, location and features (the same fields the writer quotes, `worker/src/marketing/script/facts.ts`, kept by the database's rollup triggers). Unit counts are shown but are not part of the fingerprint, so one sale does not stale every design.

- `app_marketing_facts` keeps every approval of a project's facts: the facts, their fingerprint, who approved them and when. Rows are never changed; removing a person clears only who approved. Approving needs the fingerprint of the facts the person saw. An approval is a record that a manager checked the facts, and Home says when inventory moves away from them; it does not gate work. Each design and post is checked on its own, below.
- A content item's final approval records the project's live facts (`app_approval.facts`).
- When the live fingerprint differs, the item is **stale**: it shows what changed, and it cannot be scheduled, handed to a platform (retries included) or put into a new ad step, and its ad cannot be turned on or given more budget, until someone with `content.recheck` confirms it still holds or it is revised. Recording what Meta already created is never blocked. On screen, checking approved work against changed facts is a **recheck** («تحقّق»); reopening it to change it is a **revision** («تعديل»).
- A confirmation (`facts_confirmed`) needs a reason and the fingerprint the person saw (a change in between is refused, `source_changed`). It keeps who, when, why and the facts it covered, so a later change is measured from those facts.
- Stale work says where it is already **booked**: a post handed to a platform (it goes out as it is unless cancelled; the banner offers the cancel) or a running ad (pause it on Campaigns). Nothing is cancelled or paused automatically.
- Items approved before facts were kept are **not checked yet**: labelled, not blocked, and a person can check them once against today's facts, after which they are watched like the rest.
- Every read follows the content scope a person holds (own, team or all), as row security does.

## States a person can trust

- **Creative:** draft, in review, changes requested, approved, stale (facts changed).
- **Delivery:** planned (a target date only), scheduled (a provider job exists), handed over, confirmed (a link and a time from the provider), needs attention, uncertain (never retried blindly).
- **Planned dates** are kept from a year ago to three years ahead. Before recalculating a plan, the database keeps its original step deadlines. Moving a date moves an open step in any revision round only when its recorded planned deadline (`plan_due_at`) still equals both its actual deadline and that original deadline for the same step, and the recalculated step has a deadline. Hand-set, unknown-stamp and revision-specific dynamic deadlines stay unchanged; the result says how many moved, kept their separate deadlines and are now overdue.
- **Paid objects:** configured status, effective status and parent are three facts, never one switch. The budget owner (campaign or ad set) is named.
- **Meta changes:** one unresolved change per object, enforced by the database (`app_meta_changes_one_unresolved`). A recheck confirms it, or, once 15 minutes have passed and Meta still shows the old value, records that it never happened.
- **Queued posts** name the provider account they were queued for. A replaced account holds the post; a handed-over post is looked up on the account it went to.
- **Numbers:** unknown, partial and zero are different. Meta's numbers say how much of the period the import covers.
- **Read identity:** project and rule details clear another record's facts immediately on navigation and accept only the newest read or action for the mounted record. Read failures stay visible with a retry and block decisions until the current record is available. Failed Results summary and reservation-cost reads have an adjacent **Try again** / **أعد المحاولة** control: it repeats the current period and attribution model, clears the old error and figures, shows loading and accepts only the newest attempt. Changing the period or model, or unmounting, makes a pending retry's success or failure obsolete. Rule details show neutral rule and recipient loading text, and do not conclude that nobody can open or receive a rule until the current read succeeds. Rule drafts and deliberate conflict recovery keep the behavior below.

## Rules (notify-only)

A rule watches Meta objects over a window (spend, results, cost per result, CTR) and, while it is on, tells the people it names in the app (`notify_emit`, one notice per check listing what matched, linking to the rule). It never changes anything at Meta.

- Rules are company-wide: one rule can cover the company's campaigns, ad sets and ads in every project. The Rules list, detail and new-rule form hide the project selector and say so; their links retain `?project=` for the return to project-specific sections without filtering the rule.
- Each save is a new version; every check keeps the version, the window, the data's as-of time and coverage, and per object: checked, excluded (with the reason), matched or held back (cooldown, the daily notice limit). Only live objects with at least one daily Meta numbers row inside the window are checked or counted.
- Excluded always: objects with an unresolved change, and objects whose latest change from the app was a person's pause. Paused objects otherwise only when the rule includes them.
- Spend with no result yet: a cost-per-result condition holds once the spend alone passes the threshold (the next result costs at least that); no cost is made up.
- A check whose data is not fully imported for its window is skipped, with the reason, instead of concluding anything.
- People it may tell can open the rules. A rule needs at least one of them to be turned on. The list and the rule page show `tellable`, how many chosen people can still open the rules, and warn when an on rule has nobody left to tell. A rule that is off is a trial: Check now shows what would match and tells nobody.
- Rules that are on are checked in a separate service-role step after each successful import of Meta's numbers, at most five per call; one rule's failure does not cancel the import or the other checks. Only an automatic completed check inside its cadence holds back the next one: a manual check, a trial or a skipped check does not. Dispatch rotates by `app_marketing_rules.last_automatic_attempt_at` (null first, then oldest), recorded before every automatic attempt, so repeated skips and failures that leave no run cannot starve later rules. `due_left` counts the due rules not attempted by that call. Imports run on a timer only where the company has one (`app-meta-insights`); otherwise they run when someone presses Refresh now.
- Editing a rule uses its expected version. A conflicting save reads the newer file separately and keeps the operator's unsaved name and definition; saving, checking, switching and archiving stay blocked until the operator deliberately discards the draft and loads the latest saved rule. Form fields are disabled while an action is in flight, so a successful save cannot erase typing that happened during it.
- Home lists only the notices actually delivered to the reader, matched by the notification's rule-run and person dedupe key; adding a recipient later does not show them an older check's notice.

## Permissions

| Key | What it allows |
| --- | --- |
| `overview.view` | The marketing home |
| `facts.view` | See projects' marketing facts and the work made for them |
| `facts.approve` | Approve a project's marketing facts, and see when inventory moves away from them |
| `content.recheck` | Confirm that an approved design or post still holds after its project's facts changed |
| `rules.view` | See rules and their checks |
| `rules.manage` | Create, change, switch on and check rules |

The existing keys keep their meaning (`docs/marketing-sections.md`). The database checks every key (`app_private.has`); the screens only hide what a role cannot use. The new keys follow what roles already held, so no one loses access: everyone in marketing gets the home; `facts.view` follows `content.view`, `campaigns.view` or `studio.view`; `facts.approve` and `rules.manage` follow `campaigns.manage`; `content.recheck` follows `studio.approve` or `content.override`; `rules.view` follows `campaigns.view`.

A section is shown when its parent page or any child page is permitted. If the parent is denied, its tab opens the first permitted child: Rules for a rules-only role or Post results without the social parent. Entering `/m` without Home access follows that same permitted destination; with no permitted section at all, it shows an access notice instead of opening a denied page. Studio remains available to a studio-only role through its existing parent grant. A link with no separate page inherits its parent's access; every destination still checks its own `PAGE_GRANTS` page.

When Results is filtered to a project, its campaign details and reservation drilldowns include only that project's app campaigns. Unlinked Meta rows and company-wide unattributed totals are hidden because their project is unknown, never implied to belong to the selection. Without a project filter the report remains company-wide.

## What the study's audit found, and where it stands

| Gap | What it was | Here |
| --- | --- | --- |
| G1 | An uncertain Meta change did not block a second one | Closed: one unresolved change per object in the database; the server refuses early; a recheck settles a change Meta never made |
| G2 | Missing Meta numbers read as zero on Paid ads | Closed before this work (`20261103600100_paid_ads_coverage.sql`) |
| G3 | Attribution guessed the creative round by time | Closed for new touches: the round comes from the ad's own approval; older ads say `inferred` |
| G4 | A replaced TikTok or Snapchat account could inherit a queued post | Closed: the queue records the provider account; the runner holds a replaced one |
| G5 | Edited or out-of-date facts kept their old checks | Closed for release: approval keeps the facts; stale work cannot be scheduled, queued, built into an ad or turned on until confirmed or revised |
| G6 | Planning promised a schedule that was switched off | Closed: target dates are planning only (`plan_date`), separate from the provider schedule |
| G7 | No rules, paid Snapchat or social inbox | Rules: notify-only, telling their people in the app after each import. Paid Snapchat and a comments inbox are not built: the study says they follow pilot demand |

Found on the way: saving a campaign preset never worked (`ON CONFLICT (id)` named the function's variable); fixed by naming the constraint. The server's permission helper fell back to a legacy check that let `campaigns.push` and `publishing.schedule` holders through on an error, spending actions included; it now refuses.

## Not in this release

- A timer for Meta's imports where a company has none: scheduling `app-meta-insights` is the company's own activation.
- Cancelling booked posts or pausing ads automatically when facts change: a person decides, from the banner and Home.
- The designer and templates: the studio designer session builds them; the Studio tab links to them.
- The writer pages keep their own section links (`src/pages/Marketing/studio/common.tsx`); inside this workspace they could defer to the shell's.

## Checks

- `node scripts/test-marketing-workspace-database.mjs` (also in `npm test`): 25 checks in PGlite on the real Meta numbers, Paid ads and coverage migrations, with both marketing workspace migrations (`20261104200000`, `20261104990000`). These include later-round planned deadlines and automatic dispatch past five repeatedly skipped/failed older rules.
- `scripts/marketing-dependencies.test.mjs`: ExcelJS 4.4.0 keeps Archiver 5.3.2 and zip-stream 4.1.1; its chain uses UUID 11.1.1, Unzipper 0.12.5, global minimatch 11.0.1 and Glob 14.0.2 only inside Archiver Utils 2.1.0 and 3.0.4. The checks exercise synchronous nested expansion through both installed `file.expand` callers, readdir-glob, exact directory/glob archive contents, and Arabic regular and streaming workbook round trips.
- `src/pages/Marketing/workspace/workspace.test.ts`: navigation by role, Riyadh dates and Saudi weeks, fact wording, results by project, readiness cells. `requestIdentity.test.ts`: deferred out-of-order reads, obsolete failures, same-record refreshes, unmount and stale-action ownership.
- `api/_lib/meta/management.test.ts`, `api/_lib/instagram/runner.test.ts`, `api/_lib/workspaceAccess.test.ts`: G1, the resume and budget-increase checks, G4 and the permission helper. `src/lib/marketingOS/errors.test.ts`: refusals in both languages.
- `marketing-workspace-preview.html`: every page with synthetic data, by role, in Arabic and English (`npm run dev`, then open it). `/m` uses the production Home page, and the fixture bar's direct-entry control opens it without changing the selected role. Requests list/detail and campaign list/detail use production components with local stand-ins; writer/designer and other unavailable areas are labelled preview-only rather than returning Home. New content creates an in-memory brief task with its typed brief and intended message; Open revision preserves the earlier approval and history while opening a new writing round with its reason and cancelling only unsubmitted work. These transitions are a render/workflow stand-in, not durable persistence or a reproduction of the SQL engine; unsupported actions say the preview cannot perform them. In particular, Try now refuses a rule check without changing the rule, its saved version or its history: the preview has no rule engine and records no synthetic run or notification. Results and Rules direct routes use the same shared page-access decision as production, so denied role stubs cannot mount their fixtures; these role stubs are not JWT, server or database authorization proof. Plan-date responses count only task rows actually moved. Rules-only, studio-only, post-results-only and no-permission roles exercise navigation. Two project campaigns exercise scope changes with a reservation drilldown open, and project campaign counts come from the same fixture collection. The fixture bar's conflict control makes the next existing-rule save conflict so draft preservation and deliberate reload can be checked through the actual controls. The default-off read-order controls hold and settle project, rule and report responses by identity, navigate between two records or a new rule, and show in-memory mutation receipts for wrong-target checks. No provider action is available.
- Before releasing to a company: a rolled-back trial of the migration on it (every exact-text patch must find its line; `plpgsql_check` clean).
