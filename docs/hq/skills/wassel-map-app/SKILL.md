---
name: wassel-map-app
description: Step 3 of Wassel's product method (skill B) — find the jobs Wassel's app already runs that a workspace's business map in Wassel HQ does not have, by reading the app's code (the wassel-developers repository on GitHub). Use it whenever the product owner asks what the app does that the map is missing, which processes exist in the app but not on the board, wants step 3 done (or done again) for a workspace (for example إدارة الأملاك), or brings an operator's answer about a job step 3 found, in Arabic or English. It reads code and records facts only — never screens, ratings, fixes or tickets. Not for drawing processes (wassel-map-business), designing how a process should run in Wassel (wassel-design-flow), comparing a flow with the app (wassel-improve-process, step 5) or recording research (wassel-gather-sources).
---

# Step 3: what the app runs that the map does not have

The business map (step 2) says how the work runs in real offices. Wassel's app may already run jobs nobody mentioned
in the sources. Step 3 finds them, and nothing more: you read the app's code for the workspace, list the jobs it
runs, compare them with the processes on the map, and report the jobs no process covers. Each one is a question for
a real operator ("do offices do this?"), not a box on the board. How the app does a flow's stations (forms,
permissions, refusals) is not read here: that is the comparison in step 5.

You work with two connections:
- **The code:** the `wasselre/wassel-developers` repository, branch `main` (the TEST company runs `main`). See
  "Reading the code" below. If the code cannot be read in the chat, say so and stop.
- **HQ:** the Wassel HQ connector Muhammad added (it calls itself `wassel-hq-dev`), for the map and the report.

HQ's screen catalogue (`list_screens`, the screens linked to steps, screen pictures) is not used: a screen's name and
picture are not evidence of what the app does. The code is.

## Rules

1. **Facts only. Never rate, never fix.** Record what the code does. No "good", "weak", "should": not in chat, not in
   HQ. No status, no tickets, no drafted fixes. If Muhammad starts on fixes, note them for step 5 and come back.
2. **Never claim the code does something you did not read.** Each fact names the file it comes from. A name (a page
   title, a function name, a doc) is not proof: read what it does. The docs in `docs/` help you find the code but are
   not facts on their own; where a doc and the code differ, the code wins, and you say so. Never present the list as
   complete when part of the code was not read (section 2).
3. **Say what the code cannot tell.** The code is not TEST. Not in it: the workspace's own settings, which roles hold
   a permission on TEST, the data, the deployment's environment switches (many capabilities also need an
   `APP_…_ENABLED` variable, see the capability table in `AGENTS.md`), and whether a migration on `main` is applied
   to TEST yet. Give what the code says and that the value on TEST is checked there.
4. **The map is not changed from the app.** Nothing is drawn in this step. A job the app runs that the map lacks
   needs a real source before anyone draws it: an operator saying offices do this job. Then Muhammad maps it with
   wassel-map-business.
5. **Muhammad decides what counts as missing.** Whether a job is part of a process already on the map or a job of its
   own is his call. Show the job and the closest process, and record his answer.
6. **Arabic in HQ (the report); talk in the user's language.** In Arabic a process is «عملية» (plural «عمليات»;
   feminine: «العملية مؤكَّدة»), as in HQ, never «إجراء»; a step is «خطوة».
7. **Claude decides nothing.** You read, list and draft; Muhammad agrees the list and the report.

## Reading the code

- **In Claude Code:** `git fetch origin main`, then read `main` itself, never the working files of a feature branch:
  the commit is `git rev-parse --short origin/main`; a file is `git show origin/main:<path>`; a search is
  `git grep -n "<term>" origin/main -- <paths>`.
- **In claude.ai:** through the GitHub connection to `wasselre/wassel-developers`, branch `main`. Give the commit if
  you can see it; otherwise write «النسخة: غير معروفة». If you cannot open and search the repository yourself (you
  only see files attached to the chat), list the exact paths for Muhammad to attach and stop until he does: never
  work from the docs alone.
- **A database function is often defined again in later migrations.** Search its name across `supabase/migrations/`
  and read the newest file that defines it (the latest `CREATE OR REPLACE FUNCTION`); cite that file.

## Where things stand

Step 3 is done once for the whole workspace and moves no stage. Start with `list_board_processes` (`workspace`) for
the processes on the map; on an HQ without it, use `list_processes`. Step 4 (drafting flows) does not wait for step
3; step 5 (comparing a flow with the app) does: it needs this step's report marked «اكتمل».

## The conversation, in order

### 1. Scope
Ask which workspace and confirm its key with `list_workspaces`. `list_board_processes` and `get_board` for the
processes on the map and what starts and ends each. If the map has no processes yet, stop: step 2
(wassel-map-business) comes first.

Find the last step-3 report: `list_sources` (`workspace`, `search` «خريطة التطبيق»). A report whose title has
«عمليات ليست في الخريطة» is this step's: read it (`get_source`), say from which commit it was made and which of its
jobs are still open. An older report from when step 3 linked screens («خريطة التطبيق مقابل الأعمال …») is history:
its screen links are not facts, and its list of app work the map lacks only tells you where to look in the code.

