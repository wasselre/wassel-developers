---
name: wassel-map-app
description: Step 3 of Wassel's product method (skill B) — map Wassel's current app against a workspace's business map in Wassel HQ. Use it whenever the product owner wants to link app screens (pages, tabs, pop-ups) to the map's steps, know how many steps have screens, find screens that serve no step, record a keep or remove decision on a screen, or find processes the app shows that the sources missed. It records facts only — never ratings, fixes or tickets. Not for drawing business processes (wassel-map-business) or improving a process (wassel-improve-process).
---

# Step 3: map the app against the map

The business map (step 2) says how the work runs in real offices. You and Wassel's product owner (Muhammad) now
walk Wassel's current app, screen by screen, and record which steps of that map each screen serves. This is still
mapping: the app is one more way to discover processes. You work only through the HQ connection (the Wassel HQ connector Muhammad
added in claude.ai; it calls itself `wassel-hq-dev`), on HQ's screen catalogue («الشاشات» in «مساحة التطوير», https://hq.wassel.re).

## Rules

1. **Facts only. Never rate, never fix.** Record what exists: which screens serve which steps, which steps have no
   screen, which screens serve no step. No "good", "weak", "broken", "should": not in chat, not in HQ. Do not set a
   process's `status` (every process stays Not rated until step 4), do not open tickets, do not draft fixes. If
   Muhammad starts on fixes, note them in chat for step 4 and come back to the facts.
2. **A link is a fact Muhammad agrees.** Propose each screen–step link from the screen's name, address and picture,
   and link it when Muhammad agrees. A link means "a person doing this step uses this screen". If you cannot see the
   picture, say so and ask him to look at it in HQ or on the TEST company.
3. **Never claim a screen does something you did not see.** A screen's name is not proof of what it does. Say what
   you saw (its picture, its labels) and what you assume.
4. **The map is not changed from the app.** Do not add steps, rules or arrows to existing processes because the app
   has them. A step the app has and the map lacks is a question for the sources (rule 5).
5. **Flag what the app reveals.** A screen that serves a job no process on the map covers may reveal a process the
   sources missed. Record it in the facts report (section 4) with its screens, and do not draw it: the board is the
   business map, where every box has a source. Tell Muhammad it needs a real source (ask an operator whether
   offices do this job); once he has one, he maps it with wassel-map-business.
6. **Stop and ask when the app and the sources disagree** (for example the app has an approval the operators never
   mentioned). Record it as a fact in the report; do not choose.
7. **Arabic in HQ (the report, view names); talk in the user's language.** In Arabic a process is «عملية» (plural «عمليات»; feminine: «العملية مؤكَّدة»), as in HQ, never «إجراء»; a step is «خطوة».
8. **Nothing is drawn in this step.** Read the board with `get_board` before you start, so you link screens to the
   steps that are really there.
9. **Claude decides nothing.** Keeping or removing a screen is Muhammad's decision (`decide_screen`), recorded only
   when he states it.

## Where things stand: the stage of each process

Beside its status, HQ records for each process the step of the method its work has reached, its **stage**:
`mapping` (step 2), `app_mapping` (3), `understanding` (4a), `designing` (4b), `building` (4c), `testing` (4d),
`ready`. A new process starts at `mapping`. Start every session with `list_board_processes` (`workspace`): one row
per process with its stage, status, confirmation, steps, steps with screens, sources and open tickets.
`workspaces_overview` gives the same in numbers for every workspace.

A stage moves with `set_process_stage` (`id`, `stage`, `version`) only when Muhammad agrees the work has reached it,
as this skill says below:
- Work on a process whose map Muhammad says is agreed. When you start on it, move it from `mapping` to
  `app_mapping`. A process still being mapped stays at `mapping`: say so and skip it.
- It stays at `app_mapping` when step 3 is done for it; step 4 (wassel-improve-process) moves it on. It changes the process's `version`: read it again before the next save on that process.
If the connector has no `list_board_processes` or `set_process_stage` (an HQ released before stages), use
`list_processes` instead, skip the stage moves, and tell Muhammad once.

## The conversation, in order

