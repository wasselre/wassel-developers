---
name: wassel-design-flow
description: Step 4 of Wassel's product method — draft a flow («تدفق»): how one or more business processes of a Wassel workspace (Property Management / إدارة الأملاك first) should run inside Wassel, written as stations («محطات») with their fields, checks and screen ideas, from the business map in Wassel HQ only, never from the app or its code. Use it whenever the product owner wants to design how a process should work in Wassel, start, continue or check a flow, decide which stations, fields or checks a flow needs, see whether a flow covers every step, decision answer and exception, bring an answer to one of a flow's open questions, or agree a flow as ready, in Arabic or English («لنصمم تدفق التحصيل», «وش الحقول اللي نحتاجها هنا؟»). Not for mapping the business (wassel-map-business), what the app runs (wassel-map-app), or comparing a flow with the app, tickets, test cases and status (wassel-improve-process).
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
  - «مستخدم النظام» (system user): someone in the office, with their own account in Wassel; the station names their
    role;
  - «النظام» (system): Wassel by itself, on an event or at a time;
  - «طرف خارجي» (external party): someone outside the office (an owner, a tenant, a supplier).
- **Field («حقل»):** one piece of information entered at a station.
- **Wassel map («خريطة وصل»):** the workspace's flows together, beside its business map.

You work through the Wassel HQ connector Muhammad added in claude.ai (it calls itself `wassel-hq-dev`). You do not
open the app's code, its screens or its documents in this step.

Read `reference/flow-report.md` before writing anything: what a flow and a station hold, and how a flow is kept in
HQ.

## Rules

1. **Claude decides nothing.** You read, draft, argue and ask. Muhammad decides which processes a flow covers, its
   stations, their fields and checks, and when the draft is ready. Save nothing Muhammad has not seen and agreed.
2. **The business map only, never the app.** Draft from the map (`get_board`, `get_process`) and the sources behind
   it. Do not read the app's code, screens or docs, and do not reason from what you know or assume Wassel does today:
   the comparison with the app is step 5, after the draft is ready. If Muhammad describes the app, note it for step 5
   and go back to the map. If this chat has already read the app's code (step 3, or a comparison in step 5), say so
   and start the draft in a new chat, so the app does not shape it. Recording an answer to a flow's question does not
   need a new chat (the answer comes from Muhammad or an operator, not the app); drafting new stations does.
3. **Reports written by Muhammad with Claude are not evidence** (`details.author` «Muhammad with Claude»: the step-3
   report «خريطة التطبيق …», flows «تدفق: …», proof reports «إثبات: …»). They describe Wassel's app or a design, not
   the business. One exception: the draft part of another flow of this workspace (its head, stations and coverage),
   read to see what that flow hands over or what a station can read from it; never its step-5 sections, which
   describe the app.
4. **Every field needs a reason:** a step, rule or exception in any process of the map (name the process number and
   the step: «العملية ١١: من استلم الإيراد؟»), or a report someone actually reads (name the report and who reads it).
   A reason may sit in a later process than the one the station covers; name it. A field with no reason is proposed
   as optional or removed; Muhammad decides which.
5. **Prefer values Wassel fills in, then values picked from a list, over typed ones.** For each field say where its
   value comes from: «يملؤه وصل» (from which record or earlier station), «يُختار» (from which list or calendar),
   «يُرفع / يُلتقط» (a photo, a signed file, a point on the map), or «يُكتب» (typed). A typed field needs a reason
   why it cannot be filled or picked. Never ask for something an earlier station or flow already holds: read it from
   there.
6. **Unsourced items are labelled.** A field, check, notification or state with no source on the map is marked
   «اقتراح بلا مصدر» where it appears. Muhammad keeps it, drops it, or makes it a question for an operator.
7. **Gaps become questions, never guesses.** Whatever the map does not answer (what happens when the owner never
   replies, which channel a reminder uses, who records a payment) is a numbered open question for Muhammad or an
   operator, attached to the station it concerns. A question from outside the map (a regulation, a tax rule) is
   marked «من خارج الخريطة». Do not fill a gap with what offices "usually" do. The questions for an operator also go
   to the next conversation with one: wassel-gather-sources lists them in its gap report.
8. **Lists that differ per office are company settings, not fields.** Wassel has no company-specific code: a company
   differs only through its settings (product rule 2 of the app repository). A list of services, property types,
   payment methods, a reminder's number of days: the station picks from the company's setting, and the flow lists
   the settings it needs.
9. **What the company's customers see carries the company's identity** (product rule 4): a document, message or
   link sent to an owner, tenant or supplier is in the company's name, not Wassel's.
10. **The map is the reference.** Every step, decision answer and exception of the processes the flow covers gets a
    station (section 5). If the map turns out wrong or incomplete, stop: that is a mapping correction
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

