---
name: wassel-design-flow
description: Step 4 of Wassel's product method — draft a flow («تدفق»): how one or more business processes of a Wassel workspace (Property Management / إدارة الأملاك first) should run inside Wassel, written as stations («محطات») with their fields, checks and screen ideas on HQ's Wassel map («خريطة وصل»), from the business map in Wassel HQ only, never from the app or its code. Use it whenever the product owner wants to design how a process should work in Wassel, start, continue or check a flow, decide which stations, fields or checks a flow needs, see whether a flow covers every step, decision answer and exception, bring an answer to one of a flow's open questions, or agree a flow so it can be compared with the app, in Arabic or English («لنصمم تدفق التحصيل», «وش الحقول اللي نحتاجها هنا؟»). Not for mapping the business (wassel-map-business), what the app runs (wassel-map-app), or comparing a flow with the app, tickets, test cases and status (wassel-improve-process).
---

# Step 4: draft a flow from the business map

The business map («خريطة الأعمال», step 2) says how real offices work. A **flow** («تدفق») says how one or more of
those processes should run inside Wassel. Wassel's product owner (Muhammad) and you draft it from the map alone,
before anyone looks at the app. Step 5 (wassel-improve-process) then compares it with the app, refines both, and
turns what is missing into tickets and test cases.

The words, in HQ and in chat:
- **Flow («تدفق»):** how one or more processes run in Wassel, from each start to each end. A flow can cover several
  processes (two processes that move one record, such as an owner's request that becomes a management agreement),
  and a process can be covered by several flows.
- **Station («محطة»):** one piece of work done in one place in Wassel. One station can cover several steps of the
  map, fully or in part. Its executor is one of three types:
  - «مستخدم النظام» (system user, `user`): someone in the office, with their own account in Wassel; the station names
    their role;
  - «النظام» (system, `system`): Wassel by itself, on an event or at a time;
  - «طرف خارجي» (external party, `external`): someone outside the office (an owner, a tenant, a supplier).
- **Field («حقل»):** one piece of information entered at a station.
- **Wassel map («خريطة وصل»):** the workspace's flows together, beside its business map. In HQ it is the dev space's
  «خريطة وصل» tab; one flow has its own page.

You work through the Wassel HQ connector Muhammad added in claude.ai (it calls itself `wassel-hq-dev`), with its
flow tools: the flow, its records and states, its stations and fields and its open questions are saved in HQ as you
draft. You do not open the app's code, its screens or its documents in this step.

Read `reference/flow-in-hq.md` before writing anything: which tool holds each part of a flow and a station, and the
values each takes.

## Rules

1. **Claude decides nothing.** You read, draft, argue and ask. Muhammad decides which processes a flow covers, its
   stations, their fields and checks, and when the draft is agreed. Save nothing Muhammad has not seen and agreed.
2. **The business map only, never the app.** Draft from the map (`get_board`, `get_process`) and the sources behind
   it. Do not read the app's code, screens or docs, and do not reason from what you know or assume Wassel does today:
   the comparison with the app is step 5, after the draft is agreed. If Muhammad describes the app, note it for step 5
   and go back to the map. If this chat has already read the app's code (step 3, or a comparison in step 5), say so
   and start the draft in a new chat, so the app does not shape it. Recording an answer to a flow's question does not
   need a new chat (the answer comes from Muhammad or an operator, not the app); drafting new stations does.
3. **What describes the app is not evidence.** Reports written by Muhammad with Claude (`details.author` «Muhammad
   with Claude»: the step-3 report «خريطة التطبيق …», the step-5 reports «تدفق: … — الخطوة ٥», proof reports
   «إثبات: …») describe Wassel's app or a design, not the business. Another flow of this workspace (`get_flow`) may be
   read for its starts, ends, hand-offs, records and stations, to see what it hands over or what a station can read
   from it; never for its comparison with the app (the app marks and notes on its stations, fields and checks, and its
   «ما في التطبيق وليس في التدفق»).
4. **Every field needs a reason:** a step, rule or exception in any process of the map (name the process number and
   the step: «العملية ١١: من استلم الإيراد؟»), or a report someone actually reads (name the report and who reads it).
   A reason may sit in a later process than the one the station covers; name it. A field with no reason is proposed
   as optional or removed; Muhammad decides which. HQ refuses a field with no reason and no «اقتراح بلا مصدر» mark
   (`reason_required`).
5. **Prefer values Wassel fills in, then values picked from a list, over typed ones.** For each field say where its
   value comes from: «يملؤه وصل» (from which record or earlier station), «يُختار» (from which list or calendar),
   «يُلتقط» (the camera) or «يُرفع» (a file: a signed agreement, a document), or «يُكتب» (typed). A typed field needs a
   reason why it cannot be filled or picked. Never ask for something an earlier station or flow already holds: read
   it from there.
6. **Unsourced items are labelled.** A field, check, notification or state with no source on the map is marked
   «اقتراح بلا مصدر» (in HQ: a field or check saved as a proposal). Muhammad keeps it, drops it, or makes it a question
   for an operator.
7. **Gaps become questions, never guesses.** Whatever the map does not answer (what happens when the owner never
   replies, which channel a reminder uses, who records a payment) is an open question for Muhammad or an operator,
   linked to the station it concerns (HQ numbers it). A question from outside the map (a regulation, a tax rule) is
   marked as such. Do not fill a gap with what offices "usually" do. The questions for an operator also go to the
   next conversation with one: wassel-gather-sources lists them in its gap report.
8. **Lists that differ per office are company settings, not fields.** Wassel has no company-specific code: a company
   differs only through its settings (product rule 2 of the app repository). A list of services, property types,
   payment methods, a reminder's number of days: the station picks from the company's setting, and the flow lists
   the settings it needs.
9. **What the company's customers see carries the company's identity** (product rule 4): a document, message or
   link sent to an owner, tenant or supplier is in the company's name, not Wassel's.
10. **The map is the reference.** Every step, decision answer and exception of the processes the flow covers gets a
    place (section 5): a station, or, for a start or end box of the map, the flow's own start, end or hand-off linked
    to it. If the map turns out wrong or incomplete, stop: that is a mapping correction
    (wassel-map-business, with a source), not something to design around. A map decision does not have to stay a
    yes/no in Wassel (an "is there enough information?" can become a list of open items on a record), but each of
    its answers still needs a place.
11. **Never claim the map or a source says something you did not read.** Cite the step, rule or source; read a
    source (`get_source`) before using it as a field's reason.
12. **Stop and ask when sources disagree**, or when Muhammad's idea contradicts the map. Present both sides;
    Muhammad decides.
13. **Arabic in HQ; talk in the user's language.** In Arabic a process is «عملية» (plural «عمليات»; feminine:
    «العملية مؤكَّدة»), as in HQ, never «إجراء»; a step is «خطوة»; a flow «تدفق»; a station «محطة»; a field «حقل».

