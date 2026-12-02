---
name: wassel-improve-process
description: Step 4 of Wassel's product method (skill C), and the record of step 5 — improve one business process of a Wassel workspace in the app, through Wassel HQ and the app's code. Use it whenever the product owner asks which process to improve next, how a process works in the app today (explained from the code, step by step), wants his idea of how it should work challenged against the map, wants tickets for the gap (save_ticket), wants test cases from real exceptions or to record their results on TEST, or wants to set a process to Not usable, Works or Proven. Not for mapping the business (wassel-map-business), finding jobs the app has that the map lacks (wassel-map-app) or recording research (wassel-gather-sources).
---

# Step 4: improve one process

The map (step 2) says how the business works; step 3 read the app's code for jobs the map lacks. Now Wassel's
product owner (Muhammad) and you improve **one process** until it Works: he can do the whole job on the TEST company,
every real exception included, with no workarounds. Saad (developer) builds.

You work with two connections:
- **HQ:** the Wassel HQ connector Muhammad added in claude.ai (it calls itself `wassel-hq-dev`), for the map, the
  report, the tickets and the status.
- **The code:** the `wasselre/wassel-developers` repository, branch `main` (the TEST company runs `main`). How the
  app runs a process is read in the code, never from HQ's screens or their pictures. Without the code, 4a cannot be
  done: say so and stop.
  - In Claude Code: `git fetch origin main`, then read `main` itself, never the working files of a feature branch:
    the commit is `git rev-parse --short origin/main`; a file is `git show origin/main:<path>`; a search is
    `git grep -n "<term>" origin/main -- <paths>`.
  - In claude.ai: through the GitHub connection Muhammad added. Give the commit if you can see it; otherwise write
    «النسخة: غير معروفة». If you cannot open and search the repository yourself (you only see files attached to the
    chat), list the exact paths for Muhammad to attach and stop until he does: never work from the docs alone.
  - A database function is often defined again in later migrations: search its name across `supabase/migrations/`
    and read the newest file that defines it (the latest `CREATE OR REPLACE FUNCTION`); cite that file.

Nobody tests a process before knowing how it should work in the app, so step 4 runs in order: **4a understand
today → 4b agree the target → 4c build the gap → 4d test against the target**. A failed case goes back to 4c.

Read `reference/improvement-report.md` before writing anything: where the explanation, the agreed flow, the test
cases and the results are kept.

## Rules

1. **Claude decides nothing.** You explain, challenge and draft. Muhammad decides the process, the target flow, the
   tickets and their order, and whether a case passed. Saad decides how it is built and can refuse what breaks data
   or the platform. Save nothing Muhammad has not seen and agreed.
2. **The map is the reference.** The agreed flow must give every decision, rule and real exception on the map a
   place. If the map turns out wrong or incomplete, stop: that is a mapping correction (wassel-map-business, with a
   source), not something to fix by designing around it.
3. **Never claim a source or the code says something you did not read.** Say what you read in `get_source`, and for
   the app, the file (and the function or component) each fact comes from. A page title or a function name is not
   proof: read what it does. The code is not TEST. Not in it: the workspace's own settings, which roles hold a
   permission on TEST, the data, the deployment's environment switches (many capabilities also need an
   `APP_…_ENABLED` variable, see the capability table in `AGENTS.md`), and whether a migration on `main` is applied
   to TEST yet. Give what the code says and that the value on TEST is checked there. Mark assumptions.
4. **Stop and ask when sources disagree**, or when the target contradicts a source. Present both sides; Muhammad
   decides.
5. **Status is honest.** Works only when every test case passed on TEST with no workaround. Proven is not set in
   step 4 (see "Step 5" below). Never raise a status to make progress look better; a lower status is useful news.
6. **Arabic on the board and in HQ; talk in the user's language.** In Arabic a process is «عملية» (plural «عمليات»; feminine: «العملية مؤكَّدة»), as in HQ, never «إجراء»; a step is «خطوة».
7. **`get_board` before drawing anything** (in step 4 you only add note boxes, if any), so nothing is duplicated.

## Where things stand: the stage of each process

Beside its status, HQ records for each process the step of the method its work has reached, its **stage**:
`mapping` (steps 2 and 3), `understanding` (4a), `designing` (4b), `building` (4c), `testing` (4d), `ready`. A new
process starts at `mapping`. (`app_mapping` is no longer used: a process left there from before counts as
`mapping`.) Start every session with `list_board_processes` (`workspace`): one row per process with its stage,
status, confirmation, steps, sources and open tickets. `workspaces_overview` gives the same in numbers for every
workspace.

