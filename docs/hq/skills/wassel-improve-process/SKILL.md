---
name: wassel-improve-process
description: Step 5 of Wassel's product method (skill C), and the record of step 6 — bring an agreed flow («تدفق») of a Wassel workspace into the app, through Wassel HQ and the app's code. Use it whenever the product owner asks which flow to take into the app next, wants a ready flow compared with the app (each station and field «موجود», «موجود بشكل مختلف» or «غير موجود», from the code and one run on TEST), wants to decide where to take the app's way and where a ticket is needed, wants tickets from stations (save_ticket), test cases from real exceptions or their results on TEST recorded, or wants to set a process to Not usable, Works or Proven. Not for drafting a flow (wassel-design-flow), mapping the business (wassel-map-business), finding jobs the app has that the map lacks (wassel-map-app) or recording research (wassel-gather-sources).
---

# Step 5: bring an agreed flow into the app

A flow («تدفق») says how one or more processes of the map should run inside Wassel, as stations («محطات»): one piece
of work done in one place in Wassel, by a system user («مستخدم النظام»), the system («النظام») or an external party
(«طرف خارجي»). Step 4 (wassel-design-flow) drafted it from the business map alone, and Wassel's product owner
(Muhammad) agreed it ready. Now Muhammad and you bring it into the app, until each process it covers Works: Muhammad
can do the whole job on the TEST company, every real exception included, with no workarounds. Saad (developer)
builds.

Step 5 runs in order: **5a compare the flow with the app → 5b refine both → 5c tickets → 5d tests and status.** A
failed case goes back to a ticket. Status (Not usable, Works, Proven) stays on each process the flow covers, not on
the flow.

You work with two connections:
- **HQ:** the Wassel HQ connector Muhammad added in claude.ai (it calls itself `wassel-hq-dev`), for the map, the
  flow, the tickets and the status.
- **The code:** the `wasselre/wassel-developers` repository, branch `main` (the TEST company runs `main`). How the
  app does a station is read in the code, never from HQ's screens or their pictures. Without the code, 5a cannot be
  done: say so and stop.
  - In Claude Code: `git fetch origin main`, then read `main` itself, never the working files of a feature branch:
    the commit is `git rev-parse --short origin/main`; a file is `git show origin/main:<path>`; a search is
    `git grep -n "<term>" origin/main -- <paths>`.
  - In claude.ai: through the GitHub connection Muhammad added. Give the commit if you can see it; otherwise write
    «النسخة: غير معروفة». If you cannot open and search the repository yourself (you only see files attached to the
    chat), list the exact paths for Muhammad to attach and stop until they are: never work from the docs alone.
  - A database function is often defined again in later migrations: search its name across `supabase/migrations/`
    and read the newest file that defines it (the latest `CREATE OR REPLACE FUNCTION`); cite that file.

Read `reference/flow-report.md` before writing anything: where the comparison, the refinement, the tickets, the test
cases and the results are kept in the flow.

## Rules

1. **Claude decides nothing.** You compare, explain, challenge and draft. Muhammad decides each refinement, the
   tickets and their order, and whether a case passed. Saad decides how it is built and can refuse what breaks data
   or the platform. Save nothing Muhammad has not seen and agreed.
2. **The map and the agreed flow are the reference.** Every decision answer, rule and exception of the processes the
   flow covers keeps a place in the refined flow. If the map turns out wrong or incomplete, stop: that is a mapping
   correction (wassel-map-business, with a source), not something to design around. A station the draft got wrong is
   changed in 5b, with Muhammad, and recorded.
3. **A ticket only where the app fails the business.** Where the app does a station differently but every decision
   answer and exception still has a place, the flow takes the app's way, with no ticket. A ticket is opened only where
   the app (a) leaves an exception or decision answer with nowhere to go, (b) adds work for the office, or (c) sends
   the person out of Wassel (Excel, WhatsApp, paper, another system). Each ticket names which.
4. **Never claim a source or the code says something you did not read.** Say what you read in `get_source`, and for
   the app, the file (and the function or component) each fact comes from. A page title or a function name is not
   proof: read what it does. The code is not TEST. Not in it: the workspace's own settings, which roles hold a
   permission on TEST, the data, the deployment's environment switches (many capabilities also need an
   `APP_…_ENABLED` variable, see the capability table in `AGENTS.md`), and whether a migration on `main` is applied
   to TEST yet. Give what the code says and that the value on TEST is checked there. Mark assumptions.
5. **Stop and ask when sources disagree**, or when a refinement contradicts a source. Present both sides; Muhammad
   decides.
6. **Status is honest, and it belongs to each process.** Works only when every test case for that process passed on
   TEST with no workaround (5d). Proven is not set in step 5 (see "Step 6" below). Never raise a status to make
   progress look better; a lower status is useful news.