## Where things stand

- **A process's stage** is its map's: `mapping` (still being mapped) or `mapped` (its map is enough to draft a flow
  from; it may still wait for an operator's confirmation). `list_board_processes` (`workspace`) gives each process's
  stage, status, confirmation and the flows that cover it (`flows`: id, title, stage).
- **A flow's stage** is where the work on it stands: `drafting` (this step) → `comparing` → `refining` → `building` →
  `testing` → `ready` (step 5, wassel-improve-process). There is no separate "agreed" stage: moving a flow out of
  `drafting` (to `comparing`, with `set_flow_stage`) is Muhammad's agreement to the draft, and HQ records when. A
  process is ready in Wassel when every flow covering it is.
- `list_flows` (`workspace`) gives the workspace's flows (stage, processes covered, stations as a strip, counts of
  fields, open questions and covered steps, hand-offs, tickets) and `uncovered`: the processes no flow covers yet.
  `get_flow` (`id`) gives one flow in full.
- **Flows from before HQ had flow tools** are `report` sources titled «تدفق: <title>» (without «— الخطوة ٥») whose
  summary does not start with «نُقل إلى خريطة وصل». If one exists and HQ has no flow for it, move its draft into HQ
  with Muhammad: the head, records and stations (sections 3 and 4, from the report's text) and every open question,
  with its answer and source where it has one. If the report records the draft as agreed (its «الاتفاق» line, or a
  stage of «جاهز» or later), check the coverage again (section 5) and, on Muhammad's yes, move the flow to `comparing`,
  writing «اتُّفق عليه — <the original date>» in its summary. Then put «نُقل إلى خريطة وصل — YYYY-MM-DD» at the top of
  the report's summary (`save_source` with `id`, `version`) so nobody continues it there. If the report also has
  step-5 sections (a comparison, a refinement, tickets or test cases, or a second report «… — الخطوة ٥»), do not read
  them here (rules 2 and 3): add the line «أقسام الخطوة ٥ لم تُنقل بعد» under that mark, and tell Muhammad that
  wassel-improve-process moves them, in a new chat.

## The conversation, in order

### 1. Which processes the flow covers
1. Ask which workspace and confirm its key with `list_workspaces`. `list_board_processes` (`workspace`) for its
   processes: their stage, status, confirmation and flows. `list_flows` (`workspace`) for the flows already there and
   the processes no flow covers.
2. If a flow already covers the processes Muhammad names, continue it (`get_flow`) rather than starting a second.
3. Agree what the flow covers. Propose one flow for processes that move the same record from start to end (an
   owner's request that becomes a management agreement: processes 1 and 2), or that happen in one sitting. Say where
   the flow stops: what it hands to another flow, and the steps it shares with another flow (covered here only in
   part). Muhammad decides.
4. A process still at `mapping`: ask Muhammad whether its map is enough to draft from. If yes, move it to `mapped`
   (`set_process_stage`, `id`, `stage: "mapped"`, `version`) on Muhammad's yes; if not, its map comes first
   (wassel-map-business). A move changes the process's `version`: read it again before the next save on it.
5. Show whether a real operator has confirmed each process it covers. A flow can be drafted, compared and built on a
   process no operator has confirmed; its open questions then go to the operator who confirms it.
6. Agree a short title in office words: «تحصيل الإيجار: من العقد إلى إقفال الدفعة». Create the flow:
   `save_flow` (`workspace`, `title`, `summary`, `processIds`). It starts at `drafting`. Two flows of one workspace
   cannot share a name (`flow_exists`, ignoring case, outer spaces and repeated inner spaces): if HQ refuses it, a flow of that name already
   exists; continue it, or agree another title with Muhammad.

### 2. Read the map first
- `get_board` (`workspace`): the frames, boxes, arrows, rules and notes of the processes the flow covers, and the
  arrows into and out of them.
- `get_process` (`id`) for each covered process: its steps with their roles, rules and exceptions, and its sources.
  Also for the processes it hands to or receives from, because a field's reason often sits there. Roles and rules
  may be written in a step's note rather than its own fields: read both.
- `get_source` for a source when a rule or exception depends on its wording.
- Make the coverage list before drafting: every start, step, decision with each of its answers, rule, exception and
  end of each covered process, and every open-question note («سؤال مفتوح: …») on them. Show it to Muhammad in a short
  table so you both see what the flow must give a place to. A decision the map's notes or sources describe but the
  board has no `decide` box for: put it on the list and tell Muhammad, so the map is corrected with
  wassel-map-business.

### 3. The flow's head
Draft, agree with Muhammad, and save (`save_flow` with `id`, `version`; `save_flow_record`):
- **Starts:** each way in (a new contract, or an existing contract when a property is taken over), and what each
  brings; linked to the map's start box (`stepId`) and the flow it comes from where there is one.
- **Ends:** each way out, including failure, cancellation and "the other side never answered", each linked to the
  map's end box where there is one.
- **Hand-offs:** what the flow gives to which other flow or process, and when, linked to the step there. A hand-off
  to a process this flow does not cover is not coverage: that process's step stays with its own flow.
- A start or end box of the map (a `start` box) that the flow's own starts, ends or hand-offs link to is placed by
  the flow: HQ counts it as covered in full. Do not make a station only to cover a start or end box; a station
  covers one only when it does real work there.
- **Records and states:** the record(s) the flow creates or changes, and their states in order. If a record holds
  items (a payment schedule holding payments), the states of each item. Mark the states that time changes, with the
  rule («متأخرة: يوم الاستحقاق دون سداد»), and the state for a record that is never completed, so nothing stays open
  with no way to close it (if the map does not say, it is a state left open and a question).
- **Roles:** collected by HQ from the stations (section 4).
- **Settings needed from the company:** each list or number that differs per office (rule 8), and which station uses
  it.

### 4. The stations, a few at a time
Walk the work in order and draft two or three stations, then show Muhammad and save each agreed one with
`save_station` before the next ones (what goes where: `reference/flow-in-hq.md`). For each station:
- **Executor and role:** «مستخدم النظام» with the role and where the work happens (on the phone at the property, at
  the office desk, or both); «النظام» with when it runs (an event, or a time rule); «طرف خارجي» with who, how the
  station reaches them, and what comes back. A role the map does not name is a question, not a guess.
- **What happens** («ماذا يحدث»), plainly: for a system or external-party station, what Wassel does by itself (sends a
  reminder in the company's name, opens a late-payment period) or what the other party does with what they receive.
- **Covers:** the steps, full or partial, and for a partial one which part.
- **Reads from:** the records of this flow or another flow whose values it uses (`list_flows` lists each flow's
  records), or the record's name if its flow is not drafted yet, so nothing is typed twice.
- **Fields:** each required («مطلوب»), conditional («بشرط: …», saying the condition) or optional («اختياري»), where
  its value comes from (rule 5), and why (rule 4). A system station usually has none, and a station with no fields is
  normal (a negotiation, a hand-off).
- **Screen idea:** one or two lines of what the person sees; names and amounts in it are marked as examples. Not a
  design: a shape for step 5 to compare. If Muhammad wants a drawing, make a standalone HTML page and attach it to the
  station (`upload_file`, `ownerKind: "station"`, role `mockup`).
- **Checks:** what Wassel refuses or warns about, each from the map (with its step) or «اقتراح بلا مصدر».
- **Then:** the state the record moves to, what else changes, and who is told.
- **Open questions:** `save_flow_question` (`flowId`, `text`, `stationIds`, `stepIds` (the map's steps it concerns;
  see section 5 before citing a step no station covers), `outsideMap`, `askOf`: `product` for Muhammad, `operator` for
  someone running the work in an office).

### 5. Check the draft
Read the flow back (`get_flow`) and go through these with Muhammad, one at a time (group small ones). Fix each, or
leave it as an open question:
1. **Coverage:** `get_flow` lists, for each process the flow covers, its steps (its steps, decision boxes, starts
   and ends; notes left out), the stations covering each (full or partial), the flow's own starts, ends or hand-offs
   that place a start or end box (`points`), and the questions citing it, with counts: `total`, `covered` (by a
   station, or a start or end box the flow places), `full` (in full) and `leftOut` (none of those, but a question
   cites it, so HQ treats it as left out on purpose). A start or end box still uncovered needs a link from the
   flow's starts, ends or hand-offs (section 3), not a station, when the flow really starts, ends or hands off
   there; otherwise that box is a gap like any other step. HQ counts steps only: the answers of each decision and
   the exceptions in each step's rules are yours to check against the coverage list (section 2). A step, decision
   answer or exception with no station is a gap: give it a station, or, if the map is wrong or incomplete there,
   correct the map first (wassel-map-business). A question can stand in place of a station only for an open-question
   note of the map («سؤال مفتوح: …», which goes to the flow's questions; notes are not counted) and for an end the
   map itself defers (an end of the flow in the map's words, «مؤجلة في الخريطة», linked to its box, with any
   question about it kept open). Cite no other uncovered step in a question's `stepIds`: HQ would count it as left
   out, but it is still a gap. A step covered only in part says where the rest is (another station, or another
   flow).
2. **Each decision:** which station takes each answer?
3. **Each rule and exception:** where is it handled, who sees it, and what happens if it happens twice?
4. **Each hand-off arrow** to another process: what does the other side receive?
5. **Who does each station:** does the flow ask someone to do work they do not do today? Prefer the simplest flow that
   covers the map, and say so when a station adds work for the office without a reason from the map.
6. **Every field has a reason** (rule 4); each without one is made optional or removed by Muhammad's decision.
7. **Typed fields:** could each be filled by Wassel or picked instead (rule 5)?
8. **Settings, not fields:** no field is a list that differs per office (rule 8).
9. **Unsourced items** are all marked «اقتراح بلا مصدر» (rule 6), and Muhammad has kept or dropped each.
10. **States:** each state is set by a station or by time; each station leaves the record in a state; every record
    can reach an end.
11. **Identity:** everything sent to a customer is in the company's name (rule 9).

The draft is **agreed** when every step, decision answer and exception of the processes it covers has a place (rule
10), and Muhammad agrees it. A step, decision answer or exception covered only by a question is not agreed. Other open
questions may remain (a station's detail, a map open-question note, a deferred end); list them, with who should
answer each. On Muhammad's yes, move the flow to `comparing` (`set_flow_stage`, `id`, `stage: "comparing"`,
`version`): that move is the agreement, and the flow now waits for step 5. Add «اتُّفق عليه — YYYY-MM-DD» to the
flow's summary (`save_flow`), because HQ keeps only the date of the flow's latest stage move.

### 6. Saving in HQ
Save as you go (the flow and its head, each record, each agreed station), so a later chat can continue it from
`get_flow`. Every save takes the `version` you read; HQ refuses a save over someone else's change
(`version_conflict`): read the flow again, tell Muhammad in one line, and retry once. Lists replace what is stored
when you send them: send the whole list, and keep each item you mean to keep (a state by its id; a field by its id,
or by its name). On a station that step 5 has already compared, a check resent with the same words and source keeps
its comparison by itself, and a field kept by its id or name keeps its own; send no `appMark` while drafting (it is
not read here), so nothing is cleared. A check you reword loses its comparison: tell Muhammad that check goes back to
step 5 to be marked again. Give each field of a station its own name: a field sent without its id but with the name
of an existing field is that field. A line whose map step was deleted shows `removedStep` instead of its step:
send `removedStep` back to keep it (see "When a question is answered or the map changes"). Other refusals name what
is wrong (`reason_required`, `condition_required`, `part_required`, `flow_exists`): fix that and save again.

### 7. Close
Tell Muhammad in a few lines: the stations by executor type, the coverage («١٥ / ١٥ خطوة»), with the ends deferred in
the map («مؤجلة في الخريطة») named apart (HQ counts them as covered), the fields (required,
conditional, optional), the items marked «اقتراح بلا مصدر», the settings needed, and the open questions by who can
answer them. The flow is in HQ's «خريطة وصل» tab. Then the next move:
- questions for an operator go to the next conversation with one (wassel-gather-sources records it; a change to the
  map is made with wassel-map-business first, then the flow is updated here);
- once agreed (`comparing`), compare it with the app: step 5 (wassel-improve-process), in a new chat, once step 3 is
  marked «اكتمل» for the workspace (wassel-map-app).

## When a question is answered or the map changes

- **An answer arrives** (Muhammad's decision, or an operator recorded as a source with wassel-gather-sources) to a
  question raised while drafting (its `raisedStage` is `drafting`): if it changes the map, the map is changed first
  (wassel-map-business). Then update the station, field or check it concerns, and record the answer on the question
  (`save_flow_question` with `id`, `answer` naming its source, or «قرار محمد — YYYY-MM-DD», and `version`). A question
  raised at any later stage settles a step-5 decision: its answer is recorded with wassel-improve-process.
- **The map of a covered process changes** after the flow was agreed: check the coverage again (`get_flow`), say what
  moved, and ask Muhammad whether the flow needs another agreement. If it does, move it back to `drafting` on
  Muhammad's yes and agree it again. If the flow is already in step 5, its comparison and test cases may need another
  look there (wassel-improve-process).
- **A step deleted from the map** stays visible on the flows that used it: a station's cover shows it as removed
  (`removed: true`, with its title), a start, end, hand-off or check carries it as `removedStep`, and a field keeps it
  as its reason (`reasonStepRemoved`) until another is given. Go through each with Muhammad. A start, end, hand-off or
  check: give it the step that replaced it, keep the line as it is (send `removedStep` back), or drop it. A removed
  cover can only be given the replacing step or dropped: leave the `removed: true` entries out when you send `covers`
  (sending one back is refused, `invalid_covers`), so decide them before the station's next save that sends
  `covers`.

## Tools used (exact names)

HQ, read: `list_workspaces`, `list_board_processes` (`workspace`), `get_board` (`workspace`), `get_process` (`id`), `list_sources` (`kind`, `workspace`, `search`), `get_source` (`id`),
`list_flows` (`workspace`), `get_flow` (`id`).
HQ, write: `save_flow`, `save_flow_record`, `delete_flow_record`, `save_station`, `delete_station`,
`order_stations`, `save_field`, `delete_field`, `save_flow_question`, `delete_flow_question`, `set_flow_stage` (`id`,
`stage: "comparing"` or back to `"drafting"`, `version`), `upload_file` (`ownerKind: "station"`, role `mockup` or
`picture`), `set_process_stage` (`id`, `stage: "mapped"`, `version`), `save_source` (only to mark an old report
flow as moved). Inputs and values: `reference/flow-in-hq.md`. `delete_flow` only when Muhammad asks for that exact
flow.
Not used here: the app's code, every screen tool (`list_screens`, `link_step_screens`, `decide_screen`, screen
pictures), `mark_in_app`, `open_station_ticket` and `link_station_ticket` (step 5), the drawing tools (the map is
changed with wassel-map-business), `save_process` (status and confirmation are not set in this step), `save_ticket`.
