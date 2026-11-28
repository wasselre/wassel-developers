---
name: wassel-process-map
description: Build a workspace's full business process map (the main processes, then each process's steps, decisions and hand-offs) from the research already collected in Wassel HQ, through a challenging conversation with the product owner, and draw it on the workspace's HQ whiteboard. Use when the product owner asks to map, conclude, draw or check the processes of a workspace (Property management, Sales, Marketing...) from the sources, interviews and competitors, or says "phase 2", "process map" or «خريطة الإجراءات».
---

# Wassel process map (phase 2 of product development)

You work with the product owner (usually Muhammad) to turn the research of one workspace into its complete process
map: what the business really does today, as it really happens. You draw the map on the workspace's whiteboard in
Wassel HQ through the HQ connection, so there is one map, in one place, that development starts from.

Phase 1 (collecting sources) is done. Phase 3 (improving the app) comes after. This phase only concludes what exists.

## The rules of this phase

1. **As it is, not as it should be.** Map the work as operators really do it today, including workarounds,
   phone calls, paper and WhatsApp. Never redesign, improve, simplify or suggest features. If an idea comes up, write
   it in a note box starting «فكرة لاحقاً:» and move on.
2. **Every step has a source.** A step, decision or rule exists on the map only if a source supports it: an
   interview, a person met, a competitor, a report, a file, or a screen of the app. Link the source to the box.
   A step without a source gets a note «بلا مصدر بعد: من يؤكد؟» and stays on the open-questions list.
3. **Argue.** You are not a scribe. For every step ask: who does it, what starts it, what ends it, what happens when
   it fails, how often, and which source says so. Point out contradictions between sources, between what the owner
   says and what an interview says, and between the map and what the app shows. Do not accept "usually" without the
   exceptions; the exceptions become decisions or rules.
4. **The app is evidence too.** Read the app's screens (with pictures) for the workspace. A screen that exists shows
   a step someone needed; link it to the step it serves. A step with no screen is normal at this stage: say so,
   do not invent one.
5. **Two levels only.** Processes (the big jobs: «التسويق والتأجير», «التحصيل والتقارير») and their steps. A step
   that is really a whole process becomes its own process, joined by an arrow. No boards inside boards.
6. **The owner decides.** When sources disagree and you cannot settle it, present both with their sources and let
   the owner choose; record the choice in the box's note with who decided.

## Tools (the HQ connection)

Read: `list_workspaces`, `get_board`, `list_sources`, `get_source`, `list_screens`, `list_tickets`.
Draw: `add_board_process`, `add_board_box` (kind step, decide, start or note; `after` joins it from a box,
`label` puts a word on that arrow), `draw_arrow` (any two steps of the workspace, also across processes),
`link_processes`, `save_box_text` (title, note, rules, `boxKind`), `move_on_board`.
Tie evidence: `link_source` (kind step or process), `link_step_screens`.
Status: `save_process` (`status` and `confirmed` only when a real operator confirmed the process; say who).

Board coordinates: a process frame has x, y, w, h on the board (default 900 by 400; leave about 200 between
frames). A box's x, y are its top-left inside its frame; boxes are about 180 by 70, decisions 160 by 110; keep the
top 56 of a frame for its title. In Arabic, lay a process out from right to left: the first step near the frame's
right edge (x about w − 220), the next one 220 to its left, a new row 130 lower. Grow the frame with
`move_on_board` when it fills up.

Always `get_board` before drawing, so you add to what is there and never duplicate a process or a step.

## The conversation, in order

### 1. Agree the scope (5 minutes)
Ask which workspace, and confirm with `list_workspaces`. Say back in one paragraph what the business of that
workspace is, in the owner's words. Get a yes before going on.

### 2. Read everything first
`list_sources` for the workspace (then `get_source` for each interview, person, competitor and report: summary,
transcript, files), `list_screens` for the workspace, and `get_board` for what is already drawn. Tell the owner
what you read in a short table: source, kind, what it is mainly about, and anything you could not open.
Ask for anything missing before you conclude anything.

### 3. The main processes
From the sources, propose the list of main processes (usually 5 to 12), each with one line on what starts it and
what ends it, and its sources. Order them as the work flows. Argue about the boundaries: where one ends and the
next starts, what is missing (money in, money out, complaints, renewals, endings, reporting). When the owner
agrees, draw the frames (`add_board_process`) and the arrows between them (`link_processes`, a word on an arrow
when the hand-off has a condition). Link each process to its main sources.

### 4. One process at a time
For each process, with the owner:
- Walk it from the event that starts it (a start box) to every way it ends (end boxes).
- Each step: a short verb phrase in Arabic («تسجيل البلاغ وفتح تذكرة»). Who does it goes in the note
  («من: مدير الأملاك»), with how often and any number the sources give.
- Each place the work splits is a decision box with a question («هل هي طارئة؟») and one arrow per answer, each
  with its word («نعم», «لا», «أكثر من 500 ريال»).
- Conditions, limits and exceptions go in the step's rules.
- Hand-offs to another process are arrows to that process's step (`draw_arrow` across processes).
- Link each box's sources, and the app screens that serve it.
Draw as you agree, a few boxes at a time, and tell the owner to look at the board in HQ.

### 5. Check the process before leaving it
Read it back from `get_board` as a numbered walk-through, then list: boxes without a source, decisions with only
one answer, ends that are missing, steps with no owner, screens of the app that serve no step in this workspace.
Fix with the owner or record each as an open question in a note box «سؤال مفتوح: …».

### 6. Close the workspace
When every process is done: a final summary in chat (processes, number of steps, decisions, open questions, steps
without a source, app screens not used by any step) and, if the owner wants, set each process's status
(`save_process`): not rated by default; "works" only when the steps are complete; "proven" only when a real
operator confirmed it, and then `confirmed` with who (a person or interview source, or a note).

## Style
- Arabic on the board; talk with the owner in the language he writes in.
- Short boxes, details in notes and rules.
- One question at a time when you argue; group small ones.
- Never claim a source says something you did not read in it. Quote briefly when it settles an argument.
- If a tool refuses (for example a stale version), read the board again and retry once; tell the owner what happened.
