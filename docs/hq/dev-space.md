# Wassel HQ development space

The place where Wassel improves each workspace: what we learned about the business, the business processes and their
steps (the business map, «خريطة الأعمال»), the flows that say how the work should run inside Wassel (the Wassel map,
«خريطة وصل»), the app screens each step uses, and the tickets that change the app. Plan: the "Simple plan" tab of
https://claude.ai/artifact/9sDFt2VxXEB6iFsT6DzeZH (owner, 27 Nov 2026). It lives in Wassel HQ (`control/app`,
`hq.wassel.re`) on the control project `wd-control`, never in a company project.

## Who can use it

One permission, `hq.dev.use` ("Use the development space"). It opens every part of the development space and
nothing else: an operator who holds only this key sees only «مساحة التطوير» in the HQ menu and opens on it, with
no client, price, wallet, release or fleet powers (those keep their own `hq.*` / `fleet.*` keys). The release gives
it to whoever already answers support tickets (`hq.tickets.manage`, today the owner) and to no one else.

To add Muhammad (product owner) and Saad (developer): create each as a wd-control operator (`fleet_operators`) with
only `hq.dev.use`. HQ asks for the authenticator app (second factor) as for every operator.

## What it holds

| Part | What it is | Where |
| --- | --- | --- |
| Sources | Competitors (sites, pages, screenshots), people met (operators, experts), interviews and meetings (recordings, transcript), our reports, files, links. Each can be linked to any number of workspaces, processes and steps. People and interviews record the person's agreement (given/refused/not asked, how, when); a recording is kept only with agreement given, and agreement cannot be withdrawn while a recording is kept (delete the recording first). | `hq_dev_sources`, `hq_dev_source_links`, files in `hq_dev_files` |
| Processes | Per workspace: processes, each a frame on the workspace's whiteboard (`frame_x/y/w/h`), joined by arrows of their own (`hq_dev_process_links`; former subprocesses became such arrows), with a note, rules, a status (not rated, Not usable, Works, Proven), whether a real operator confirmed it (who: a person or interview source, or a note), and where its map stands: `mapping` or `mapped` (enough to draft a flow from). | `hq_dev_processes`, `hq_dev_process_links` |
| Steps | Boxes inside their process's frame (x, y from the frame's corner), of kind step, decision, start/end or note, with arrows between them, also across processes of the workspace (dashed or not, with a word such as Yes/No). Each step has a note, rules (and the older roles and real exceptions, kept for tickets), and links to the screens it uses. | `hq_dev_steps`, `hq_dev_edges`, `hq_dev_step_screens` |
| Screens | Every page and tab key of `src/lib/access/pages.ts` (and the workspaces' `pageGrants` files), plus named views inside them (pop-up, drawer, dialog) added by hand. Each carries its current picture. A screen linked to no step is listed as a candidate for removal. | `hq_dev_screens` |
| Tickets | Opened from a box's small Ticket button on the board (one line is enough), from a selection, or on their own: what is wrong, how to check it is fixed, a mockup (standalone HTML shown in a sandboxed frame), a video or voice note (uploaded or recorded in the page), files, comments, an assignee and an order per workspace. | `hq_dev_tickets`, `hq_dev_ticket_targets`, `hq_dev_ticket_comments` |

| Flows (the Wassel map) | How a piece of work should run inside Wassel, drafted from the business map only, then compared with the app. Many to many with processes; made of stations with their fields; records and their states; numbered open questions. See "The Wassel map" below. | `hq_dev_flows` and `hq_dev_flow_*`, `hq_dev_ticket_stations` |

HQ's support tickets (`hq_tickets`) belong to a client company, so development tickets are separate tables that reuse
HQ's patterns (guard, audit, screens).

Files live in the private bucket `hq-dev` (50 MB each). HQ first reserves a slot (`files.reserve`, table
`hq_dev_upload_slots`) and uploads there under `up/<uuid>/`; the connector stores under `api/`, the screen capture
under `capture/`. The browser can read objects a file row points at and its own reserved upload, upload only to its
own slot, and remove only its own upload that no file uses. Every other removal (a deleted file, source, ticket or
view, a replaced picture) happens in the `hq-dev` function after the database released the file.

## The whiteboard (owner decision 2026-11-28)

One board per workspace (`Whiteboard.tsx`, operations `board.*` in `control_private.hq_dev_board`). Zoomed out below
50% the process frames read as the process map: each frame is one named box with its step count, status and badges,
and the arrows between processes are the hand-drawn ones plus every step arrow that crosses from one process to
another. Zoomed in, the frames open to their steps. The list of processes flies to one; a process link elsewhere in
HQ (`#/dev-process/<id>`) opens the board on it. Clicking a box shows its small buttons (name, note, rules, source,
screen for steps, ticket, status for processes, delete); the "+" around it adds a connected box on that side, and
dragging a "+" onto another box draws an arrow. A box dragged into another frame moves to that process. The
migration `20261128120000_hq_dev_whiteboard.sql` laid out what existed: frames in two columns per workspace, steps
kept in their shape.

## The Wassel map (owner decisions 2026-12-02)

The method drafts, for each workspace, flows from the business map before it looks at the app; then compares them with
the app and refines both. The format was tried by hand on two Property Management flows (owner contracting, rent
collection) and agreed in https://claude.ai/artifact/HLtaSJZhmkA6DXfztBnpBJ. The business map stays as it is.

- **Flow** (`hq_dev_flows`): workspace, title, summary, stage, the processes it covers (`hq_dev_flow_processes`, many to
  many; the processes its stations touch beyond those are listed as "touches"), starts (several allowed; each a text with
  an optional step of the map and an optional flow it comes from), ends, handoffs (text, the flow it hands off to, the step
  there), the company settings it needs (name, detail). Roles are collected from its stations.
- **Records and states** (`hq_dev_flow_records`, `hq_dev_flow_states`): what the flow creates or changes, with an optional
  item name (each Payment of a schedule) and its states in order. A state belongs to the record or to each item, is moved by
  a station or by time (with its rule: "two weeks before it is due"), may be an open question, and may sit on its own line
  ("Late").
- **Station** (`hq_dev_flow_stations`, numbered 1..n): executor `user` (system user), `system` or `external` (external
  party), role, place (`phone`, `desk`, `both`), when it runs (system), what happens, the business steps it covers
  (`hq_dev_flow_station_steps`: `full` or `partial` with which part), what it reads (a record of any flow, or a record's
  name while that flow is not drafted), checks (each from the map, optionally with its step, or a proposal with no
  source), a screen idea (words, plus one picture or standalone HTML mockup in `hq_dev_files` with owner kind `station`,
  shown in a sandboxed frame like ticket mockups), then (the new states of this flow's records, what else changes, who is
  told), the question numbers that concern it, and its tickets.
- **Field** (`hq_dev_flow_fields`, in order, optionally under a section heading): need `required`, `conditional` (with its
  condition) or `optional`; where the value comes from (`typed`, `picked`, `wassel` = filled by Wassel, `camera`, `file`)
  with a detail; its reason: a step in ANY process (not only the ones the station covers) and/or words, or `proposal`
  (no source in the map). A field with none of them is refused.
- **Open questions** (`hq_dev_flow_questions`): numbered per flow (numbers never reused), linked to stations, marked when
  they come from outside the map, for whom (`product` owner or `operator`), the flow's stage when raised, and the answer.
- **Comparing with the app** (filled at the comparing stage): each station, field and check gets `exists` (already
  there), `differs` (there but done differently) or `missing`, with a note; a station also says what the app has that the
  flow does not (`appExtras`). The flow counts how far this has got (`markCounts`). Saving a station again keeps a check's
  mark when its words and source are unchanged and no `appMark` is sent, and a field sent without its id but with an
  existing field's name is that field (it keeps its mark).
- **Coverage**: for each process the flow covers, its steps (notes left out) and the stations covering each, in full or
  in part. A step with no station is a gap, unless an open question cites it (`stepIds`): then it is left for that
  question on purpose. A start or end box of the map (kind `start`) that the flow's own starts, ends or handoffs name is
  placed by the flow itself («بداية التدفق», «نهاية التدفق», «يسلّم التدفق عندها»; `points` on the step) and counts as
  covered in full (deployed review DBW-1, migration `20261202130000_hq_dev_flows_review.sql`). Counts: `total`, `covered`
  (a station, or the flow's own point), `full` (a station covers it in full, or the flow's own point), `leftOut`.
- **Names**: two flows of one workspace cannot share a name (compared without case, outer spaces or repeated inner spaces;
  migration `20261202140000_hq_dev_flows_names.sql`); a second one is refused with `flow_exists`.
- **Ready**: moving a flow to «جاهز» while anything is unfinished (steps with no place, open questions, items not compared,
  open tickets, covered processes whose map is not ready) lists what is left and asks once; it is a reminder, not a refusal.
- **A business step deleted from the map** stays visible where the flow used it: a station's coverage keeps its title
  (`removed: true`), a field's reason keeps it (`reasonStepRemoved`, still a valid reason until another is given), and
  starts, ends, handoffs and checks keep it as `removedStep` (send it back to keep it). Later saves of those flows,
  stations and fields work as before.
- **The week** (`workspace_week`, the Thursday demo) also lists flows started or moved to another stage (`flowChanges`).
- **Tickets from a station**: one line, in the flow's workspace; the ticket targets the station's steps in that workspace
  (so it shows on the business map too) and keeps the station (`hq_dev_ticket_stations`) whatever its targets become.
  `save_ticket` also takes `{kind: "station", id}` in `targets`: targets that include a station replace the ticket's
  station links, targets without any leave them (the ticket page edits steps, processes and screens only).

Stages: a process keeps its map's two (`mapping`, `mapped`); the work stages are the flow's: `drafting` (written from the
map) → `comparing` (marked against the app) → `refining` (flow and map improved together) → `building` (tickets for the
gap) → `testing` (real exceptions on TEST) → `ready`. A process is ready in Wassel when every flow covering it is. Before
this change processes had seven stages; the migration moved any process past `mapping` to `mapped` (none was, on
wd-control) and logged it.

Screens: the «خريطة وصل» tab (`#/dev/<ws>/map`) lists a workspace's flows (stage, processes covered, the stations as a
strip, counts, handoffs) and the processes no flow covers yet, with «تدفق جديد». A flow's page (`#/dev-flow/<id>`,
`?station=<id>` opens on a station) reads like the trial pages: header and stage, the flow's course (starts, ends,
handoffs, stations in order, roles, records and states, settings), the stations, coverage, open questions, and deleting the
flow (typing its name). Everything is edited in place, one editor at a time; what was typed in an editor left open stays
as a draft until saved or cancelled. The process list shows the flows covering each process; «كل المساحات» counts flows by
stage.