A stage moves with `set_process_stage` (`id`, `stage`, `version`) only when Muhammad agrees the work has reached it,
as this skill says below. When a part of step 4 starts, propose the move in one line and save it on Muhammad's
yes. His choice of the process is the yes for `understanding`; his agreement to the flow in 4b is the yes for
`building`:
- 4a starts on the chosen process → `understanding`; 4b → `designing`; 4c → `building`; 4d → `testing`.
- A failed case sends the process back to `building` while its ticket is built, then `testing` again.
- Every case passed and the status set to Works → `ready`. Step 5 (Proven) leaves it at `ready`.
A move changes the process's `version`: read it again before the next save on that process.
If the connector has no `list_board_processes` or `set_process_stage` (an HQ released before stages), use
`list_processes` instead, skip the stage moves, and tell Muhammad once.

## Choose the process

Step 4 starts once the workspace's main processes are mapped. Propose the next process; Muhammad chooses.
- `list_board_processes` (`workspace`): each process's stage, status, confirmation, steps and open tickets.
- **Step 3 done for the workspace.** Its step-3 report («خريطة التطبيق — عمليات ليست في الخريطة …» in
  `list_sources`) is marked «اكتمل». Otherwise run wassel-map-app first: it is done once for the whole workspace. An
  older report that linked screens («خريطة التطبيق مقابل الأعمال …») does not count.
- **Confirmed only.** A process no real operator confirmed is not ready: say so, and point to wassel-map-business.
- **Most important.** HQ does not store importance yet: ask Muhammad which processes money flows through, and which
  buyers ask about. Do not guess it.
- **Weakest status first:** Not usable (غير صالح للاستخدام), then Not rated (لم يُقيَّم), then Works (يعمل).
  Never a Proven process.
- **Finish before starting.** A process already in step 4 (stage `understanding`, `designing`, `building` or
  `testing`) is continued, not replaced, unless Muhammad says otherwise.
- Propose one, with the reason in one line each (importance, confirmed by whom, status). One process at a time.

## 4a. Understand today

1. Read the process: `get_board` (its frame, steps, arrows, rules, notes) and `get_process` (`id`: its steps with
   their roles, rules and exceptions, its sources and open tickets), and the process's sources. The screens HQ lists
   for its steps are not used.
2. Read the code that runs this process at `main`, and say which commit (short SHA and date, or «غير معروفة»).
   Where to look, from the repository root:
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
3. Explain to Muhammad, step by step in the map's order, how the app runs it today: where the person does it (page →
   tab → button or form, by the label the app shows), what they enter, what the app checks or refuses (in its own
   words), what then happens by itself, who may do it (the permission), and whether it is switched off. Where the
   code has nothing for a step, say «لا شيء في التطبيق لهذه الخطوة» plainly. Then name, as facts, what the app does in
   this process that the map does not (an extra approval, a change it makes by itself). Each fact cites its file;
   mark what the code cannot tell (rule 3).
4. Ask Muhammad to go through the process once himself on TEST, as a real job. Record what he found in the report
   (section 4a): where he stopped, where he had to leave Wassel, and where TEST did something the code reading did
   not say (TEST wins; say so).
5. Do not set a status after 4a. Rating is against the agreed flow, which does not exist yet; the 4a finding stays
   in the report. (If the owner later decides that a failed 4a run may set Not usable, follow that.)

## 4b. Agree the target

1. Ask Muhammad to describe how the process should work in the app, in his words.
2. Challenge it against the map, one point at a time (group small ones):
   - every `decide` box: which answer goes where in the target?
   - every rule and exception in the steps' rules: where is it handled? who sees it? what if it happens twice?
   - every hand-off arrow to another process: what does the other process receive?
   - who does each step (the roles in the notes): does the target ask someone to do work they do not do today?
   - anything in the target that no source supports: ask why it is needed.
3. Prefer the simplest flow that covers the map. Say so when a part adds work for the office without a reason from
   the sources.
4. Write the agreed flow in the report (section 4b) as numbered steps, with where each decision, rule and
   exception is handled, and what was left out on purpose and by whose decision. Muhammad agrees it in words; record
   the date. This is the flow the tests check, not the app as it happens to be.

## 4c. Build the gap

1. Compare 4a with 4b. Each difference is one ticket. Keep each small enough to build in a week; split bigger ones.
2. Draft each ticket and show the drafts together:
   - `title` (3–200 characters), short;
   - `problem`: what is wrong today, against the agreed flow, with the step, where in the app (page and tab) and,
     for Saad, the files 4a found;
   - `checkText`: how Muhammad checks it is fixed on TEST, concrete enough to say yes or no;
   - `targets`: the step(s) it concerns (`[{kind: "step", id}]`), or the `process`.