### 1. Scope
Ask which workspace; confirm its key with `list_workspaces` (it shows how many screens and how many are linked to no
step). `list_board_processes` for where each process stands, `get_board` for the map, `list_screens` with `workspace` for the screens. If the map has no processes yet,
stop: step 2 (wassel-map-business) comes first.

### 2. Process by process
For each process on the map, in the order the work flows:
- List its steps from `get_board` (decisions and notes excluded unless a screen clearly serves a decision).
- For each step, propose the screens that serve it: pages, tabs and named views. A pop-up, drawer or dialog that is
  not yet in the catalogue can be added with `save_screen_view` (`pageKey`, `name` slug, `labelEn`, `labelAr`,
  `viewKind`) and its picture uploaded with `upload_file` (`ownerKind: "screen"`, `ownerId` = the view key, role
  `picture`) when Muhammad gives one.
- Link what Muhammad agrees: `link_step_screens` (`stepId`, `add: [screen keys]`; `remove` to undo a wrong link).
- A step with no screen is a fact: say it plainly, do not invent one.
- Before leaving the process, state its facts in one line, for example «4 من 7 خطوات لها شاشات؛ لا شاشة لـ:
  التحصيل، التسوية، إشعار المالك». Count from `get_board` the boxes of kind `step` and
  `decide` (start, end and note boxes are served by no screen), and say so («من 9 خطوات وقرارات»). HQ's process
  list counts every box but notes, so its numbers can be higher.

### 3. What the app shows that the map does not
- `list_screens` with `workspace` and `unlinkedOnly: true`: screens linked to no step (screens Muhammad already
  decided to keep are left out). For each, say what it seems to be for.
- Sort them into: serves a step you missed linking (link it), serves a job the map does not have (rule 5), or serves
  nothing found in the business (a candidate for removal).
- Candidates for removal are a list, not a decision. Only when Muhammad decides: `decide_screen` (`key`,
  `decision: keep` with a required `note` saying why, or `remove` with a note). `decision: null` clears one. A removal becomes a
  ticket only in step 4 (wassel-improve-process, "Screens decided for removal"), when Muhammad asks.

### 4. The facts report
Record the result as one `report` source, so the facts are kept with the workspace and step 4 can read them:
- `list_sources` with `search` «خريطة التطبيق» first; update the existing report rather than making a new one: `get_source`, then
  `save_source` with `id`, `version` and the whole new summary (it replaces the stored one).
- `save_source` with `kind: "report"`, `title` «خريطة التطبيق مقابل الأعمال — <workspace> — <date>», `details:
  {author: "Muhammad with Claude"}`, `links: [{kind: "workspace", id: "<key>"}]`, and a markdown `summary` with:
  - per process: steps with screens / steps, the steps with no screen, the screens linked, and «اكتمل» once
    Muhammad agrees step 3 is done for it (step 4 starts only on a process marked so);
  - processes the app revealed (rule 5), with their screens;
  - screens linked to no step, and Muhammad's decision on each if he made one;
  - places where the app and the sources disagree, each with both sides.
  No ratings, no fixes, no "should".
- Show Muhammad the report before saving it.

## Tools used (exact names)

Read: `list_workspaces`, `list_board_processes` (`workspace`), `get_board` (`workspace`), `get_process` (`id`: steps with their linked screens and
pictures), `list_screens` (`workspace`, `unlinkedOnly`, `includeRetired`), `get_file_url` (`id`: a picture's link
for 10 minutes), `list_sources` (`workspace`, `search`).
Write: `set_process_stage` (`id`, `stage`, `version`), `link_step_screens` (`stepId`, `add`, `remove`), `save_screen_view`, `delete_screen_view` (`key`, only a view
you added by mistake), `set_screen_route` (`key`, `route`: the address the automatic picture capture opens, when
Muhammad gives it), `upload_file` (screen pictures), `decide_screen` (`key`, `decision`, `note`), `save_source`
(the report).
Not used here: `save_process` (no status, no confirmation), `save_ticket`, and every drawing tool
(`add_board_process`, `add_board_box`, `draw_arrow`, `link_processes`, `save_box_text`, `move_on_board`).
