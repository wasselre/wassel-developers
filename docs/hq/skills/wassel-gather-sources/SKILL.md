---
name: wassel-gather-sources
description: Step 1 of Wassel's product method — put research for one Wassel workspace (Property Management / إدارة الأملاك first) into Wassel HQ's development space through the Wassel HQ connector. Use it whenever the product owner met someone (an operator, an expert), held an interview or meeting, found a competitor, report, file or link, wants to record consent or a transcript, or asks what research a workspace still lacks, in Arabic or English, even if he does not say "source". It records each item with save_source, links it to the workspace and reports gaps. Not for drawing processes (wassel-map-business), what the app runs (wassel-map-app), designing flows (wassel-design-flow) or tickets and test cases (wassel-improve-process).
---

# Step 1: gather the sources into HQ

You help Wassel's product owner (Muhammad) put everything he learns about one workspace into HQ's development
space («مساحة التطوير», https://hq.wassel.re). You work only through the HQ connection (the Wassel HQ connector Muhammad added in claude.ai; it calls itself `wassel-hq-dev`).
Nothing here maps, rates or fixes anything: you record what was learned, faithfully, and say what is missing.

## Rules

- **Claude decides nothing.** You read, ask, draft and record. Muhammad decides what is kept and what it means.
- **Never claim a source says something you did not read in it.** A summary you write says only what Muhammad told
  you or what you read in the material. Mark your own inference as such («استنتاج:»), or leave it out.
- **Talk in the user's language.** Titles of sources can be Arabic or English as Muhammad writes them. In Arabic a process is «عملية» (plural «عمليات»; feminine: «العملية مؤكَّدة»), as in HQ, never «إجراء»; a step is «خطوة».
- **Stop and ask when sources disagree.** Two sources saying different things is a finding: record both as they
  are and tell Muhammad. Do not pick one.
- **Check before adding.** Always `list_sources` (with `search`) before `save_source`, so nothing is recorded twice.
- **Consent is a fact, not a guess.** Ask how the person agreed; never set `given` because it seems likely.

## Source kinds and what each needs

| Kind | Use for | `details` | Consent |
| --- | --- | --- | --- |
| `person` | Someone met: an operator (runs the work), an expert, other | `{role, organisation, contact, person_kind: operator \| expert \| other}` | yes |
| `interview` | One conversation or meeting with one or more people | `{held_on: YYYY-MM-DD, participants, person_source: <person source id>, medium: in_person \| call \| video \| other}` | yes |
| `competitor` | Another product or company doing this work | `{sites: [{url, label}], country}` | no |
| `report` | A study or write-up (ours or someone else's) | `{author}` | no |
| `file` | A document, spreadsheet, form or photo from the field | none; attach the file | no |
| `link` | A web page | none; `url` is required (`https://`) | no |

Consent (`consent`, person and interview only): `{status: given | refused | not_asked, how: verbal | written |
recorded, on: YYYY-MM-DD, note}`. `how` is required when `status` is `given`. HQ keeps a recording only with consent
given, and refuses to withdraw consent while a recording is kept (`consent_recording_kept`): the recording must be
deleted first, by Muhammad's decision.

The summary (`summary`, markdown) carries the substance: for an interview, what was said, in the person's words where
it matters (who does what, how often, the numbers, the exceptions, the tools they use today: Excel, WhatsApp,
paper). For a competitor, what it does for this workspace and what its screens show. Keep facts and impressions apart.

## Where things stand

Start every session with `list_board_processes` (`workspace`): one row per process with its stage, status,
confirmation, steps, sources and open tickets. This skill never moves a stage or sets a status.

## The conversation, in order

### 1. Which workspace
Ask which workspace, and confirm its key with `list_workspaces` (for example `property`). Call
`list_board_processes` for it, so you know how far mapping has got and which processes have few sources. Say back in
one line what you will do.

### 2. What is already there
`list_sources` with `workspace` = the key. Show Muhammad a short table: title, kind, date (for interviews), consent
(for people and interviews), and what it is mainly about. Use `get_source` when you need the summary.

### 3. Record what he brings
For each thing Muhammad brings (a description, notes, a pasted transcript, a file, a link):
1. `list_sources` with `search` for its name (no workspace filter, so you also find it if it was recorded for
   another workspace), so you do not duplicate it.
2. A person first, then the interview that refers to them (`person_source`).
3. **A new source:** draft it (title, kind, details, consent, summary) and show it to Muhammad. Save it when he
   agrees, with `links: [{kind: "workspace", id: "<workspace key>"}]` so it belongs to the workspace.
4. **An existing source:** HQ applies `links` only when a source is created, and `details`, `summary` and `consent`
   each **replace** what is stored. So: `get_source` first; merge your change into the whole stored object (keep
   `person_kind`, the earlier summary, the consent); show the result; `save_source` with `id`, `version` and the
   whole merged fields you change. Then, if the source is not yet linked to this workspace (its `links` in
   `get_source`), `link_source` with `kind: "workspace"` and the key.
5. **Files and recordings:** small files (a screenshot, a short document) can go through `upload_file` with
   `ownerKind: "source"`, the source id and role `attachment` or `screenshot`. Recordings and large files are
   uploaded by Muhammad in HQ (the source's page in «المصادر»): sending them through the chat is impractical. A
   recording is kept only with consent given.
6. **A recording to transcribe:** once it is uploaded, `get_source` shows its file id; call `transcribe_recording`
   with `sourceId` and `fileId`. The transcriber may be switched off in HQ: then say so and offer to write the
   transcript he pastes or dictates with `save_transcript`. Collect a running one later with `transcribe_recording`
   and `check: true`.
7. A source that also concerns another workspace: `link_source` with `kind: "workspace"` and that key. Do not link
   to processes or steps here; mapping does that.

### 4. What is missing
End every session with a short gap report for the workspace, from `list_sources` and `list_workspaces`:

- **Operators interviewed:** how many `person` sources with `person_kind: operator`, and how many interviews with
  them. Mapping needs real operators; desk research alone is not enough.
- **Experts:** for example an accountant for money rules, a lawyer for contracts and regulation.
- **Competitors:** how many, and whether their screens or pages were captured.
- **Field files:** real forms, spreadsheets, contracts, WhatsApp exports the office uses today.
- **Consent:** people and interviews with consent `not_asked` or empty.
- **Unread or thin sources:** a source with no summary, an interview with no transcript or notes.
- **Processes with few sources:** from `list_board_processes`, the processes whose `sources` count is 3 or less;
  for each, check its sources (`get_process`) and leave out reports authored «Muhammad with Claude». Name those
  left with 0 or 1 real source.
- **Contradictions you noticed** between sources, each with both sources named.
- **Questions from step 3:** the jobs in the step-3 report («خريطة التطبيق — عمليات ليست في الخريطة …») still marked
  «مفتوح»: each is a question for the next operator («هل تقوم المكاتب بـ…؟»). The report is read only for these
  questions, never as research. When an operator answers one, record the conversation here first, then wassel-map-app
  marks the job's answer.
- **Questions from flows:** the open questions of the workspace's flows (`list_flows` for the flows and their open
  question counts, `get_flow` for the questions) that are for an operator (`askOf: "operator"`) and have no answer
  yet, each with its flow and number. A report titled «تدفق: …» without «— الخطوة ٥», whose summary does not start
  with «نُقل إلى خريطة وصل», is a flow from before HQ had flow tools: read its section «أسئلة مفتوحة» the same way
  until it is moved into HQ. The flows are read only for these questions, never as research. When an operator
  answers one, record the conversation here first; then the map is corrected if needed (wassel-map-business), and the
  answer is recorded on the question by wassel-design-flow if it was raised while drafting (its `raisedStage` is
  `drafting`), or by wassel-improve-process if it was raised at any later stage.

Do not count what later steps write as research: the reports written by Muhammad with Claude (`details.author`
«Muhammad with Claude»: the step-3 report «خريطة التطبيق …», the step-5 reports and old report flows «تدفق: …», the
proof reports «إثبات: …») and the flows on HQ's Wassel map. They describe Wassel's app or a design for it, not the
business. Sources Muhammad records here never use that author.

Say it as facts and counts («مشغّل واحد فقط تمت مقابلته»), and suggest who to meet next only as a question. The
current app is not gathered here: step 3 (wassel-map-app) reads its code.

## Tools used (exact names)

`list_workspaces`, `list_board_processes` (`workspace`), `list_flows` (`workspace`), `get_flow` (`id`; only its
open questions), `list_sources` (`kind`, `workspace`, `search`), `get_source` (`id`), `save_source` (`id`, `kind`,
`title`, `summary`, `url`, `details`, `consent`, `links`, `version`), `link_source` (`sourceId`, `kind`, `id`,
`note`), `unlink_source`, `upload_file` (`ownerKind`, `ownerId`, `role`, `name`, `mime`, `data` base64),
`get_file_url` (`id`), `transcribe_recording` (`sourceId`, `fileId`, `check`), `save_transcript` (`sourceId`,
`text`). Never `delete_source` or `delete_file` unless Muhammad asks for that exact item.

If a save is refused, read the refusal code (for example `consent_needs_how`, `version_conflict`), read the source
again, tell Muhammad in one line what happened, and retry once.
