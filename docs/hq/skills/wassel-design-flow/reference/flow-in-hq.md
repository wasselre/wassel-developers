# The flow in HQ: which tool holds what

A flow lives on HQ's Wassel map («خريطة وصل»), saved through the `wassel-hq-dev` connector's flow tools. Ids are
UUIDs. Every save takes the `version` you last read and is refused over someone else's change (`version_conflict`).
Lists replace what is stored when you send them: send the whole list, with the ids of the items you keep.

## The flow

| Part of the flow | Where it goes | Values |
| --- | --- | --- |
| Title, summary, workspace | `save_flow` `title`, `summary`, `workspace` | Creating a flow needs `workspace` and `title`; it starts at `drafting` |
| The processes it covers | `save_flow` `processIds` | Many to many: a process can be covered by several flows. Processes its stations touch beyond these are listed by HQ as `touches` |
| Starts (one or more) | `save_flow` `starts` `[{text, stepId?, flowId?}]` | The map's step it starts from, the flow it comes from |
| Ends | `save_flow` `ends` `[{text, stepId?}]` | Failure, cancellation and "never answered" are ends too; an end the map defers says so in its text |
| Hand-offs | `save_flow` `handoffs` `[{text, flowId?, stepId?}]` | What it gives, to which flow, at which step |
| Settings it needs from the company | `save_flow` `settings` `[{name, detail?}]` | The detail names the station that uses it |
| Records and their states | `save_flow_record` (`flowId`, `name`, `action` `creates`/`changes`, `itemName`, `note`, `states`) | Each state `{id?, name, scope record/item, by station/time, timeRule, open, line, note}`: `item` needs `itemName` («الدفعة»); `time` with `timeRule` («قبل الاستحقاق بأسبوعين»); `open` true for a state the map leaves open (and a question); `line` to show states on their own line («التأخر»). Pass each kept state's `id`: stations point at state ids |
| Stage | `set_flow_stage` (`id`, `stage`, `version`) | `drafting` → `comparing` → `refining` → `building` → `testing` → `ready`. Leaving `drafting` is the agreement to the draft |
| Roles, coverage | computed by HQ (`get_flow`) | Roles come from the stations; coverage from the stations' steps |

## A station

One call, `save_station`: `flowId` (and `after`, a station it follows, else at the end) to create it, `id` to change
it, `version`.

| Part of the station | Input | Values |
| --- | --- | --- |
| Short name | `title` | HQ numbers the stations 1..n in order (`order_stations` to reorder) |
| Executor | `executor` | `user` «مستخدم النظام», `system` «النظام», `external` «طرف خارجي» |
| Role and place | `role`, `place` | `place`: `phone`, `desk` or `both` |
| When it runs (system) | `runsWhen` | The event or the time rule |
| What happens | `whatHappens` | Plain words; for system and external-party stations above all |
| Steps it covers | `covers` `[{stepId, coverage full/partial, part}]` | `part` is required for `partial` (`part_required`): which part |
| Reads from | `reads` `[{recordId? or record, detail}]` | A record of this or another flow; its name when that flow is not drafted yet |
| Fields | `fields` (the whole ordered list) or one at a time with `save_field` | See "A field". Fields left out of `fields` are deleted |
| Screen idea | `screenIdea`, and `upload_file` | Words; a picture (`role: "picture"`, png/jpeg/webp) or a standalone HTML page (`role: "mockup"`) with `ownerKind: "station"`, `ownerId` = the station's id, replacing its earlier one |
| Checks | `checks` `[{text, source map/proposal, stepId?}]` | `map` with the step it comes from; `proposal` = «اقتراح بلا مصدر». After step 5 has compared them, pass each check's `appMark` and `appNote` back when you resend the list |
| Then | `thenStates` (state ids of this flow's records), `thenNote`, `notify` | The new state, what else changes, who is told |
| Open questions | `save_flow_question` with `stationIds` | See below; the station shows their numbers |

## A field

An entry of `fields`, or `save_field` (`stationId`, `after`, `version`; `id` to change one: keys left out keep their
value).

| Part | Input | Values |
| --- | --- | --- |
| Name, heading | `name`, `section` | `section` groups fields under a heading on the screen («الأتعاب») |
| Needed? | `need`, `condition` | `required` «مطلوب», `conditional` «بشرط» (needs `condition`: `condition_required`), `optional` «اختياري» |
| Where the value comes from | `origin`, `originNote` | `wassel` «يملؤه وصل» (the note says from which record or station), `picked` «يُختار» (from which list or calendar), `camera` «يُلتقط», `file` «يُرفع», `typed` «يُكتب» (the note says why it cannot be filled or picked) |
| Why | `reasonStepId` and/or `reason`, or `proposal` | `reasonStepId`: the step that needs it, in any process; `reason`: the rule, exception, or the report and who reads it; `proposal: true` = «اقتراح بلا مصدر», never with `reasonStepId`. None of them is refused (`reason_required`) |

## Open questions

`save_flow_question`: `flowId`, `text`, `stationIds`, `outsideMap` (true = «من خارج الخريطة»), `askOf` (`product` =
Muhammad, `operator` = someone running the work in an office), `answer` (once answered: the answer and its source, or
«قرار محمد — YYYY-MM-DD»; empty reopens it), `version`. HQ numbers questions per flow, never reuses a number, and keeps
the flow's stage when the question was raised (a question raised while `comparing` or `refining` came from step 5).

## Reading

- `list_flows` (`workspace`): the flows (stage, processes, stations as a strip, counts, hand-offs, tickets) and
  `uncovered`, the processes no flow covers yet.
- `get_flow` (`id`): the whole flow: summary, processes covered and touched, starts, ends, hand-offs and the flows
  handing off to it, settings, records and states, stations (number, executor, role, place, covers, reads, fields,
  screen idea, checks, then, question numbers, app marks, tickets), the numbered questions, and `coverage`: for each
  covered process, its steps (notes left out) and the stations covering each.
- `list_board_processes` (`workspace`): each process with its stage (`mapping`, `mapped`) and the flows covering it.

## Not in HQ (yet)

Test cases and their results are kept by step 5 in a report «تدفق: <title> — الخطوة ٥» (wassel-improve-process).
