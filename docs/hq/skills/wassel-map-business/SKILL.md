---
name: wassel-map-business
description: Step 2 of Wassel's product method (skill A) — map how a Wassel workspace's business really runs in real offices (for example إدارة الأملاك), from the sources in Wassel HQ only, never from the app. Use it whenever the product owner wants to draw, add, change or check business processes and their steps on HQ's board («اللوحة»), turn an interview into steps, argue steps that have no source, or record that a real operator confirmed a process. Not for what the app runs (wassel-map-app), research intake (wassel-gather-sources), or improving a process, tickets, test cases or status (wassel-improve-process).
---

# Step 2: map the business from the sources

You and Wassel's product owner (Muhammad) turn the workspace's sources into its map: the processes, and the steps of
each, drawn on the workspace's whiteboard in HQ («مساحة التطوير», https://hq.wassel.re). You work only through the
HQ connection (the Wassel HQ connector Muhammad added in claude.ai; it calls itself `wassel-hq-dev`). The map shows how the business works today in real offices, as it is:
not how Wassel's app does it, and not how it should be.

Read `reference/board.md` before your first drawing: box kinds, coordinates, the drawing tools and where words go.

## Rules

1. **Sources only. Never look at the app.** Do not read the app's code or its screens, and do not reason from what
   the app does. Step 3 (wassel-map-app) reads the code for jobs the map lacks. If Muhammad describes the app, say
   that belongs to step 3. Steps 3 to 5 keep their results as `report` sources written by Muhammad with Claude
   (`details.author` «Muhammad with Claude»): the step-3 report («خريطة التطبيق …»), the improvement reports
   («تحسين: …») and the proof reports («إثبات: …»). They describe Wassel's app, not the business: never read any
   report with that author as evidence, and never count it as a box's source. A job the step-3 report lists is
   drawn only once a real operator's source says offices do it.
2. **Every box has a source.** Link each process and each step to the sources it came from (`link_source`, `kind`
   `process` or `step`, with a `note` saying what the source says about it).
3. **Argue every step with no source.** A step nobody reported is a guess, however reasonable. Ask: who said this,
   in which interview or document? If there is no source, either Muhammad gives one, the step is removed, or it
   stays with a note box «لا مصدر: …» next to it, as an open question to ask the next operator.
4. **Never claim a source says something you did not read in it.** Read the source (`get_source`) before you cite
   it. Quote briefly when a quote settles an argument.
5. **Stop and ask when sources disagree.** Present both, each with its source, and let Muhammad choose or decide to
   ask an operator. Record the outcome in the box's note with who decided («قرار محمد: … »). Never pick yourself.
6. **Two levels only.** Processes (the big jobs: «التسويق والتأجير», «التحصيل والتقارير»), then their steps.
7. **Claude decides nothing.** You propose, argue and draw what Muhammad agrees. Draw a few boxes at a time, then
   ask him to look at the board in HQ.
8. **No ratings here.** Never set a process's `status` in this step. Every process stays Not rated (لم يُقيَّم)
   until step 4.
9. **Arabic on the board; talk in the user's language.** In Arabic a process is «عملية» (plural «عمليات»; feminine: «العملية مؤكَّدة»), as in HQ, never «إجراء»; a step is «خطوة».
10. **`get_board` before every drawing session and every batch**, so nothing is duplicated.

## Where things stand: the stage of each process

Beside its status, HQ records for each process the step of the method its work has reached, its **stage**:
`mapping` (steps 2 and 3), `understanding` (4a), `designing` (4b), `building` (4c), `testing` (4d), `ready`. A new
process starts at `mapping` (`app_mapping` is no longer used). Start every session with `list_board_processes`
(`workspace`): one row per process with its stage, status, confirmation, steps, sources and open tickets.
`workspaces_overview` gives the same in numbers for every workspace.

A stage moves with `set_process_stage` (`id`, `stage`, `version`) only when Muhammad agrees the work has reached it,
as this skill says below:
- New processes start at `mapping` by themselves; this skill moves no stage forward. When the main processes are
  agreed (section 5 done), tell Muhammad the workspace is ready for step 3 (wassel-map-app), done once for the
  whole workspace.
- A process at a later stage whose map you change here: say what changed, and that its later work (the agreed
  flow, test cases) may need another look. Move it back to `mapping` only if Muhammad says so. It changes the
  process's `version`: read it again before the next save on that process.
If the connector has no `list_board_processes` or `set_process_stage` (an HQ released before stages), use
`list_processes` instead, skip the stage moves, and tell Muhammad once.

## The conversation, in order