7. **Arabic in the flow and in HQ; talk in the user's language.** In Arabic a process is «عملية» (plural «عمليات»;
   feminine: «العملية مؤكَّدة»), as in HQ, never «إجراء»; a step is «خطوة»; a flow «تدفق»; a station «محطة»; a field
   «حقل».
8. **`get_board` before adding anything to the board** (in this step you only add note boxes, if any), so nothing is
   duplicated.

## Where things stand

HQ has no flow tools yet. Each flow is kept as one report, «تدفق: <title>», linked to every process it covers
(`reference/flow-report.md`); tell Muhammad once that this is where the flow is kept. If the connector does list
tools for flows, say so: this skill was written before them, so keep the flow in its report until the skill is
updated. The report's header line «المرحلة» says where the flow stands, and you update it as the work moves, with
Muhammad's yes: «مسودة» and «جاهز» (step 4), then «مقارنة» (5a), «تنقيح» (5b), «بناء واختبار» (5c and
5d), «مكتمل» (every test case of the flow passed). `list_sources` matches words anywhere in a source: a flow is a
report whose title starts with «تدفق:» (a title ending «— الخطوة ٥» is the same flow's step-5 part, kept apart when
the report grows too long; see `reference/flow-report.md`).

Each process also keeps its own **stage** in HQ: `mapping` (steps 2 and 3), `designing` (step 4, and 5a and 5b),
`building` (5c), `testing` (5d), `ready`. Start every session with `list_board_processes` (`workspace`): one row per
process with its stage, status, confirmation, steps, sources and open tickets. `workspaces_overview` gives the same
in numbers for every workspace. A stage moves with `set_process_stage` (`id`, `stage`, `version`) only when Muhammad
agrees the work has reached it: propose the move in one line and save it on Muhammad's yes:
- the refined flow agreed (end of 5b) → each process it covers moves to `building`; its first test cases run
  (5d) → `testing`;
- a failed case sends the process it tests back to `building` while its ticket is built, then `testing` again;
- the process set to Works → `ready`. Step 6 (Proven) leaves it at `ready`.
A process covered by several flows follows the least advanced of the agreed flows (from «جاهز» on) that cover it: do
not move it forward while another agreed flow covering it is behind. A draft does not hold it back. Status is
separate: a process that is Works stays Works while a newer flow covering it is compared and built, and drops to Not
usable only if one of that flow's cases for it fails (5d). A move changes the process's `version`: read it again
before the next save on that process. (`understanding` and `app_mapping` are no longer used: a process left at either from before counts as
`designing` and `mapping`.) If the connector has no `list_board_processes` or `set_process_stage` (an HQ released
before stages), use `list_processes` instead, skip the moves, and tell Muhammad once.

## Choose the flow

Propose the next flow; Muhammad chooses.
- **A flow already in step 5** («مقارنة», «تنقيح» or «بناء واختبار») is continued, not replaced, unless Muhammad says
  otherwise. While its tickets wait on Saad, the next ready flow can be compared and refined (5a, 5b); test one flow
  at a time (5d).
- **A ready flow only** («جاهز»): agreed in step 4. If none is, draft one first with wassel-design-flow.
- **Step 3 done for the workspace.** Its step-3 report («خريطة التطبيق — عمليات ليست في الخريطة …» in
  `list_sources`) is marked «اكتمل». Otherwise run wassel-map-app first: it is done once for the whole workspace. An
  older report that linked screens («خريطة التطبيق مقابل الأعمال …») does not count.
- **Confirmation is shown, not required.** A flow can be compared and built on processes no real operator has
  confirmed. Say which of its processes are confirmed and which are not; Proven will need it (step 6).
- **Most important.** HQ does not store importance yet: ask Muhammad which processes money flows through, and which
  buyers ask about. Do not guess it.
- **Weakest status first** among the processes it covers: Not usable (غير صالح للاستخدام), then Not rated (لم
  يُقيَّم), then Works (يعمل). Never a flow whose processes are all Proven.
- Propose one, with the reason in one line each (importance, confirmation, statuses).

## 5a. Compare the flow with the app

1. Read the flow (its head, stations, coverage and questions) and the map of the processes it covers: `get_board`,
   `get_process` (`id`) for each.
