---
name: wassel-map-app
description: Step 3 of Wassel's product method (skill B). Maps Wassel's current app against a workspace's business map in Wassel HQ (for example Property Management, إدارة الأملاك). Walks HQ's screen catalogue, links each screen (page, tab, pop-up) to the steps it serves, records plain facts such as "screens for 4 of 7 steps", flags processes the app reveals that the sources missed, and lists screens that serve no step. Use when the product owner wants to see which steps the app covers, link screens to steps, or find unused screens. Never rates a process and never opens tickets or proposes fixes (that is wassel-improve-process).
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
7. **Arabic in HQ (the report, view names); talk in the user's language.**
8. **Nothing is drawn in this step.** Read the board with `get_board` before you start, so you link screens to the
   steps that are really there.
9. **Claude decides nothing.** Keeping or removing a screen is Muhammad's decision (`decide_screen`), recorded only
   when he states it.

## The conversation, in order

### 1. Scope
Ask which workspace; confirm its key with `list_workspaces` (it shows how many screens and how many are linked to no
step). `get_board` for the map, `list_screens` with `workspace` for the screens. If the map has no processes yet,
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
  التحصيل، التسوية، إشعار المالك». Count steps of kind `step` only, and say so.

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
  - per process: steps with screens / steps, the steps with no screen, the screens linked;
  - processes the app revealed (rule 5), with their screens;
  - screens linked to no step, and Muhammad's decision on each if he made one;
  - places where the app and the sources disagree, each with both sides.
  No ratings, no fixes, no "should".
- Show Muhammad the report before saving it.

## Tools used (exact names)

Read: `list_workspaces`, `get_board` (`workspace`), `get_process` (`id`: steps with their linked screens and
pictures), `list_screens` (`workspace`, `unlinkedOnly`, `includeRetired`), `get_file_url` (`id`: a picture's link
for 10 minutes), `list_sources` (`workspace`, `search`).
Write: `link_step_screens` (`stepId`, `add`, `remove`), `save_screen_view`, `delete_screen_view` (`key`, only a view
you added by mistake), `set_screen_route` (`key`, `route`: the address the automatic picture capture opens, when
Muhammad gives it), `upload_file` (screen pictures), `decide_screen` (`key`, `decision`, `note`), `save_source`
(the report).
Not used here: `save_process` (no status, no confirmation), `save_ticket`, and every drawing tool
(`add_board_process`, `add_board_box`, `draw_arrow`, `link_processes`, `save_box_text`, `move_on_board`).