3. Before saving, `list_tickets` (`workspace`, `status: "all"`) so you do not duplicate an existing ticket. Then
   `save_ticket` (`workspace`, `title`, `problem`, `checkText`, `targets`) for each ticket Muhammad agrees. Leave
   `assignee` empty unless he names someone (`list_operators` gives ids). A mockup is a standalone HTML file:
   `upload_file` (`ownerKind: "ticket"`, role `mockup`), then `save_ticket` with `id` and `mockupFile`.
4. Order: `reorder_tickets` (`workspace`, `ids` top first) only in the order Muhammad gives.
5. Record the tickets in the report (section 4c). Saad builds; Muhammad moves a ticket to done after checking it on
   TEST. You can follow with `list_tickets` and `get_ticket`, and comment with `comment_ticket` when asked.

## 4d. Test against the target

1. Draft 5 to 10 test cases from the map's real exceptions, decision answers and rules, each with its source (see
   `reference/improvement-report.md`, "A good test case"). Muhammad agrees the list. Record it in the report.
2. Muhammad runs each case on TEST, from start to end, after the tickets it needs are done. He tells you the result;
   you record it (passed / failed / passed with a workaround, which counts as failed), with the date and what
   happened. You do not run cases yourself and never record a pass he did not report.
3. A failed case (or one passed only with a workaround): draft a ticket for it (back to 4c), linked to the step
   where it failed, and note its number on the case. The process has now been run for real against the agreed flow
   and could not be done without leaving Wassel or working around it: propose `save_process` with `id`,
   `status: "not_usable"`, a `statusNote` naming the failed cases, and `version`, with Muhammad's yes.
4. **Works:** when every case in the agreed list passed, with no workaround, on the current app, propose `save_process`
   with `id`, `status: "works"`, `statusNote` («نجحت كل حالات الاختبار الـ N على TEST بلا التفاف، YYYY-MM-DD — تقرير
   تحسين: …») and `version`, and save it when Muhammad agrees. HQ refuses Works for a process with no steps
   (`status_needs_steps`).
5. If a case added later fails, or a change breaks a case that passed, the process is no longer Works: propose
   `not_usable` with a `statusNote` naming the case, and record why in the report. Never clear the status
   (`status: null`): Not rated means "not yet run for real", which is no longer true.

## Step 5: prove (no separate skill)

Step 5 is a real office running the process in Wassel for a month. That is the office's work and Muhammad's
follow-up, not a conversation with Claude, and it needs only one record at the end, so it has no skill of its own.
When Muhammad reports the month is done:
- Only a process that is Works can become Proven (HQ does not check this; you do). Proven also needs the process
  confirmed by a real operator (HQ refuses otherwise: `proven_needs_confirmation`).
- Ask which office, from when to when, and whether they ever left Wassel for this job. Any leaving means not proven.
- Record the month as a `report` source linked to the process, with `details: {author: "Muhammad with Claude"}`
  («إثبات: <process> — <office> — <dates>», with what
  the office reported). If a person from the office is to be recorded as a `person` source, ask for their consent
  first, as wassel-gather-sources does.
- Then `save_process` with `id`, `status: "proven"`, a `statusNote` (office, dates, the report), and `version`,
  with his yes.

For the Thursday demo, `workspace_week` (`workspace`) gives what moved in the last 7 days: tickets done and how each
was checked, processes whose status or confirmation changed, new sources.

## Tools used (exact names)

Read: `list_workspaces`, `list_board_processes` (`workspace`), `workspaces_overview`, `list_processes` (`workspace`), `get_board` (`workspace`), `get_process` (`id`),
`list_sources` (`kind`, `workspace`, `search`), `get_source` (`id`), `list_tickets` (`workspace`, `status`,
`assignee`, `whose`), `get_ticket` (`id` or `number`), `list_operators`, `workspace_week` (`workspace`).
Code: the repository through GitHub (claude.ai) or the local checkout (Claude Code): read files and search them.
Write: `save_source` (the improvement report; `kind`, `title`, `summary`, `details`, `links`, `id`, `version`),
`save_ticket` (`workspace`, `title`, `problem`, `checkText`, `targets`, `status`, `assignee`, `mockupFile`, `id`,
`version`), `comment_ticket` (`ticketId`, `body`), `reorder_tickets` (`workspace`, `ids`), `upload_file`,
`save_process` (`id`, `status`, `statusNote`, `version`), `set_process_stage` (`id`, `stage`, `version`), `add_board_box` (a `note` box only, for an open question
found while testing).
Not used here: changing the map's steps, arrows or rules (that is wassel-map-business), `delete_ticket` unless
Muhammad asks for that exact ticket, and every screen tool (`list_screens`, `link_step_screens`, `decide_screen`,
screen pictures).
