---
name: wassel-improve-process
description: Step 4 of Wassel's product method (skill C), and the record of step 5 — improve one business process of a Wassel workspace in the app, through Wassel HQ. Use it whenever the product owner asks which process to improve next, how a process runs in the app today, wants his idea of how it should work challenged against the map, wants tickets for the gap (save_ticket) or tickets to remove screens decided in step 3, wants test cases from real exceptions or to record their results on TEST, or wants to set a process to Not usable, Works or Proven. Not for mapping the business (wassel-map-business), linking screens (wassel-map-app) or recording research (wassel-gather-sources).
---

# Step 4: improve one process

The map (step 2) says how the business works; step 3 recorded which screens serve which steps. Now Wassel's product
owner (Muhammad) and you improve **one process** until it Works: he can do the whole job on the TEST company, every
real exception included, with no workarounds. Saad (developer) builds. You work only through the HQ connection (the Wassel HQ connector Muhammad
added in claude.ai; it calls itself `wassel-hq-dev`).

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
3. **Never claim a source or a screen says something you did not read or see.** Say what you read in `get_source` and
   what you saw in a screen's picture; mark assumptions.
4. **Stop and ask when sources disagree**, or when the target contradicts a source. Present both sides; Muhammad
   decides.
5. **Status is honest.** Works only when every test case passed on TEST with no workaround. Proven is not set in
   step 4 (see "Step 5" below). Never raise a status to make progress look better; a lower status is useful news.
6. **Arabic on the board and in HQ; talk in the user's language.** In Arabic a process is «عملية» (plural «عمليات»; feminine: «العملية مؤكَّدة»), as in HQ, never «إجراء»; a step is «خطوة».
7. **`get_board` before drawing anything** (in step 4 you only add note boxes, if any), so nothing is duplicated.

## Where things stand: the stage of each process

Beside its status, HQ records for each process the step of the method its work has reached, its **stage**:
`mapping` (step 2), `app_mapping` (3), `understanding` (4a), `designing` (4b), `building` (4c), `testing` (4d),
`ready`. A new process starts at `mapping`. Start every session with `list_board_processes` (`workspace`): one row
per process with its stage, status, confirmation, steps, steps with screens, sources and open tickets.
`workspaces_overview` gives the same in numbers for every workspace.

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
- `list_board_processes` (`workspace`): each process's stage, status, confirmation, steps with screens and open
  tickets.
- **Mapped against the app.** Step 3 is done for it: the facts report («خريطة التطبيق …» in `list_sources`) marks
  the process «اكتمل», and its stage is `app_mapping` (or later, for a process already in step 4). Otherwise it goes
  through wassel-map-app first. Without stages, the facts report alone decides.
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
   their linked screens and pictures, sources and open tickets). Read the step-3 facts report («خريطة التطبيق» in
   `list_sources`) and the process's sources.
2. Explain to Muhammad, step by step in the map's order, how the app runs it today: which screen each step uses and
   what the person does there, as far as the screens and their pictures show. Where a step has no screen, say
   «لا شاشة لهذه الخطوة في التطبيق» plainly. Where you cannot tell what a screen does, say so.
3. Ask Muhammad to go through the process once himself on TEST, as a real job. Record what he found in the report
   (section 4a): where he stopped, where he had to leave Wassel.
4. Do not set a status after 4a. Rating is against the agreed flow, which does not exist yet; the 4a finding stays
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
   - `problem`: what is wrong today, against the agreed flow, with the step and screen;
   - `checkText`: how Muhammad checks it is fixed on TEST, concrete enough to say yes or no;
   - `targets`: the step(s) it concerns (`[{kind: "step", id}]`, or `process`, or `screen` with the screen key).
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

## Screens decided for removal

Step 3 records Muhammad's decision to remove a screen (`decide_screen`), but nobody removes it until there is a
ticket. When he asks: `list_screens` (`workspace`) for the screens decided `remove`, and `list_tickets`
(`workspace`, `status: "all"`) so you do not duplicate a ticket. Draft one per screen (or one for a group) and show
them; on his yes, `save_ticket` with `workspace`, `title`, `problem` («لا تخدم أي خطوة في الخريطة؛ قرار محمد
بالإزالة»), `checkText` (the screen is gone, and nothing that served a step broke) and `targets: [{kind: "screen",
id: "<screen key>"}]`. Put them in order with `reorder_tickets` only as Muhammad says.

For the Thursday demo, `workspace_week` (`workspace`) gives what moved in the last 7 days: tickets done and how each
was checked, processes whose status or confirmation changed, new sources.

## Tools used (exact names)

Read: `list_workspaces`, `list_board_processes` (`workspace`), `workspaces_overview`, `list_processes` (`workspace`), `get_board` (`workspace`), `get_process` (`id`),
`list_screens` (`workspace`), `get_file_url` (`id`), `list_sources` (`kind`, `workspace`, `search`), `get_source`
(`id`), `list_tickets` (`workspace`, `status`, `assignee`, `whose`), `get_ticket` (`id` or `number`),
`list_operators`, `workspace_week` (`workspace`).
Write: `save_source` (the improvement report; `kind`, `title`, `summary`, `details`, `links`, `id`, `version`),
`save_ticket` (`workspace`, `title`, `problem`, `checkText`, `targets`, `status`, `assignee`, `mockupFile`, `id`,
`version`), `comment_ticket` (`ticketId`, `body`), `reorder_tickets` (`workspace`, `ids`), `upload_file`,
`save_process` (`id`, `status`, `statusNote`, `version`), `set_process_stage` (`id`, `stage`, `version`), `add_board_box` (a `note` box only, for an open question
found while testing).
Not used here: changing the map's steps, arrows or rules (that is wassel-map-business), `delete_ticket` unless
Muhammad asks for that exact ticket.