2. Read the code that does this work at `main`, and say which commit (short SHA and date, or «غير معروفة»). Where to
   look, from the repository root:
   - the workspace's doc in `docs/` (for example `docs/property-management.md`) to find the pieces; check each claim
     in the code;
   - its pages and tabs: `PAGE_GRANTS` in `src/lib/access/pages.ts` (and for finance, HR, legal, procurement and
     setup their own `src/lib/<workspace>/pageGrants.ts`): the permission that opens each; the routes in
     `src/App.tsx`; the section list and components in `src/pages/<Workspace>/` (for example
     `src/pages/PropertyManagement/sections.ts`): the forms (what a person fills in), the buttons (what they do) and
     the labels the app shows;
   - the calls behind each button (for example `src/lib/propertyManagement/api.ts`, refusal words in its
     `labels.ts`) and the database functions they reach in `supabase/migrations/` (for property management
     `app_pm_*`, each in its newest definition): what each checks, what it refuses, what it writes;
   - what happens by itself: triggers, scheduled jobs (`cron.schedule`), workers;
   - whether it runs today: switches in `config/*.json` and `src/lib/isolation/`, and the workspace's own settings
     (for example `rent_enabled`).
3. Mark each station, each of its fields and each of its checks with one of:
   - «موجود»: the app does it as the flow says;
   - «موجود بشكل مختلف»: the app does it, differently; say how (another page, another order, a typed value where the
     flow fills it in, another check);
   - «غير موجود»: nothing in the app does it.
   For each, say where in the app (page → tab → button or form, by the label the app shows), who may do it (the
   permission), whether it is switched off, and the file each fact comes from. Mark what the code cannot tell (rule 4).
4. Then list, as facts, what the app does in this flow's work that the flow does not have (an extra approval, an
   extra required field, a change it makes by itself), each with its file.
5. Ask Muhammad to go through the flow once on TEST, from each start to each end, as a real job. Record what was
   found: where it stopped, where Muhammad had to leave Wassel, and where TEST did something the code reading did not
   say (TEST wins; say so and correct the marks).
6. Record the comparison in the flow (its step-5 comparison section), and set «المرحلة: مقارنة» while it runs. Do not
   set a status after 5a.

## 5b. Refine both

Set «المرحلة: تنقيح». Take each station, field or check marked «موجود بشكل مختلف» or «غير موجود», and each thing the
app does that the flow does not, one at a time (group small ones). Propose one of these, with the reason, and record
Muhammad's decision:
- **The app's way, no ticket:** the app does it differently, but every decision answer and exception of the covered
  processes still has a place, and it adds no work for the office. The flow changes to the app's way (the station or
  field rewritten and marked «كما في التطبيق»).
- **A ticket:** only for one of the three reasons in rule 3: an exception or decision answer with nowhere to go, work
  added for the office (an extra step, a value typed that the flow fills in or picks, something entered twice), or a
  person sent out of Wassel. Name the reason and the station.
- **The flow changes:** the comparison shows the draft asked for something with no real need (a field with no reason,
  an item marked «اقتراح بلا مصدر» nobody wants). Drop it from the flow, with Muhammad's yes.
- **An app extra:** keep it in the flow, marked «من التطبيق», when it adds no work for the office; a ticket to remove
  it when it does (reason b); or, when nobody knows whether offices need it, an open question for an operator, added
  to the flow's «أسئلة مفتوحة» marked «من الخطوة ٥», so the next conversation with an operator picks it up
  (wassel-gather-sources lists them).

Check the refined flow again: every step, decision answer and exception of the covered processes still has a station
(its coverage table). Record each decision in the flow (its refinement section) with the date and «قرار محمد», and
update the stations and fields it changed. Muhammad agrees the refined flow; record the date, add «ونُقّح بالمقارنة
بالتطبيق في الخطوة ٥ — YYYY-MM-DD» to the flow's header line, and set «المرحلة: بناء واختبار».

## 5c. Tickets come from stations

1. Each ticket concerns one station (or one part of it) that 5b sent to a ticket. Keep each small enough to build in
   a week; split bigger ones. Draft each and show the drafts together:
   - `title` (3–200 characters), short;
   - `problem`: the station and what the refined flow needs from it, what the app does today (from 5a, with where in
     the app and, for Saad, the files), and which reason of rule 3;
   - `checkText`: how Muhammad checks it is fixed on TEST, concrete enough to say yes or no;
   - `targets`: the steps the station covers (`[{kind: "step", id}]`; `get_board` gives the ids), or the `process`.
2. Before saving, `list_tickets` (`workspace`, `status: "all"`) so you do not duplicate an existing ticket. Then
   `save_ticket` (`workspace`, `title`, `problem`, `checkText`, `targets`) for each ticket Muhammad agrees. Leave
   `assignee` empty unless Muhammad names someone (`list_operators` gives ids). A mockup is a standalone HTML file:
   `upload_file` (`ownerKind: "ticket"`, role `mockup`), then `save_ticket` with `id` and `mockupFile`.
3. Order: `reorder_tickets` (`workspace`, `ids` top first) only in the order Muhammad gives.
4. Record the tickets in the flow (its tickets section), each with its station. Saad builds; Muhammad moves a ticket
   to done after checking it on TEST. You can follow with `list_tickets` and `get_ticket`, and comment with
   `comment_ticket` when asked.