HQ has no flow tools yet. Each flow is kept as one report, «تدفق: <title>», linked to every process it covers
(`reference/flow-report.md`); tell Muhammad once that this is where the flow is kept. If the connector does list
tools for flows, say so: this skill was written before them, so keep the flow in its report until the skill is
updated. The report's header line «المرحلة» says where the flow stands:
- «مسودة»: being drafted here (step 4);
- «جاهز»: agreed ready, waiting for step 5;
- «مقارنة», «تنقيح», «بناء واختبار», «مكتمل»: step 5 (wassel-improve-process).
`list_sources` matches words anywhere in a source, so a search for «تدفق:» also finds reports that only mention a
flow: a flow is a report whose title starts with «تدفق:» (a title ending «— الخطوة ٥» is the same flow's step-5
part, see `reference/flow-report.md`).

Each process also keeps its own **stage** in HQ: `mapping` (steps 2 and 3), `designing` (a flow covering it is in
step 4, or being compared and refined in step 5), `building`, `testing`, `ready` (step 5). Read it with
`list_board_processes` (`workspace`). When a draft starts, propose moving each process it covers that is still at
`mapping` to `designing` («تصميم المطلوب») with `set_process_stage` (`id`, `stage: "designing"`, `version`), and save
on Muhammad's yes. A draft never moves a process back. When a flow is agreed ready, a process it covers that another
flow has already taken further (`building`, `testing`, `ready`) moves back to `designing`, on Muhammad's yes: a
process's stage follows the least advanced of the agreed flows that cover it. Its status does not change: a process
that is Works stays Works unless a test case fails (step 5). A move changes the process's `version`: read it again
before the next save on that process. (`understanding` and
`app_mapping` are no longer used: a process left at either from before counts as `designing` and `mapping`.) If the
connector has no `list_board_processes` or `set_process_stage` (an HQ released before stages), use `list_processes`
instead, skip the moves, and tell Muhammad once.

## The conversation, in order

### 1. Which processes the flow covers
1. Ask which workspace and confirm its key with `list_workspaces`. `list_board_processes` (`workspace`) for its
   processes, their stage, status and confirmation.
2. Find the flows that already exist: `list_sources` (`kind: "report"`, `workspace`, `search` «تدفق:»), keeping only
   the reports whose title starts with «تدفق:», and `get_source` for their head and coverage. If one already covers the processes Muhammad names, continue it rather
   than starting a second.
