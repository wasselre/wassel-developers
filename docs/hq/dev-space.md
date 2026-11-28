# Wassel HQ development space

The place where Wassel improves each workspace: what we learned about the business, the business processes and their
steps, the app screens each step uses, and the tickets that change the app. Plan: the "Simple plan" tab of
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
| Processes | Per workspace: processes, each a frame on the workspace's whiteboard (`frame_x/y/w/h`), joined by arrows of their own (`hq_dev_process_links`; former subprocesses became such arrows), with a note, rules, a status (not rated, Not usable, Works, Proven) and whether a real operator confirmed it (who: a person or interview source, or a note). | `hq_dev_processes`, `hq_dev_process_links` |
| Steps | Boxes inside their process's frame (x, y from the frame's corner), of kind step, decision, start/end or note, with arrows between them, also across processes of the workspace (dashed or not, with a word such as Yes/No). Each step has a note, rules (and the older roles and real exceptions, kept for tickets), and links to the screens it uses. | `hq_dev_steps`, `hq_dev_edges`, `hq_dev_step_screens` |
| Screens | Every page and tab key of `src/lib/access/pages.ts` (and the workspaces' `pageGrants` files), plus named views inside them (pop-up, drawer, dialog) added by hand. Each carries its current picture. A screen linked to no step is listed as a candidate for removal. | `hq_dev_screens` |
| Tickets | Opened from a box's small Ticket button on the board (one line is enough), from a selection, or on their own: what is wrong, how to check it is fixed, a mockup (standalone HTML shown in a sandboxed frame), a video or voice note (uploaded or recorded in the page), files, comments, an assignee and an order per workspace. | `hq_dev_tickets`, `hq_dev_ticket_targets`, `hq_dev_ticket_comments` |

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

`control/supabase/functions/hq-dev` (deploy with `--no-verify-jwt`; the token is checked in the function and again in
the database):

- `POST /functions/v1/hq-dev/mcp` with `Authorization: Bearer hqd_…`, or `POST /functions/v1/hq-dev/mcp/<token>` for
  clients that take only an address (claude.ai custom connectors). MCP over HTTP (JSON-RPC, no streaming). Tools are
  listed in `core.mjs` (`TOOLS`); each is one operation above, plus `upload_file`, `get_file_url`, `delete_file`,
  `transcribe_recording`. Treat the address-with-token like a password; revoke it in HQ if it leaks.
- `POST /functions/v1/hq-dev/api` `{op, args}` with the bearer token: the same operations for scripts.
- `POST /functions/v1/hq-dev/upload` `{ownerKind, ownerId, role, name, mime, data(base64)}` (15 MB).
- `POST /functions/v1/hq-dev/transcribe` `{sourceId, fileId}` or `{sourceId, check: true}`, from HQ (operator session)
  or the connector.

Add to Claude Code: `claude mcp add --transport http wassel-hq <address> --header "Authorization: Bearer hqd_…"`.

Function secrets: `FLEET_CONTROL_REF` (must name wd-control, or the function answers 503), optional `FAL_KEY`,
optional `HQ_DEV_ORIGINS` (default `https://hq.wassel.re`).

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

wd-control has `20261116300000_whatsapp_caps.sql` in the control folder but not applied (it waits for its own
approval), and it sorts before this file. Apply only `20261127120000_hq_dev_space.sql`: run the control-chain emitter
(`scripts/fleet/control-chain.mjs`, from the groundwork branch until it is on main) with an injected chain made of the
files already in `fleet.applied` plus this one, through the connector's emit steps (`--emit-checks`, `--emit-sql
--state`, `--emit-finish`, docs/fleet/releases.md), exactly as the Jobs release did. Never `supabase db push`.
Then deploy the `hq-dev` function with `--no-verify-jwt` and HQ (`scripts/jobs/build-hq.mjs`, Vercel project
`wassel-hq`).

## Sample mode

Without a control project (`VITE_CONTROL_FAKE=1`, `npm run control:dev`), the development space runs the real control
chain on PGlite inside the page (`control/app/src/data/devFake.ts`), seeded with a small synthetic Property
Management map, so every screen and rule behaves as on wd-control. Files stay in memory until reload; transcription
answers "not set up".

## Not built (by decision)

- AI features inside HQ: Claude does that work through the connection; HQ stores and shows.
- A new whiteboard engine: the board uses `@xyflow/react` as the app's Workflow and Sales process canvases do.
- Transcribing a ticket's voice note: Claude can read the file through the connection and write it as a comment.
