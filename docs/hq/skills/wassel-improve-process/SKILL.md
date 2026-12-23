---
name: wassel-improve-process
description: Step 5 of Wassel's product method (skill C), and the record of step 6 — bring an agreed flow («تدفق») on a Wassel workspace's Wassel map («خريطة وصل») in HQ into the app, through Wassel HQ and the app's code. Use it whenever the product owner asks which flow to take into the app next, wants an agreed flow compared with the app (each station, field and check «موجود», «موجود بشكل مختلف» or «غير موجود», from the code and one run on TEST), wants to decide where to take the app's way and where a ticket is needed, wants tickets from stations, test cases from real exceptions or their results on TEST recorded, or wants to set a process to Not usable, Works or Proven. Not for drafting a flow (wassel-design-flow), mapping the business (wassel-map-business), finding jobs the app has that the map lacks (wassel-map-app) or recording research (wassel-gather-sources).
---

# Step 5: bring an agreed flow into the app

A flow («تدفق») says how one or more processes of the map should run inside Wassel, as stations («محطات»): one piece
of work done in one place in Wassel, by a system user («مستخدم النظام»), the system («النظام») or an external party
(«طرف خارجي»). Step 4 (wassel-design-flow) drafted it on HQ's Wassel map («خريطة وصل») from the business map alone,
and Wassel's product owner (Muhammad) agreed it (the flow left `drafting`). Now Muhammad and you bring it into the
app, until each process it covers Works: Muhammad can do the whole job on the TEST company, every real exception
included, with no workarounds. Saad (developer) builds.

Step 5 runs in order, and the flow's stage follows it: **5a compare the flow with the app (`comparing`) → 5b refine
both (`refining`) → 5c tickets (`building`) → 5d tests and status (`testing`, then `ready`).** A failed case goes back
to a ticket. Status (Not usable, Works, Proven) stays on each process the flow covers, not on the flow.

You work with two connections:
- **HQ:** the Wassel HQ connector Muhammad added in claude.ai (it calls itself `wassel-hq-dev`), for the map, the
  flow (its flow tools), the tickets and the status.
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

Read `reference/step5-report.md` before writing anything: what HQ keeps on the flow, and what step 5 keeps in its own
report (the code read, Muhammad's run on TEST, the test cases and their results).

## Rules

1. **Claude decides nothing.** You compare, explain, challenge and draft. Muhammad decides each refinement, the
   tickets and their order, each stage move, and whether a case passed. Saad decides how it is built and can refuse
   what breaks data or the platform. Save nothing Muhammad has not seen and agreed.
2. **The map and the agreed flow are the reference.** Every decision answer, rule and exception of the processes the
   flow covers keeps a place in the refined flow. If the map turns out wrong or incomplete, stop: that is a mapping
   correction (wassel-map-business, with a source), not something to design around. A station the draft got wrong is
   changed in 5b, with Muhammad.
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

- **A flow's stage:** `drafting` (step 4) → `comparing` (5a; a flow that has just left `drafting` is agreed and waits
  here until it is compared) → `refining` (5b) → `building` (5c) → `testing` (5d) → `ready` (every case of the flow
  passed). Move it with `set_flow_stage` (`id`, `stage`, `version`) on Muhammad's yes, as this skill says below. A
  failed case sends the flow back to `building` while its ticket is built, then `testing` again.
- **A process's stage** is only its map's (`mapping`, `mapped`), set in steps 2 and 4; this skill never moves it. A
  process is ready in Wassel when every flow covering it is `ready`.
- `list_flows` (`workspace`): the flows (stage, processes, stations, counts, tickets) and the processes no flow
  covers. Its `markCounts` (for stations, fields and checks: total, marked, missing, differs) show how far 5a has
  got: nothing marked means the flow is agreed but not compared yet. `get_flow` (`id`): one flow in full, with its app marks, its stations' tickets and its coverage.
  `list_board_processes` (`workspace`): each process's status, confirmation and the flows covering it.
  `workspaces_overview` gives the numbers for every workspace.