3. Agree what the flow covers. Propose one flow for processes that move the same record from start to end (an
   owner's request that becomes a management agreement: processes 1 and 2), or that happen in one sitting. Say where
   the flow stops: what it hands to another flow, and the steps it shares with another flow (covered here only in
   part). Muhammad decides.
4. Show whether a real operator has confirmed each process it covers, and write it at the top of the flow. A flow can
   be drafted, compared and built on a process no operator has confirmed; its open questions then go to the operator
   who confirms it.
5. Agree a short title in office words: «تحصيل الإيجار: من العقد إلى إقفال الدفعة».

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
Draft, and agree with Muhammad:
- **Starts:** each way in (a new contract, or an existing contract when a property is taken over), and what each
  brings.
- **Ends:** each way out, including failure, cancellation and "the other side never answered".
- **Hand-offs:** what the flow gives to which other flow or process, and when. A hand-off is not coverage: the other
  process's step stays with its own flow.
- **Records and states:** the record(s) the flow creates or changes, and their states in order. If a record holds
  items (a payment schedule holding payments), the states of each item. Mark the states that time changes, with the
  rule («متأخرة: يوم الاستحقاق دون سداد»), and the state for a record that is never completed, so nothing stays open
  with no way to close it (if the map does not say, that is a question).
- **Roles:** collected from the stations (section 4).
- **Settings needed from the company:** each list or number that differs per office (rule 8), and which station uses
  it.

### 4. The stations, a few at a time
Walk the work in order and draft two or three stations, then show Muhammad and agree them before the next ones. For
each station (the format is in `reference/flow-report.md`):
- **Executor and role:** «مستخدم النظام» with the role and where the work happens (on the phone at the property, at
  the office desk); «النظام» with when it runs (an event, or a time rule); «طرف خارجي» with who, how the station
  reaches them, and what comes back. A role the map does not name is a question, not a guess.
- **What happens** («ماذا يحدث»), for a system or external-party station: what Wassel does by itself (sends a reminder
  in the company's name, opens a late-payment period) or what the other party does with what they receive.
- **Covers:** the steps, each with its process number, full or partial, and for a partial one which part.
- **Reads from:** the records, earlier stations and other flows whose values it uses, so nothing is typed twice.
- **Fields:** each required («مطلوب»), conditional («بشرط: …», saying the condition) or optional («اختياري»), where
  its value comes from (rule 5), and why (rule 4). A system station usually has none, and a station with no fields is
  normal (a negotiation, a hand-off).
- **Screen idea:** one or two lines, or a small sketch, of what the person sees; names and amounts in it are marked as
  examples. Not a design: a shape for step 5 to compare.
- **Checks:** what Wassel refuses or warns about, each with its source (a rule on the map) or «اقتراح بلا مصدر».
- **Then:** the state the record moves to, who is told, and the next station.
- **Open questions:** numbered in the flow's list, each saying who can answer (Muhammad or an operator).

### 5. Check the draft
Go through these with Muhammad, one at a time (group small ones), and fix each, or leave it as an open question:
1. **Coverage:** the coverage list (section 2) as a table, with the station that covers each line, full or partial. A
   step, decision answer or exception with no station is a gap: give it a station, or, if the map is wrong or
   incomplete there, correct the map first (wassel-map-business). A question can stand in place of a station only for
   an open-question note of the map («سؤال مفتوح: …», which goes to the flow's questions) and for an end the map
   itself defers (listed as deferred, with the map's words).
2. **Each decision:** which station takes each answer?
3. **Each rule and exception:** where is it handled, who sees it, and what happens if it happens twice?
4. **Each hand-off arrow** to another process: what does the other side receive?
5. **Who does each station:** does the flow ask someone to do work they do not do today? Prefer the simplest flow that
   covers the map, and say so when a station adds work for the office without a reason from the map.
6. **Every field has a reason** (rule 4); each without one is marked optional or removed by Muhammad's decision.
7. **Typed fields:** could each be filled by Wassel or picked instead (rule 5)?
8. **Settings, not fields:** no field is a list that differs per office (rule 8).
9. **Unsourced items** are all marked «اقتراح بلا مصدر» (rule 6), and Muhammad has kept or dropped each.
10. **States:** each state is set by a station or by time; each station leaves the record in a state; every record
    can reach an end.
11. **Identity:** everything sent to a customer is in the company's name (rule 9).

The flow is **ready** when every step, decision answer and exception of the processes it covers has a station, and
Muhammad agrees the draft. A step, decision answer or exception covered only by a question is not ready. Other open
questions may remain (a station's detail, a map open-question note, a deferred end); list them, with who should
answer each. Record the date and «وافق: محمد», and set «المرحلة: جاهز».

### 6. Keep it in HQ
Show Muhammad the whole draft before saving, then save it as `reference/flow-report.md` says. Save the draft as it
grows (after the head, after each agreed batch of stations), with «المرحلة: مسودة», so a later chat can continue it.
Update the flow already saved rather than making a second one.

### 7. Close
Tell Muhammad in a few lines: the stations by executor type, the coverage («١٥ / ١٥ خطوة»), the fields (required,
conditional, optional), the items marked «اقتراح بلا مصدر», the settings needed, and the open questions by who can
answer them. Then the next move:
- questions for an operator go to the next conversation with one (wassel-gather-sources records it; a change to the
  map is made with wassel-map-business first, then the flow is updated here);
- once ready, compare it with the app: step 5 (wassel-improve-process), in a new chat, once step 3 is marked
  «اكتمل» for the workspace (wassel-map-app).

## When a question is answered or the map changes

- **An answer arrives** (Muhammad's decision, or an operator recorded as a source with wassel-gather-sources): if it
  changes the map, the map is changed first (wassel-map-business). Then update the station, field or check it
  concerns, and mark the question answered with its source, or «قرار محمد — YYYY-MM-DD».
- **The map of a covered process changes** after the flow was agreed: check the coverage again, say what moved, and
  ask Muhammad whether the flow needs another agreement. If the flow is already in step 5, its comparison and test
  cases may need another look there (wassel-improve-process).

## Tools used (exact names)

HQ, read: `list_workspaces`, `list_board_processes` (`workspace`), `list_processes` (`workspace`), `get_board`
(`workspace`), `get_process` (`id`), `list_sources` (`kind`, `workspace`, `search`), `get_source` (`id`).
HQ, write: `save_source` (the flow report: `kind`, `title`, `summary`, `details`, `links`, `id`, `version`),
`link_source` (`sourceId`, `kind: "process"`, `id`, `note`: a process added to the flow later), `set_process_stage`
(`id`, `stage: "designing"`, `version`).
Not used here: the app's code, every screen tool (`list_screens`, `link_step_screens`, `decide_screen`, screen
pictures), the drawing tools (the map is changed with wassel-map-business), `save_process` (status and confirmation
are not set in this step), `save_ticket` (tickets come in step 5).