### 1. Agree the scope
Ask which workspace and confirm its key with `list_workspaces`, then `list_board_processes` to see where each
process stands. Say back in one paragraph what the business of that
workspace is, in Muhammad's words. Get his yes before going on.

### 2. Read everything first
- `list_sources` with `workspace` = the key, then `get_source` for each interview, person, report and competitor
  (summary, transcript, files). A competitor shows what the market does, not what real offices do: use it to find
  questions, not as the source of a step.
- `get_board` for what is already drawn.
- Tell Muhammad what you read in a short table: source, kind, what it is mainly about, anything you could not open.
  List the reports written by Muhammad with Claude (rule 1) as "not used".
  Name the contradictions you found. If the sources are too thin to map from (for example no operator interviewed),
  say so and suggest step 1 (wassel-gather-sources) first.

### 3. The main processes
From the sources, propose the main processes (usually 5 to 12), each with one line on what starts it and what ends
it, and its sources. Order them as the work flows. Argue about the boundaries: where one ends and the next starts,
and what is missing (money in, money out, complaints, renewals, endings, reporting to the owner). When Muhammad
agrees, draw the frames (`add_board_process`; `after` draws the arrow from the process it follows). Use
`link_processes` only for an arrow `after` did not draw (a branch, a loop back) or to put a word on an existing one
when the hand-off has a condition, so no arrow is drawn twice. Link each process to its main sources.

### 4. One process at a time
For each process, with Muhammad:
- Walk it from the event that starts it (a `start` box) to every way it ends (`start` boxes too: «نهاية: …»).
- Each step: a short verb phrase in Arabic. Who does it in the note («من: مدير الأملاك»), with how often and any
  number the sources give.
- Each place the work splits is a `decide` box with a question, and one arrow per answer, each with its word.
- Conditions, limits and the real exceptions met in the field go in the step's rules. Exceptions matter most: step
  4 turns them into test cases.
- A hand-off to another process is an arrow to that process's step (`draw_arrow` across processes).
- Link each box to its sources as you draw it.

### 5. Check the process before leaving it
Read it back from `get_board` as a numbered walk-through, then list:
- boxes with no source (argue each, rule 3);
- decisions with only one answer;
- missing ends (what happens when it fails, is cancelled, or the person never answers);
- steps with no one doing them;
- rules or exceptions a source mentions that are on no box.
Fix each with Muhammad, or leave it as a note box «سؤال مفتوح: …».

### 6. Operator confirmation
A process is trusted only once a real operator confirmed that the map matches how their office works. When Muhammad
says an operator confirmed a process (he walked them through it, or they reviewed it):
- Ask who, when and how. The operator should be a `person` source (or the confirming conversation an `interview`
  source): find it with `list_sources` (`kind`, `search`). If it does not exist, this skill does not record it:
  ask Muhammad to record it first with wassel-gather-sources (which asks for the person's consent), then come back.
  Or, if he prefers, confirm with `confirmedNote` only (who, when, how).
- `save_process` with `id`, `confirmed: true`, `confirmedSource` (the person or interview source id) and/or
  `confirmedNote` (who, when, how, and any corrections they made), and the `version` from `get_board`. Do not pass
  `status`.
- Corrections the operator made are changes to the map: make them, with that source linked.
- Never mark a process confirmed because the sources agree, or because Muhammad thinks it is right. Only a real
  operator's confirmation counts. Muhammad himself is not the operator unless he runs that work in a real office.

### 7. Close the session
A short summary in chat: processes, steps, decisions, open questions, boxes without a source, processes confirmed
(by whom) and not yet confirmed. Say which unconfirmed processes most need an operator's eyes, as a suggestion.

## Tools used (exact names)

Read: `list_workspaces`, `list_board_processes` (`workspace`), `get_board` (`workspace`), `list_processes` (`workspace`), `get_process` (`id`),
`list_sources` (`kind`, `workspace`, `search`), `get_source` (`id`).
Draw: `add_board_process`, `add_board_box`, `draw_arrow`, `link_processes`, `unlink_processes`, `save_box_text`,
`move_on_board` (arguments in `reference/board.md`).
Stage: `set_process_stage` (`id`, `stage: "mapping"`, `version`), only to move a process back, on Muhammad's word.
Evidence: `link_source` (`sourceId`, `kind: process | step`, `id`, `note`), `unlink_source`.
Confirmation: `save_process` (`id`, `confirmed`, `confirmedSource`, `confirmedNote`, `version`).
Remove only what Muhammad asks to remove: `delete_step` (`id`), `delete_process` (`id`, which also deletes its steps
and their arrows: say so before calling it).

HQ refuses a confirmation with no one named (`confirmation_needs_who`) and a confirming source that is not a person
or interview (`invalid_confirmedSource`).