- **Status across flows:** a process covered by several flows is Works only once its cases in all of them have
  passed (5d). A process that is Works keeps Works while a newer flow covering it is compared and built, and drops to
  Not usable only if one of that flow's cases for it fails.
- Every save takes the `version` you read; HQ refuses a save over someone else's change (`version_conflict`): read
  again, tell Muhammad in one line, and retry once.
- **A flow moved from an old report** («تدفق: <title>», marked «نُقل إلى خريطة وصل» with the line «أقسام الخطوة ٥ لم
  تُنقل بعد»): wassel-design-flow moved its draft; move its step-5 sections here, with Muhammad. Re-enter the marks and
  their notes with `mark_in_app` (5b decisions at the end of each note) and app extras with `save_station`, link the
  tickets already opened (`link_station_ticket`), move the test cases and results into the step-5 report (reuse a
  report «تدفق: <title> — الخطوة ٥» if one exists), set the flow's stage to match where the work stood, and remove the
  line «أقسام الخطوة ٥ لم تُنقل بعد» from the old report.

## Choose the flow

Propose the next flow; Muhammad chooses.
- **A flow already in step 5** (`refining`, `building` or `testing`, or `comparing` with something marked in its
  `markCounts`) is
  continued, not replaced, unless Muhammad says otherwise. While its tickets wait on Saad, the next agreed flow can be
  compared and refined (5a, 5b); test one flow at a time (5d).
- **An agreed flow only:** one that has left `drafting`. A flow at `drafting` goes back to step 4
  (wassel-design-flow).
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

1. Read the flow (`get_flow`: its stations, fields, checks, records, coverage and questions) and the map of the
   processes it covers: `get_board`, `get_process` (`id`) for each. The flow is at `comparing`.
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
3. Mark each station, each of its fields and each of its checks with `mark_in_app` (`kind` `station`, `field` or
   `check`; for a check, `id` is its station's id and `index` its place, 1 = first; `mark`; `note`; `version`):
   - `exists` «موجود»: the app does it as the flow says;
   - `differs` «موجود بشكل مختلف»: the app does it, differently; the note says how (another page, another order, a
     typed value where the flow fills it in, another check);
   - `missing` «غير موجود»: nothing in the app does it.
   Each note says where in the app (page → tab → button or form, by the label the app shows), who may do it (the
   permission), whether it is switched off, and the file each fact comes from. Show Muhammad the marks of a station
   before saving them. Mark what the code cannot tell (rule 4) in the step-5 report.
4. What the app does in a station's work that the flow does not have (an extra approval, an extra required field, a
   change it makes by itself), as facts with their files: that station's «ما في التطبيق وليس في التدفق» (`save_station`
   with `id`, `appExtras`, `version`; send no other list, so nothing else changes).
5. Ask Muhammad to go through the flow once on TEST, from each start to each end, as a real job. Record what was found
   in the step-5 report: where it stopped, where Muhammad had to leave Wassel, and where TEST did something the code
   reading did not say (TEST wins; say so and correct the marks).
6. Do not set a status after 5a.

## 5b. Refine both

Move the flow to `refining` (`set_flow_stage`) on Muhammad's yes. Take each station, field or check marked `differs`
or `missing`, and each app extra, one at a time (group small ones). Propose one of these, with the reason, and record
Muhammad's decision: for a mark, resend it (`mark_in_app`) with the whole note, what 5a found and then «قرار محمد
YYYY-MM-DD: …» (a note replaces the stored one); for an app extra, at the end of the station's `appExtras`
(`save_station` with `id`, `appExtras`, `version`):
- **The app's way, no ticket:** the app does it differently, but every decision answer and exception of the covered
  processes still has a place, and it adds no work for the office. Rewrite the station or field to the app's way
  (`save_station` or `save_field`), and resend its mark as `exists`, the note keeping what 5a found and ending «كما في
  التطبيق — قرار محمد YYYY-MM-DD».
- **A ticket:** only for one of the three reasons in rule 3: an exception or decision answer with nowhere to go, work
  added for the office (an extra step, a value typed that the flow fills in or picks, something entered twice), or a
  person sent out of Wassel. The decision names the reason (أ / ب / ج); the ticket is written in 5c.