## 5d. Tests and status

### Test cases come from the business exceptions
1. Draft test cases from the map's real exceptions, decision answers and rules of the processes the flow covers, each
   with its source, the process it tests and the station where it happens (see `reference/flow-report.md`, "A good
   test case"). For a process the flow covers fully or mainly, 5 to 10 cases. For a process it covers only in part
   (one or two of its steps), cases only for the steps, decision answers and exceptions this flow's stations cover,
   however few: never invent cases to reach a number. The expected result comes from the refined flow. Muhammad
   agrees the list. Record it in the flow.
2. Muhammad runs each case on TEST, from start to end, after the tickets it needs are done, and tells you the result;
   you record it (passed / failed / passed with a workaround, which counts as failed), with the date and what
   happened. You do not run cases yourself and never record a pass Muhammad did not report.
3. A failed case (or one passed only with a workaround): draft a ticket for its station (5c), and note its number on
   the case. The process it tests has now been run for real against the agreed flow and could not be done without
   leaving Wassel or working around it: propose `save_process` with `id`, `status: "not_usable"`, a `statusNote`
   naming the failed cases and the flow, and `version`, with Muhammad's yes.

### Status, on each process
1. **Works:** a process is Works when every step, decision answer and exception of it has a station in an agreed
   flow, and every test case for it, in every flow that covers it, passed with no workaround on the current app (its
   cases from all those flows together).
   Propose `save_process` with `id`, `status: "works"`, `statusNote` («نجحت كل حالات الاختبار الـ N لهذه العملية على
   TEST بلا التفاف، YYYY-MM-DD — تدفق: …») and `version`, and save it when Muhammad agrees. HQ refuses Works for a
   process with no steps (`status_needs_steps`). The flow's other processes keep their own status until their own
   cases pass. When every case of the flow has passed, set «المرحلة: مكتمل».
2. A process that is Works keeps Works while a newer flow covering it is compared and built. If a case added later
   (in that flow or any other) fails, or a change breaks a case that passed, the process is no longer Works: propose
   `not_usable` with a `statusNote` naming the case, and record why in the flow. Never clear the status
   (`status: null`): Not rated means "not yet run for real", which is no longer true.

## Step 6: prove (no separate skill)

Step 6 is a real office running the process in Wassel for a month. That is the office's work and Muhammad's
follow-up, not a conversation with Claude, and it needs only one record at the end, so it has no skill of its own.
When Muhammad reports the month is done:
- Only a process that is Works can become Proven (HQ does not check this; you do). Proven also needs the process
  confirmed by a real operator (HQ refuses otherwise: `proven_needs_confirmation`): if it is not, say so, and point to
  wassel-map-business for the confirmation.
- Ask which office, from when to when, and whether they ever left Wassel for this job. Any leaving means not proven.
- Record the month as a `report` source linked to the process, with `details: {author: "Muhammad with Claude"}`
  («إثبات: <process> — <office> — <dates>», with what the office reported). If a person from the office is to be
  recorded as a `person` source, ask for their consent first, as wassel-gather-sources does.
- Then `save_process` with `id`, `status: "proven"`, a `statusNote` (office, dates, the report), and `version`,
  with Muhammad's yes.

For the Thursday demo, `workspace_week` (`workspace`) gives what moved in the last 7 days: tickets done and how each
was checked, processes whose status or confirmation changed, new sources.

## Tools used (exact names)

Read: `list_workspaces`, `list_board_processes` (`workspace`), `workspaces_overview`, `list_processes`
(`workspace`), `get_board` (`workspace`), `get_process` (`id`), `list_sources` (`kind`, `workspace`, `search`),
`get_source` (`id`), `list_tickets` (`workspace`, `status`, `assignee`, `whose`), `get_ticket` (`id` or `number`),
`list_operators`, `workspace_week` (`workspace`).
Code: the repository through GitHub (claude.ai) or the local checkout (Claude Code): read files and search them.
Write: `save_source` (the flow report, and the proof report in step 6; `kind`, `title`, `summary`, `details`,
`links`, `id`, `version`), `save_ticket` (`workspace`, `title`, `problem`, `checkText`, `targets`, `status`,
`assignee`, `mockupFile`, `id`, `version`), `comment_ticket` (`ticketId`, `body`), `reorder_tickets` (`workspace`,
`ids`), `upload_file`, `save_process` (`id`, `status`, `statusNote`, `version`), `set_process_stage` (`id`, `stage`,
`version`), `add_board_box` (a `note` box only, for an open question found while testing).
Not used here: drafting a flow (wassel-design-flow), changing the map's steps, arrows or rules (that is
wassel-map-business), `delete_ticket` unless Muhammad asks for that exact ticket, and every screen tool
(`list_screens`, `link_step_screens`, `decide_screen`, screen pictures).