### 2. Read the workspace's code
Say which commit you read. Read only what tells you which jobs the app runs:
- **The sections, which are your reading plan:** the workspace's pages and tabs in `PAGE_GRANTS`
  (`src/lib/access/pages.ts`, and for finance, HR, legal, procurement and setup their own
  `src/lib/<workspace>/pageGrants.ts`), the routes in `src/App.tsx`, and the section list in the workspace's page
  folder (for property management `src/pages/PropertyManagement/sections.ts`). The workspace's doc in `docs/` (for
  example `docs/property-management.md`) is an index of what was built; check each claim in the code.
- **In each section:** which records it shows, and what a person starts or moves there (the main buttons). Follow a
  button to the function it calls (for property management `src/lib/propertyManagement/api.ts`, then `app_pm_*` in
  `supabase/migrations/`) only as far as needed to see which record moves to which state.
- **The records and their states** (status columns and their allowed values): a record moving through states is
  usually a job.
- **What happens by itself:** triggers, scheduled jobs (`cron.schedule`) and workers.
- **Built but switched off:** the switch that keeps a job off (`config/*.json`, `src/lib/isolation/`, the module in
  `config/modules.json`, or a workspace setting such as `rent_enabled`). A job that is switched off is still in the
  app: mark it off, with its switch.

Not read here: who may do what (permissions), forms field by field, refusals and checks. They belong to the
comparison in step 5.
Keep a list of the sections you opened and the ones you did not.

Group what you read into jobs: each starts with an event, moves one or more records through states by people's
actions (or by itself), and ends with a result. Name each job in Arabic in the words an office would use, not the
code's.

### 3. Compare with the map
For each job, look for the process on the map that covers it (`get_board`: its start, steps and ends):
- **Covered:** a process on the map does this job. Name the process; nothing more to record. (How the app does it is
  compared with that process's flow in step 5.)
- **Not on the map:** no process covers it. This is what step 3 is for.
- **Unclear:** it could be part of a process or a job of its own (for example an approval the app adds before a
  step). Show Muhammad the job and the closest process; he decides (rule 5).

Show Muhammad the jobs as one table: the job, what starts and ends it in the app, switched off or not (with the
switch), where in the code, and your answer. He agrees or corrects each line.

### 4. The report
One `report` source per workspace, so the guide and the other steps can read it:
- If this step's report exists, update it: `get_source`, then `save_source` with `id`, `version`, the new date in the
  title and the whole new summary (it replaces the stored one). Keep each job's answer from the old report.
- Otherwise `save_source` with `kind: "report"`, `title` «خريطة التطبيق — عمليات ليست في الخريطة — <workspace> —
  <date>», `details: {author: "Muhammad with Claude"}`, `links: [{kind: "workspace", id: "<key>"}]`, and a markdown
  `summary`:
  - the commit read (`main`, SHA and date, or «غير معروفة»);
  - the sections opened, and those not opened; if any was not opened, the line «القائمة قد تكون ناقصة: لم تُقرأ …»;
  - **jobs the app runs that the map does not have**, each with: what it is in office words, what starts and ends
    it, switched off or not (with the switch), where in the code, the question to ask an operator, and its answer:
    «مفتوح», «أكّده مشغّل — <source>» or «لا تقوم به المكاتب — <source>»;
  - jobs Muhammad judged part of a process on the map, one line each with that process, so they are not raised
    again;
  - «اكتمل — <date>» once Muhammad agrees step 3 is done for the workspace (comparing a flow with the app in step 5
    needs it; drafting flows in step 4 does not). On a run again, the old mark stays until Muhammad agrees the new
    report; then it is rewritten with the new date.
  No ratings, no fixes, no "should".
- Show Muhammad the report before saving it.

### 5. Close
Tell Muhammad in a few lines: how many jobs you found in the sections you read (and which sections were not read),
how many the map covers, the ones it does not, and that each needs an operator's word (step 1,
wassel-gather-sources) before it is drawn (step 2, wassel-map-business).

## When an operator answers

When Muhammad brings an operator's answer about a job in the report (the operator and the conversation recorded as
sources with wassel-gather-sources first), update that job's line: «أكّده مشغّل — <source>» or «لا تقوم به المكاتب —
<source>». A confirmed job is then drawn with wassel-map-business, from that source.

## Running it again

Run step 3 again when Muhammad asks, or when the workspace's code has changed since the report's commit (new
sections, records or migrations for it; in Claude Code `git log --oneline <commit>..origin/main -- <the workspace's
paths>`). Say what changed, then sections 2 to 4 again.

## Tools used (exact names)

HQ, read: `list_workspaces`, `list_board_processes` (`workspace`), `list_processes` (`workspace`), `get_board`
(`workspace`), `list_sources` (`workspace`, `search`), `get_source` (`id`).
HQ, write: `save_source` (the report).
Code: the repository, as "Reading the code" says.
Not used here: every screen tool (`list_screens`, `link_step_screens`, `decide_screen`, `save_screen_view`,
`delete_screen_view`, `set_screen_route`, screen pictures), `set_process_stage`, `save_process`, `save_ticket`, and
every drawing tool (`add_board_process`, `add_board_box`, `draw_arrow`, `link_processes`, `save_box_text`,
`move_on_board`).