- **The flow changes:** the comparison shows the draft asked for something with no real need (a field with no reason,
  an item marked «اقتراح بلا مصدر» nobody wants). Remove it (`delete_field`, or the station's lists without it), with
  Muhammad's yes.
- **An app extra:** keep it, by adding it to the flow (a field, a check or a station marked `exists`, its reason or
  «اقتراح بلا مصدر» as rule 4 of step 4 asks), when it adds no work for the office; a ticket to remove it when it does
  (reason ب); or, when nobody knows whether offices need it, a question for an operator (`save_flow_question` with
  `askOf: "operator"`: HQ keeps that it was raised in step 5, and wassel-gather-sources lists it for the next
  operator).
"Refining" improves the flow and the map together: where the comparison shows the map wrong or incomplete, that is
corrected with wassel-map-business, with a source (rule 2).

An answer to a question raised in step 5 (its `raisedStage` is any stage after `drafting`; Muhammad's decision, or
an operator recorded as a source with wassel-gather-sources): record it on the question (`save_flow_question` with
`id`, `answer` naming its source or «قرار محمد — YYYY-MM-DD», `version`), then finish the decision it was holding
(keep the app extra, or a ticket for reason ب). If the answer changes the map, the map is changed first
(wassel-map-business).

When you resend a station's lists (`save_station`), keep what is stored: each field by its id (or its name), and
each check with the same words and source, which keeps its mark and note by itself; send `appMark` on a check only
to change it (`null` clears it). A line whose map step was deleted carries `removedStep`: send it back, or give the
step that replaced it; leave removed covers (`removed: true`) out of `covers` (sending one is refused). Then check
the refined flow again (`get_flow` coverage): every step, decision answer and exception of the covered processes
still has a place (a station, or for a start or end box of the map the flow's own start, end or hand-off linked to
it). Muhammad agrees the refined flow: move it to `building`.

## 5c. Tickets come from stations

1. Each ticket concerns one station (or one part of it) that 5b sent to a ticket. Keep each small enough to build in
   a week; split bigger ones. Draft each and show the drafts together:
   - a title (3–200 characters), short;
   - the problem: the station and what the refined flow needs from it, what the app does today (from 5a, with where
     in the app and, for Saad, the files), and which reason of rule 3;
   - how Muhammad checks it is fixed on TEST, concrete enough to say yes or no.
2. Before saving, `list_tickets` (`workspace`, `status: "all"`) so you do not duplicate an existing ticket; one that
   already covers the station is linked instead (`link_station_ticket`, `stationId`, `ticketId` or `number`). Then
   `open_station_ticket` (`stationId`, `title`, `problem`, `checkText`) for each ticket Muhammad agrees: HQ files it
   in the flow's workspace, on the steps the station covers, and keeps it on the station. Leave the assignee empty
   unless Muhammad names someone (`save_ticket` with `id` and `assignee`; `list_operators` gives ids). A mockup is a
   standalone HTML file: `upload_file` (`ownerKind: "ticket"`, role `mockup`), then `save_ticket` with `id` and
   `mockupFile`. When you change a ticket with `save_ticket`, send `targets` only if you mean to: targets that include
   a station (`{kind: "station", id}`) replace the ticket's station links; without stations they leave them.
3. HQ makes a goal from each new ticket (`get_ticket_goals`, `ticketId`). The ticket stays as the note on the map; the
   work is planned, discussed and checked on the goal. Order: `order_goals` only in the order Muhammad gives.
4. Saad builds; Muhammad checks the goal's "Done when" lines on TEST (`record_check`). You can follow with `get_goal`
   and the station's tickets in `get_flow`, and write in the goal's discussion with `post_message` when asked.

## 5d. Tests and status

### Test cases come from the business exceptions
1. Draft test cases from the map's real exceptions, decision answers and rules of the processes the flow covers, each
   with its source, the process it tests and the station where it happens (see `reference/step5-report.md`, "A good
   test case"). For a process the flow covers fully or mainly, 5 to 10 cases. For a process it covers only in part
   (one or two of its steps), cases only for the steps, decision answers and exceptions this flow's stations cover,
   however few: never invent cases to reach a number. The expected result comes from the refined flow. Muhammad
   agrees the list. Record it in the step-5 report.
2. Muhammad runs each case on TEST, from start to end, after the tickets it needs are done, and tells you the result.
   Move the flow to `testing` when the first case is run. You record each result (passed / failed / passed with a
   workaround, which counts as failed), with the date and what happened. You do not run cases yourself and never
   record a pass Muhammad did not report.
3. A failed case (or one passed only with a workaround): a ticket for its station (5c), its number noted on the case,
   and the flow back to `building` while it is built. The process it tests has now been run for real against the
   agreed flow and could not be done without leaving Wassel or working around it: propose `save_process` with `id`,
   `status: "not_usable"`, a `statusNote` naming the failed cases and the flow, and `version`, with Muhammad's yes.

### Status, on each process
1. **Works:** a process is Works when every step, decision answer and exception of it has a place in an agreed
   flow, and every test case for it, in every flow that covers it, passed with no workaround on the current app (its
   cases from all those flows together). Propose `save_process` with `id`, `status: "works"`, `statusNote` («نجحت كل
   حالات الاختبار الـ N لهذه العملية على TEST بلا التفاف، YYYY-MM-DD — تدفق: …») and `version`, and save it when
   Muhammad agrees. HQ refuses Works for a process with no steps (`status_needs_steps`). The flow's other processes
   keep their own status until their own cases pass. When every case of the flow has passed, move the flow to `ready`.
2. A process that is Works keeps Works while a newer flow covering it is compared and built. If a case added later
   (in that flow or any other) fails, or a change breaks a case that passed, the process is no longer Works: propose
   `not_usable` with a `statusNote` naming the case, and record why in the step-5 report. If the flow of that case was
   `ready`, move it back to `building` (Muhammad's yes) while its ticket is built. Never clear the status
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
was checked, processes whose status or confirmation changed, flows started or moved to another stage, new sources.

## Tools used (exact names)

Read: `list_workspaces`, `list_board_processes` (`workspace`), `workspaces_overview`, `get_board` (`workspace`), `get_process` (`id`), `list_flows` (`workspace`), `get_flow` (`id`),
`list_sources` (`kind`, `workspace`, `search`), `get_source` (`id`), `list_tickets` (`workspace`, `status`,
`assignee`, `whose`), `get_ticket` (`id` or `number`), `get_ticket_goals` (`ticketId`), `get_goal` (`id`), `list_operators`, `workspace_week` (`workspace`).
Code: the repository through GitHub (claude.ai) or the local checkout (Claude Code): read files and search them.
Flow: `set_flow_stage` (`id`, `stage`, `version`), `mark_in_app` (`kind`, `id`, `index`, `mark`, `note`, `version`),
`save_station` (`id`, `appExtras`, and the lists 5b changes, `version`), `save_field`, `delete_field`,
`save_flow_question` (`flowId`, `text`, `stationIds`, `askOf`, `version`), `open_station_ticket` (`stationId`,
`title`, `problem`, `checkText`), `link_station_ticket` (`stationId`, `ticketId` or `number`, `remove`).
Write: `save_source` (the step-5 report and the proof report in step 6; `kind`, `title`, `summary`, `details`,
`links`, `id`, `version`), `save_ticket` (`id`, `assignee`, `mockupFile`, `status`, `version`, on a ticket already
opened), `order_goals`, `record_check`, `start_discussion`, `post_message`, `upload_file`, `save_process`
(`id`, `status`, `statusNote`, `version`), `add_board_box` (a `note` box only, for an open question found while
testing).
Not used here: drafting a flow (wassel-design-flow), `set_process_stage` (a process's stage is its map's),
`delete_flow`, changing the map's steps, arrows or rules (that is wassel-map-business), `delete_ticket` unless Muhammad
asks for that exact ticket, and every screen tool (`list_screens`, `link_step_screens`, `decide_screen`, screen
pictures).