Flows have their own dispatcher, `control_private.hq_flows_run(actor, via, op, args)`, reached from HQ through
`public.hq_dev_flows(op, args)` (`hq.dev.use`, second factor when required) and from Claude through
`public.hq_dev_flows_connector(token, op, args)` (service role, the same `hqd_` tokens). Operations: `flows.list`,
`flow.get|save|stage|delete`, `record.save|delete`, `station.save|delete`, `stations.order`, `field.save|delete`,
`question.save|delete`, `mark.set`, `station.ticket`, `station.link_ticket`, `station.file`. Saves accept `version`.
Changes go to the HQ change log (`hq_dev_flow_*`).

### Claude's tools for the Wassel map

In the `wassel-hq-dev` connector (version 1.3.0), beside the existing tools. Ids are UUIDs; lists replace when given.

| Tool | Inputs | Does |
| --- | --- | --- |
| `list_flows` | `workspace` | `{flows, uncovered}`: each flow's stage, processes, strip (with app marks), records (`recordList`), counts (`coverageCounts`, `markCounts`, fields, questions, tickets), handoffs; processes no flow covers. |
| `get_flow` | `id` | The whole flow, with coverage and questions. |
| `save_flow` | `id?`, `workspace`, `title`, `summary`, `processIds`, `starts [{text, stepId? \| removedStep?, flowId?}]`, `ends [{text, stepId? \| removedStep?}]`, `handoffs [{text, flowId?, stepId? \| removedStep?}]`, `settings [{name, detail?}]`, `version` | Create (workspace, title) or change a flow. |
| `set_flow_stage` | `id`, `stage` (`drafting`, `comparing`, `refining`, `building`, `testing`, `ready`), `version` | Move the flow on, with the person's agreement. |
| `delete_flow` | `id` | Deletes it with its stations, fields, records, questions and station files. |
| `save_flow_record` | `id?`, `flowId`, `name`, `action` (`creates`, `changes`), `itemName`, `note`, `states [{id?, name, scope record\|item, by station\|time, timeRule, open, line, note}]`, `version` | A record and its states; pass state ids to keep them. |
| `delete_flow_record` | `id` | Readers keep its name. |
| `save_station` | `id?`, `flowId`, `after?`, `title`, `executor` (`user`, `system`, `external`), `role`, `place` (`phone`, `desk`, `both`), `runsWhen`, `whatHappens`, `covers [{stepId, coverage full\|partial, part}]`, `reads [{recordId? \| record, detail}]`, `checks [{text, source map\|proposal, stepId? \| removedStep?, appMark?, appNote?}]`, `screenIdea`, `thenStates [stateId]`, `thenNote`, `notify`, `appExtras`, `fields [field…]`, `version` | A whole station in one call; `fields` is its whole field list in order (a field is kept by its id, or by its name when sent without one; the rest are deleted). A check with unchanged words and source keeps its mark unless `appMark` is sent. |
| `delete_station` | `id` | The others are renumbered. |
| `order_stations` | `flowId`, `ids` | These first, the rest after. |
| `save_field` | `id?`, `stationId`, `after?`, `name`, `section`, `need` (`required`, `conditional`, `optional`), `condition`, `origin` (`typed`, `picked`, `wassel`, `camera`, `file`), `originNote`, `reason`, `reasonStepId`, `proposal`, `version` | One field. |
| `delete_field` | `id` | |
| `save_flow_question` | `id?`, `flowId`, `text`, `stationIds`, `stepIds` (business steps it concerns), `outsideMap`, `askOf` (`product`, `operator`, null), `answer`, `version` | Numbered per flow; an uncovered step it cites counts as left out on purpose. |
| `delete_flow_question` | `id` | Its number is not reused. |
| `mark_in_app` | `kind` (`station`, `field`, `check`), `id` (a check's station), `index` (check, 1 = first), `mark` (`exists`, `differs`, `missing`, null), `note`, `version` | The comparison with the app. |
| `open_station_ticket` | `stationId`, `title`, `problem?`, `checkText?` | A development ticket about the station and its steps. |
| `link_station_ticket` | `stationId`, `ticketId` or `number`, `remove?` | Link or unlink an existing ticket of the flow's workspace. |
| `upload_file` (existing) | `ownerKind: "station"`, `ownerId` = station id, `role` `picture` or `mockup` | The station's screen idea; replaces its earlier one. |

`set_process_stage` stays, with stages `mapping` and `mapped` (the former stages are refused with
`stage_moved_to_flows`). `save_ticket` also takes `{kind: "station", id}` targets.

## How it works

Every read and write is one operation of `control_private.hq_dev_run(actor, via, op, args)`:

- HQ calls `public.hq_dev(op, args)`: an active operator with `hq.dev.use` and, while `hq_require_aal2` is on, the
  second factor (the same `hq_guard` as every HQ function).
- Claude's connection calls `public.hq_dev_connector(token, op, args)` (service role only) through the `hq-dev` Edge
  Function. The token is a personal connection an operator makes in HQ («اتصال Claude»): shown once, stored as a
  SHA-256 hash, valid 30/90/365 days, revocable, at most 10 live per operator. It acts as that operator and stops
  working the moment they lose `hq.dev.use` or are deactivated.

So both paths check and validate identically. Every change goes to the HQ change log (`fleet_audit`, action
`hq_dev_*`, with `via: app|connector`); dragging boxes is not logged.

Operations: `workspaces.list`, `operators.list`, `processes.list`, `process.get|save|delete`, `step.save|delete`,
`steps.place`, `edge.save|delete`, `step.screens`, `sources.list`, `source.get|save|delete|link|unlink`,
`transcript.save|begin`, `screens.list`, `screen.view_save|view_delete|route|picture`, `screens.sync` (connector
only), `tickets.list`, `ticket.get|save|comment|delete`, `tickets.reorder`, `files.register`, `file.get|delete`.
Saves accept `version` to refuse writing over someone else's change.

## The Claude connection (MCP and API)

`control/supabase/functions/hq-dev` (on Control's stack, where every function checks its own token: the token is checked in
the function and again in the database). Its address is `https://control-data.app.wassel.re/functions/v1/hq-dev`; the
old hosted address no longer accepts sign-ins or tokens since Switch 1a:

- `POST /functions/v1/hq-dev/mcp` with `Authorization: Bearer hqd_…`, or `POST /functions/v1/hq-dev/mcp/<token>` for
  clients that take only an address (claude.ai custom connectors). MCP over HTTP (JSON-RPC, no streaming). Tools are
  listed in `core.mjs` (`TOOLS`); each is one operation above, plus `upload_file`, `get_file_url`, `delete_file`,
  `transcribe_recording`. Treat the address-with-token like a password; revoke it in HQ if it leaks.
- `POST /functions/v1/hq-dev/api` `{op, args}` with the bearer token: the same operations for scripts. The Wassel map's
  operations (`flows.list`, `flow.get`, `station.save`, …) need `area: "flows"`, and the goals' need `area: "goals"`;
  without `area` the call reaches the development space's own operations, and a flow operation answers `unknown_operation`.
- `POST /functions/v1/hq-dev/upload` `{ownerKind, ownerId, role, name, mime, data(base64)}` (15 MB).
- `POST /functions/v1/hq-dev/transcribe` `{sourceId, fileId}` or `{sourceId, check: true}`, from HQ (operator session)
  or the connector.

Add to Claude Code: `claude mcp add --transport http wassel-hq <address> --header "Authorization: Bearer hqd_…"`.

Function secrets on the stack: `FLEET_CONTROL_REF` (must name wd-control, or the function answers 503), optional
`FAL_KEY`, optional `HQ_DEV_ORIGINS` (default `https://hq.wassel.re`).

## Transcription

Interview recordings are transcribed with the same model and rule as the company app's transcription lane
(`worker/src/transcription`, reached from `api/_lib/transcription/voiceNotes.ts`): fal `fal-ai/wizper`, language
detected first, an empty or misheard clip tried once more as Arabic. That lane is bound to a company database and its
AI budget, so HQ calls the model from the `hq-dev` function instead, with a short-lived private link to the recording
(no copy leaves the bucket). It needs the interview's agreement given. It stays off until the `FAL_KEY` secret is set
on wd-control's functions; until then HQ says so and the transcript can be pasted, typed, or written by Claude
(`save_transcript`). HQ checks a running transcription every 15 seconds while the page is open.

## Screen pictures

- Pages and tabs: `scripts/hq-dev/capture-screens.mjs` builds the catalogue from the source with the access check's
  own parsers (`scripts/hq-dev/catalogue.mjs`), sends it to HQ (`screens.sync`: new ones appear, removed ones are
  marked removed and keep their links), signs in to the TEST company as the capture account (a one-time sign-in link
  made with the TEST service key and exchanged in the script; no password), opens each address in Arabic at
  1366 × 900 and files the picture with the release's commit. `node scripts/hq-dev/capture-screens.mjs --dry-run`
  prints the catalogue without touching anything. 98 of 143 keys have an address in the source; the others can be
  given one in HQ («عنوان الالتقاط»), and their pictures can be uploaded by hand meanwhile.
- After each TEST release: `.github/workflows/hq-screens.yml` runs on every push to `main` (the TEST company serves
  `main`), waits until TEST's `/api/version` serves that commit or a later one, then captures. It does nothing until
  the repository variables `HQ_CAPTURE_TEST_ORIGIN` and `HQ_CAPTURE_TEST_REF` exist, with the secrets `HQ_DEV_URL`,
  `HQ_DEV_CAPTURE_TOKEN` (a development-space connection of the dedicated capture operator), `HQ_CAPTURE_TEST_SUPABASE_URL`,
  `HQ_CAPTURE_TEST_ANON_KEY`, `HQ_CAPTURE_TEST_SERVICE_ROLE_KEY` and `HQ_CAPTURE_EMAIL` (a dedicated TEST-company
  account that can open every workspace, never a person's account). It can also be started by hand with a list of keys.
- Pop-ups, drawers and dialogs: uploaded in HQ (Screens tab) or by Claude (`upload_file` with role `picture`).

## Releasing the database change

**Control runs on its own Supabase stack in Dammam since Switch 1a** (`scripts/jobs/control-binding.json`,
docs/cloud-run.md). The hosted project `kaosxpbflwxggptcfwyr` is deleted; the ref stays as Control's id on the stack. Nothing
is built, deployed or released to a hosted address: `build-hq.mjs`, `control-chain.mjs` and the fleet tools refuse it, and
`audit-isolation` (CI) fails any file in control/ or docs/ that still tells people to deploy Control's functions there.

1. **Control files:** `node scripts/fleet/control-chain.mjs --check`, then `--release <id>`, in a shell with
   `FLEET_DB_TARGETS` (Control's direct target) and `FLEET_DB_MOVED` set (docs/cloud-run.md). Without the direct target
   it refuses to run. The Supabase connector cannot reach the stack. Three files applied by hand on 28–29 Nov are left
   out by name (`HAND_APPLIED` in that script; they are listed on stderr). `--expect-none-pending` makes any pending file a
   failure (the switch's N4). The `--emit-*` connector modes are refused while Control is moved. Never `supabase db push`.
2. **The `hq-dev` function (and every other Control function):**
   `node scripts/fleet/stack-functions.mjs --control --out <new folder> --stack-main <the stack's current functions/main>`,
   then the stack's own install step loads the folder. Never `supabase functions deploy` for Control: it would change
   what the old copy runs for its remaining callers. Nothing in the CLI can refuse a hand-typed deploy, so this rule is
   the guard (and CI keeps the repo's instructions to it).
3. **HQ:** `FLEET_CONTROL_REF=kaosxpbflwxggptcfwyr node scripts/jobs/build-hq.mjs`, run where `gcloud` can read the
   public key named in `control-binding.json`. It builds for the stack's data address, refuses a hosted build, and checks
   the bundle names only the stack. Then deploy `control/app/dist` to the Vercel project `wassel-hq`, and check that
   `https://hq.wassel.re/version.json` shows `dataOrigin` = `https://control-data.app.wassel.re`.
   Once hq.wassel.re is served from Cloud Run (docs/cloud-run.md, "Wassel HQ"), the release is instead
   `gcloud builds submit --config=cloudbuild/hq.yaml` with `_HQ_PROJECT` and `_HQ_SERVICE_ACCOUNT`. The image runs the
   same `build-hq.mjs`, with the same checks.

**The way back** (only if Control returns to the hosted project): a PR that sets `moved` to `false` in
`scripts/jobs/control-binding.json`, **merged before any HQ or hq-dev release**, and `FLEET_DB_MOVED` unset where releases
run. Until that PR is on main, every HQ build still targets the stack.

The same applies to every later control file: `control-chain.mjs` reads every control file in order, so a new file
simply shows as pending.

**The Wassel map's release, in this order** (a wrong order only refuses requests; nothing is corrupted):
1. The control migration `20261202120000_hq_dev_flows.sql`. Before it, HQ's and Claude's flow calls fail, and the old
   process-stage constraint refuses `mapped`.
2. The `hq-dev` function (bundled for the stack, step 2 above). Before it, deleting a flow or a station and uploading a station's screen
   idea from HQ are refused (the old function does not know `area: "flows"`), and the connector has no flow tools.
3. HQ (`scripts/jobs/build-hq.mjs`, Vercel `wassel-hq`, step 3 above).
4. Together with them, the method skills (`docs/hq/skills`, another session's branch): after step 1, `set_process_stage`
   takes only `mapping` and `mapped` and refuses the former stages with `stage_moved_to_flows`, so skills that set
   `designing`, `building`, `testing` or `ready` on a process must already read and move the flows' stages instead.

## Sample mode

Without a control project (`VITE_CONTROL_FAKE=1`, `npm run control:dev`), the development space runs the real control
chain on PGlite inside the page (`control/app/src/data/devFake.ts`), seeded with a small synthetic Property
Management map and one sample flow (`flowsFake.ts`), so every screen and rule behaves as on wd-control. Files stay in memory until reload; transcription
answers "not set up".

## Not built (by decision)

- AI features inside HQ: Claude does that work through the connection; HQ stores and shows.
- Drawing flows on a board with arrows: flows are an ordered list and their handoffs are links (agreed 2026-12-02).
- Filling the comparison with the app automatically: people or Claude mark stations, fields and checks.
- Linking sources to flows: a source stays on processes and steps; a flow reaches it through the steps it covers.
- A new whiteboard engine: the board uses `@xyflow/react` as the app's Workflow and Sales process canvases do.
- Transcribing a ticket's voice note: Claude can read the file through the connection and write it as a comment.
