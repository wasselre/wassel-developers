# The flow in HQ: which tool holds what

A flow lives on HQ's Wassel map («خريطة وصل»), saved through the `wassel-hq-dev` connector's flow tools. Ids are
UUIDs. Every save takes the `version` you last read and is refused over someone else's change (`version_conflict`).
Lists replace what is stored when you send them: send the whole list, with the ids of the items you keep.

## The flow

| Part of the flow | Where it goes | Values |
| --- | --- | --- |
| Title, summary, workspace | `save_flow` `title`, `summary`, `workspace` | Creating a flow needs `workspace` and `title`; it starts at `drafting`. No two flows of a workspace share a title (`flow_exists`, on create and rename; case, outer spaces and repeated inner spaces ignored): run `list_flows` first |
| The processes it covers | `save_flow` `processIds` | Many to many: a process can be covered by several flows. Processes its stations touch beyond these are listed by HQ as `touches` |
| Starts (one or more) | `save_flow` `starts` `[{text, stepId? or removedStep?, flowId?}]` | The map's start box it starts from, the flow it comes from. A start or end box a start, end or hand-off links to (`stepId`) is placed by the flow and counts as covered in full: no station is needed for it |
| Ends | `save_flow` `ends` `[{text, stepId? or removedStep?}]` | Failure, cancellation and "never answered" are ends too; an end the map defers says so in its text («مؤجلة في الخريطة») and links to its box |
| Hand-offs | `save_flow` `handoffs` `[{text, flowId?, stepId? or removedStep?}]` | What it gives, to which flow, at which step. A line whose step was deleted from the map comes back with `removedStep` (the step's title): send it back to keep the line, or give a new `stepId` |
| Settings it needs from the company | `save_flow` `settings` `[{name, detail?}]` | The detail names the station that uses it |
| Records and their states | `save_flow_record` (`flowId`, `name`, `action` `creates`/`changes`, `itemName`, `note`, `states`) | Each state `{id?, name, scope record/item, by station/time, timeRule, open, line, note}`: `item` needs `itemName` («الدفعة»); `time` with `timeRule` («قبل الاستحقاق بأسبوعين»); `open` true for a state the map leaves open (and a question); `line` to show states on their own line («التأخر»). Pass each kept state's `id`: stations point at state ids |
| Stage | `set_flow_stage` (`id`, `stage`, `version`) | `drafting` → `comparing` → `refining` → `building` → `testing` → `ready`. Leaving `drafting` is the agreement to the draft |
| Roles, coverage | computed by HQ (`get_flow`) | Roles come from the stations; coverage from the stations' steps, the start and end boxes the flow's starts, ends and hand-offs link to (each step's `points`), and the questions' `stepIds` (counts `total`, `covered`, `full`, `leftOut`) |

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
| Steps it covers | `covers` `[{stepId, coverage full/partial, part}]` | `part` is required for `partial` (`part_required`): which part. A step deleted from the map shows as `{stepId: null, stepTitle, removed: true}`: give it the replacing step or drop it; leave such entries out when you send `covers` (sending one back is refused, `invalid_covers`) |
| Reads from | `reads` `[{recordId? or record, detail}]` | A record of this or another flow (`list_flows` lists each flow's records); its name when that flow is not drafted yet |
| Fields | `fields` (the whole ordered list) or one at a time with `save_field` | See "A field". A field is kept by its `id`, or by its name when sent without one (with its app mark), so no two fields of a station share a name; fields left out of `fields` are deleted |
| Screen idea | `screenIdea`, and `upload_file` | Words; a picture (`role: "picture"`, png/jpeg/webp) or a standalone HTML page (`role: "mockup"`) with `ownerKind: "station"`, `ownerId` = the station's id, replacing its earlier one |
| Checks | `checks` `[{text, source map/proposal, stepId? or removedStep?}]` | `map` with the step it comes from; `proposal` = «اقتراح بلا مصدر». A check resent with the same words and source keeps its app mark and note unless `appMark` is sent (`null` clears it); a reworded check loses them and goes back to step 5 |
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
| Why | `reasonStepId` and/or `reason`, or `proposal` | `reasonStepId`: the step that needs it, in any process; `reason`: the rule, exception, or the report and who reads it; `proposal: true` = «اقتراح بلا مصدر», never with `reasonStepId`. None of them is refused (`reason_required`). A reason step deleted from the map shows as `reasonStepRemoved` and still counts until another reason is given |

## Open questions

`save_flow_question`: `flowId`, `text`, `stationIds`, `stepIds` (the map's steps it concerns; a step no station
covers that a question cites is counted as left out on purpose, so cite such a step only for an end the map defers),
`outsideMap` (true = «من خارج الخريطة»), `askOf` (`product` = Muhammad, `operator` = someone running the work in an
office), `answer` (once answered: the answer and its source, or «قرار محمد — YYYY-MM-DD»; empty reopens it),
`version`. HQ numbers questions per flow, never reuses a number, and keeps
the flow's stage when the question was raised (a question raised while `comparing` or `refining` came from step 5).

## Reading

- `list_flows` (`workspace`): the flows (stage, processes, stations as a strip with their app marks, records
  (`recordList`), counts: `coverageCounts` {`total`, `covered`, `full`, `leftOut`}, `markCounts` (how much step 5 has
  compared), fields, questions, tickets, and hand-offs) and `uncovered`, the processes no flow covers yet.
- `get_flow` (`id`): the whole flow: summary, processes covered and touched, starts, ends, hand-offs and the flows
  handing off to it, settings, records and states, stations (number, executor, role, place, covers, reads, fields,
  screen idea, checks, then, question numbers, app marks, tickets), the numbered questions, and `coverage`: for each
  covered process, its steps (notes left out) with the stations covering each, the flow's starts, ends or hand-offs
  placing it (`points`: `start`, `end`, `handoff`) and the questions citing it, and its `full` and `leftOut` counts.
- `list_board_processes` (`workspace`): each process with its stage (`mapping`, `mapped`) and the flows covering it.

## Not in HQ (yet)

Test cases and their results are kept by step 5 in a report «تدفق: <title> — الخطوة ٥» (wassel-improve-process).
