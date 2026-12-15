# Project WhatsApp agent

## Simpler settings and editable rules before the AI (Sales V1 S4, 16 November 2026)

Settings → WhatsApp → «مساعد واتساب» is one card per step of the assistant, top to bottom (`src/pages/Settings/WhatsAppAssistant/`): when it answers, what it knows, the rules before the AI, how it talks, when it hands over, follow-ups, with a "How the assistant works" card first and a "try it" panel beside the cards (under them on a phone). The panel runs `firstPreRule` (`src/lib/whatsappAgent/rules.ts`) in the browser on the settings on screen, saved or not, and names the rule that fires; it calls no model. The model, the 40 messages of history and caching are shown read-only. Preview: `design-standard-assistant-preview.html`; rendered check: `scripts/product/rendered/assistant.mjs`.

- **The rules before the AI are per company** (migration `20261116410000_assistant_rules.sql`, table `app_wa_agent_rule_settings`): opt-out words (added to, never emptied: the built-in words cannot be removed, constraint `app_wa_agent_rules_opt_out_kept`; «وقف» alone is kept in code only, `EXTRA_OPT_OUT_EXACT`, shared with the official line), the bare greeting (on or off, its words, its reply), broker detection (on or off, added words) beside the broker policy, added words for each hand-over signal and each refused topic, the fixed hand-over, refusal and broker lines, the waiting time before a reply (3 to 30 seconds), the visit time zone, and follow-up wording (written into the sales catalogue's `assistant_follow_up` steps). Every default is today's behaviour; the turn reads them through `app_wa_agent_turn_policy` and the try through `app_wa_agent_try_claim`, and an older database reads as the defaults.
- **Permissions:** `assistant.rules` saves the rules (`app_wa_agent_rules_save`), `assistant.stop` uses the emergency stop (`app_wa_agent_emergency`, the existing `runtime_enabled`, which `wa_agent_block` reads as `emergency_stop`). Both are seeded to every role holding `assistant.manage`; reading stays `assistant.view`. Saves and stops are logged in `app_access_audit`.
- **Faults fixed:** `debounceSeconds` and `timezone` in `config/whatsapp-agent.json` did nothing (the database hard-coded 8 seconds and the tools hard-coded +03:00); they are now the product defaults a company starts from (`DEFAULT_WAIT_SECONDS`, `DEFAULT_VISIT_TIMEZONE`, and the matching column defaults, checked by a test). A saved budget above the budget line counts once, on the assistant's first reply in a chat; afterwards only a new budget stated in that turn hands over. A bare greeting gets the fixed greeting once a day in the company's time zone; later the same day the model carries the chat on.

## Settings (Phase 5, 2 November 2026)

A sales manager edits the assistant in Sales settings → WhatsApp assistant (now `WhatsAppAssistant/AssistantScreen.tsx`, `src/lib/whatsappAgent/settings.ts`, migration `20261102300000_assistant_settings.sql`). The rest of this document describes the original build; where they differ, this section wins.

- **Permissions:** `assistant.view` opens the page, `assistant.manage` saves it, `assistant.try` runs Try it. Seeded to the manager role, enforced in the database, and every save is logged in `app_access_audit`.
- **The choices:** mode, reply hours and cap, approved projects and answers, assistant name, tone, languages, greeting and after-hours line, qualifying questions and their order, refused topics, outside brokers, handover reasons and recipient, follow-up gaps and rounds. The company name comes from the company profile.
- **No prompt box.** A prompt holds this code's words plus the manager's keys. The opening lines go to customers word for word and never to the model; they refuse links and numbers, because a number there would skip the number checks. The assistant's name is letters and spaces, quoted as data.
- **Locked:** the model (`config/whatsapp-agent.json`), the number checks (`salesAgent/guard.ts`), the customer's opt-out, and the pause when a person takes over. A customer who asks for a person, or complains, always reaches one.
- **Settings bind.** `app_private.wa_agent_block` is the one check, asked at intake, claim, commit, twice at delivery and for every follow-up. It answers why not: `emergency_stop`, `mode_off`, `linked_person`, `opted_out`, `paused`, `human`, `reply_cap`, `line`, `no_projects`, `test_number`, `hours` or `line_down`. The last one alone means wait: nothing is suppressed, cancelled or failed ([line-alerts.md](line-alerts.md)). There is no force flag. In test mode both the client on file and the number the chat reaches must be listed.
- **A person's message pauses the assistant** from the chat itself, on the line it was sent on only (owner's decision, 8 Dec 2026; see the section below), however it was recorded; only an explicit resume clears it, for what comes after. Nobody can resume over an opt-out, and an opt-out on one line holds on all of them.
- **The way back after a stop** (migration `20261214100000_wa_agent_opt_back.sql`): START or «اشتراك» alone (`isOptBackWord`), or a person with Sales `conversations.send` who can open the chat (`app_wa_opt_back_staff`), clears the stop on every chat of the client (`app_private.wa_client_chats`, the one list a stop covers too) and lifts their stopped conversations; a chat a colleague wrote in stays theirs. Each way back is a row per chat of `app_whatsapp_opt_backs`, and a stop older than its `back_at` no longer counts. START is answered by the greeting reply, not by the AI; with greetings switched off the AI answers, without the tool that stops. The confirmation of a stop (`send_source` `opt_out`) is neither a colleague nor an answer of the assistant. Lock order for anything that stops or brings back a chat: the `app-wa-agent` chat locks, `app_wa_agent_conversations`, `app_private.wa_stop_lock` with `app_whatsapp_opt_outs`, then `app_whatsapp_flow_runs`.
- **A person linked to a client** (a relative, a representative: `app_client_people`) writes in a chat that is never the client's: the assistant is off there (`linked_person`), no follow-up goes there, and each one's stop is their own (`app_private.wa_chat_linked_person`, migration `20261216130000_assistant_linked_people.sql`). With a client profile of their own they are an ordinary client, and the assistant starts fresh in that chat.
- **After-hours line:** the opening when the assistant answers outside team hours. Nothing goes out outside the reply hours, so with reply hours inside team hours the line is never used; the page says so.
- **Refused topics:** the customer's words are matched in code, a fixed line declines, and the model is told to answer only the rest. A reply that argues a refused topic anyway fails the guard, gets one rewrite, then a person takes over.
- **Outside brokers:** `broker_policy` is `handover` (default: a person, with a task), `answer` (like a customer, no talk of commission) or `decline` (one polite line, no task, assistant stops). A developer often sells through brokers, so turning them away is not the default.
- **Handover:** code reads the customer's words (`appAgent/handover.ts`); the model's reason counts only with a quote the customer really wrote. It creates a `sales_request` task through `sales_task` for the client's owner, or the person the manager named, plus a notification. The owner never changes. Reaching the reply cap hands over on the customer's next message. Shortly after a person gives a chat back, only a person request, a complaint or a customer on site hands over again.
- **Follow-ups** run through the catalogue sequence `assistant_follow_up` in auto mode, so a round is a held `app_customer_outbox` row. `app_wa_agent_followup_tick` turns a due round into a delivery row only while the check allows it; a person, a stop or the cap ends the run, and a round two days late is dropped. The text is the catalogue's: the model does not write follow-ups. Saving gaps rewrites the sequence's step days as a new catalogue version. The worker's delivery lane runs the tick.
- **Selling skill:** search first, narrow with facets, prices per room count and per type, and `alternatives`: approved options that each miss exactly one condition, closest first. Nothing about other developers or outside searches.
- **Try it** (`POST /api/whatsapp/agent-try`): writes a row and answers 202; the turn runs after the response and the page reads the row. Same brain and checks as a real turn, with no commit, no outbox and no connection call, so it cannot reach WhatsApp. It uses saved settings, and is capped at 30 tries in 10 minutes per person.
- **One connection:** every send and receive in the API goes through `api/_lib/whatsappGateway.ts`; nothing else imports `waha.ts`. The assistant sends with `sendOnLine`, which never moves to another line. The worker keeps its own copy for scheduled sends, which stay off.
- **Capabilities** stay on config plus the mode setting. `runtime_enabled` is now an emergency stop that starts on, set only in the database. To activate: `APP_WHATSAPP_ANTHROPIC_KEY`, `APP_WHATSAPP_AGENT_SECRET`, the switches in `config/whatsapp-agent.json` and `whatsapp.json` `aiRepliesEnabled`, a paired line, approved projects, then mode test with real test numbers. It has never run on a real model: evaluate replies against approved ground truth first. The model's effort (`low`) and output limit are untuned.

Checks: `api/_lib/appAgent/assistantDatabase.test.ts` runs the real migrations in PGlite; `settings.test.ts` and `try.test.ts` use a stub model.

## Database timer, refusal fallback and waiting deliveries (AI-11, 12 November 2026)

- **The timer replaces the worker.** `app-wa-agent-tick` (migration `20261112500004_wa_agent_tick.sql`) runs every 5 seconds and posts `{"action":"tick"}` to `/api/whatsapp/agent-turn` with the vault's `wa_agent_tick_secret` as its bearer (`APP_WA_AGENT_TICK_SECRET` on the deployment) only while `app_wa_agent_due()` is true: a queued turn past its debounce, a pending delivery that is not held behind an uncertain or failed send, a due follow-up round, or a turn or send whose lease ran out (the claims recover those), each in a chat that does not wait (`app_private.wa_agent_tick_waits`: the WhatsApp session's `wa_agent_waits` when it exists, otherwise a line that is down). A follow-up round the last round left waiting (outside reply hours, say) wakes the timer again only a minute after that round (`app_wa_agent_tick_state.followups_checked_at`). While the deployment's sending switches are off, which the database cannot read, the route tells it so (`app_wa_agent_tick_rest`, 5 minutes, renewed by each tick), and pending deliveries and follow-ups stop waking the timer; turns still do. One tick (`runAgentTick`) works to a 100-second deadline counted from the request's start (the route's `maxDuration` is 120): it turns due follow-ups into deliveries and sends the replies already waiting, then runs one turn at a time, each followed at once by a delivery round, so a reply goes out as soon as its turn commits. It claims a turn only while a whole turn (`deadlineMs`, 85 s) plus 5 seconds still fits, and starts a delivery only with 30 seconds left. Without the secret and `app_origin` in the vault it posts nothing, and the route stays shut while the agent switches are off. The Fly polling worker (`worker/src/appWhatsAppAgent`) and its `workerEnabled` / `workersEnabled` dependency are retired; the code is kept.
- **Refusal fallback.** Every model call asks for Anthropic's server-side fallback (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`; `docs/ai/providers/anthropic.md` §4). When another model answered, the turn's plan (`app_wa_agent_jobs.plan`) lists it under `model_fallbacks`, and the ledger row is priced as the serving model, marked `is_fallback`, with the declined model and category in `meta` (`fallback_from_model`, `fallback_category`). A refusal that still stands hands the chat to a person, as before.
- **A second try, once** (migration `20261228400000_wa_agent_repairs.sql`). A turn refused at saving only because the client's data or the assistant's settings changed is queued once more, 5 seconds later (`app_wa_agent_jobs.second_try_of`), through the normal queue and its checks. Refused for the same reason again, the chat goes to a person (reason `client_changed`) and the customer gets the reply limit's line. A newer message, a colleague, a stop, a pause, the emergency stop or settings that now block the chat never bring one.
- **Waiting is not failing.** When the last check before sending says no, a delivery waits with nothing recorded for `line_down`, `line_paused_billing` and `new_contact_cap` (read from `app_wa_agent_block` once the WhatsApp session's migration adds it), and when `sendOnLine` answers `{ status: 'waiting' }`. Any other reason fails the delivery visibly.

# Original build

Local implementation, 6 October 2026. This work does not activate the connection, make model/provider calls, apply a live migration, or deploy a worker/app.

Subsequent integration status: the owner-supplied number is now `+966539488231`, primary Android registration was verified, and the connection/agent handoff is integrated into the WhatsApp fork. A read-only live Alkhoyool migration check confirms the two feature versions remain unapplied. The earlier verification counts and missing-phone notes below describe the original handoff; [current Chats integration and release boundaries](../whatsapp-chats.md) supersedes them.

## What was rebuilt

See [source audit](agent-source-audit.md) for the three Wassel paths, precise Git revisions and observed weaknesses. The sustained September/October tool-using brain is the baseline; the archived internal AI page and two-reply basic bot are not the product baseline.

Retained: Arabic/English consultation, search-first qualification, narrow result facets, matching all wishes against the same available unit, separate saved preference profiles, unit-code lookup, bounded result pages, repeated-project rules, colleague questions/answer relay, visits/handoff, numeric/style checks, one rewrite, bounded tools/time and auditable tool traces.

Rebuilt: an Alkhoyool-only prompt, explicit manager-approved project registry, bounded catalog, 14 declared tools without SQL or outside property sourcing, fenced debounced jobs, one atomic plan commit, ordered private-file/project/reply outbox, human pause, approval/version checks at dispatch, uncertain-send recovery and checked client/manager review. No Wassel accounts, environment files, project IDs, contacts or production business data were copied. The legacy private bucket slug `wassel-files` identifies storage in the independently bound Alkhoyool Supabase project; it is not a connection to Wassel storage.

The agent's catalog searches are optional tools for answering customer requests. No human call completion, preference editing or outcome requires Project Finder or inventory matching. The existing Sales lifecycle remains authoritative for task completion, booking/confirmation, no-show recovery, offers, payments, financing, transfer and closure. The assistant only requests a visit with exact customer evidence and Riyadh time, and proposes changes to one known preference profile for review. It never invents a confirmed appointment or rewrites ownership, campaign attribution or commercial state.

## Operator experience

- Managers: Sales Overview → Configure & review the WhatsApp project assistant. Administrators can also use Settings → WhatsApp → Project assistant.
- Agents: client record → AI tab → Project assistant / team review. Answer the assistant's factual question, inspect a visit or preference proposal, or pause/resume the conversation. Every RPC independently checks access to that client. Existing timeline and original WhatsApp/call panels remain intact.
- Project knowledge: explicitly select allowed company projects; approve customer FAQ/payment/handover/plan notes and up to four own private project files. Names/units alone do not automatically approve a project. Prices, availability and recorded component quantities are taken from current inventory, not a marketing sentence. An ambiguous name returns all matches; the model is instructed to clarify.
- Questions remain pending until a rep answers. An answer is consumed only after its reply receives a provider receipt. A paused/closed automation conversation does not restart merely because an answer arrived.
- Preference and visit review does not apply those changes. Use the client's normal Preferences/Sales workflow, then mark the review handled. That preserves existing validation, allocation, ownership and appointment triggers.
- Delivery exceptions: inspect the original conversation. A manager supplies a review note and stops the package, pausing the assistant. This records the previous state; it neither invents delivery nor resends anything. Explicit resume permits only future customer messages and opens a new turn window.

## Execution and recovery

`api/webhook/waha.ts` persists chat history and runs existing intake/reply reconciliation first, then awaits the new durable event RPC. Failures return retryable status; message/event keys provide dedupe, including webhook retries after partial writes. Distinct inbound messages in the same provider second still update the conversation version and debounce into one pending job. Older out-of-order messages remain in history but do not reopen generation.

The prepared worker module exposes `runAlkhoyoolWhatsAppWorker(serviceClient, abortSignal)` and independent model/delivery lanes. It has no startup registration or armed timer in this build. It is intended for a dedicated independently provisioned process after activation review, using the tagged service-client factory. Do not enable or launch the inherited general Wassel worker as a shortcut. Module imports remain inert and all flags are off.

The worker claims one job with a random lease token. `/api/whatsapp/agent-turn` accepts only a persisted claim or one delivery action, with a new independent 32-byte-minimum `APP_WHATSAPP_AGENT_SECRET`. The old source shared-secret header and arbitrary simulation payloads are rejected. `/api/whatsapp/basic-reply` is an enqueue-only compatibility entry; the webhook no longer invokes a generic responder. All API entries retain repository isolation wrappers.

Model tools only read the approved snapshot or stage a plan. Commit checks the conversation, policy and client versions, current approved project/unit revisions and claim token. One database transaction stores turn memory, review items, audit plan and outbox. Retrying the same committed token returns the existing result. Per-conversation advisory locks, partial unique indexes and claim fencing coordinate competing workers. Lock order is conversation → job/outbox/review where paths overlap.

Delivery rechecks policy, matching registered company identity, human pause, current inventory, project approval and each private file. Package items are ordered. Provider receipts are persisted before ancillary chat/Sales mirroring. A timeout after dispatch becomes uncertain, blocks automated delivery for that chat and requires review; this is not a claim of exactly-once delivery across WAHA and Postgres. A known receipt can reconcile a late success without a second send. A chat-mirror failure retains the receipt and surfaces an exception. Changed prepared inventory/material cancels the package and surfaces review. Replies never assert that a staged package or requested appointment is already delivered/confirmed.

Defaults: eight-second inbound debounce with a sixty-second burst ceiling, 120-second model lease, 90-second delivery lease, seven tool rounds / 85-second model deadline, 40 recent session messages, eight linked calls, 20 turns per explicitly resumed conversation window. Draft working hours are Sunday–Thursday 09:00–18:00 Riyadh; reply mode starts off with outside-hours as the proposed schedule. These are reviewed defaults, not inherited business obligations. Failed generation jobs appear in the review feed and never automatically repeat a model turn after an uncertain API result. Managers/operators inspect them; new customer input can create fresh work.

## Independent activation / integration configuration

Recorded bindings: Supabase `bcarvwvdwybriatohjoz`; Vercel `prj_3JCxT3zGMQ1nKh955sobce5A2HAx`; own app `https://wassel-developers.vercel.app`. Reverify them at release. Local pending migrations:

1. `20261006060242_whatsapp_connection_structure.sql` (earlier connection build).
2. `20261006062607_whatsapp_project_agent.sql` (this rebuild).

No live migration history was queried or changed here. Before a release, rebase to fresh main, reconcile live history under the cooperative release lock, and apply only reviewed missing Alkhoyool migrations. Do not reapply another session's foundation/marketing/Sales migrations. The agent adds its own RLS tables/private checked functions and does not replace the shared Sales tables or RPCs.

Activation still needs the company number, verified pairing of that exact number on the own sales session, approved company projects/customer material, an explicitly chosen model and new server-only `APP_WHATSAPP_ANTHROPIC_KEY`, independent worker secret and provisioning, reviewed narrow API/provider/gateway capabilities, and an explicitly enabled database runtime gate. Model selection is deliberately null. Browser settings cannot set the emergency stop (`runtime_enabled`). The paired registry, own WhatsApp configuration, agent flags, repository isolation and database policy must all agree. Do not broadly enable source integrations to make one path work. Shared API routing/policy files are owned by the Maqsam session; this work does not modify or bypass them.

Register the dedicated worker hook only after that review. First use exact-country-code test phones, exercise the independent database and gateway, evaluate real-model replies against approved ground truth, verify human echo identification/media and ambiguous delivery recovery, then consider wider scope. No new deployment or activation was authorized in this request.

## Evidence and remaining boundaries

- New agent tests: 24 deterministic tool/model-loop tests with injected responses, no paid provider calls.
- New database scenarios: 26 tests execute the actual connection/Sales/agent migrations in a local PGlite database with synthetic users, clients, calls, inventory and files. They test grants, ownership scopes, approvals, duplicate/burst intake, same-second messages, stale leases/claims/units/client data, human takeover, atomic outbox/retry behavior, questions/relay, visit/preference review, caps, opt-out and recovery.
- PGlite serializes statements. Submitted simultaneous promises test dedupe convergence; truly competing PostgreSQL sessions, provider acceptance/timeouts and live end-to-end behavior remain activation checks. Advisory locks/index/fencing are implemented, not asserted as a verified live concurrency result.
- Reply guards ground numbers and actions but cannot prove all qualitative claims or sales quality. No real-model persuasive/accuracy benchmark was run. Raw plan vision/maps, generated public unit links and automatic commercial actions are outside this build. Untranscribed audio hands off; persisted transcripts and linked Maqsam summaries are included when available.
- Current history is bounded; older original history remains in the CRM. Reviewed answers and sent-project/asked-question memory persist. No new universal long-history AI summary or deep service-quality evaluator is claimed.
- Manager feed shows up to 100 recent review/conversation records and 50 job/delivery exceptions; the client AI tab queries that client before limiting. The saved job plan contains tool traces and guard/usage information for restricted operational audit.

Run:

```powershell
powershell -NoProfile -File scripts/verify-session.ps1
node scripts/test-whatsapp-agent-database.mjs
node scripts/test-whatsapp-database.mjs
npm run test:sales:db
```

Screenshots use the real settings component, official local logo/fonts/palette, and explicitly synthetic preview data. Arabic desktop and English 390px mobile were inspected; policy selection and preview-only save were exercised. No hosted save or activation is implied.

![Arabic desktop settings](screenshots/agent-settings-ar-desktop.jpg)
![English mobile settings](screenshots/agent-settings-en-mobile.jpg)

Final local verification passed: production build, API and worker typechecks, 83 application tests (including the 24 new agent tests), eight session-tool checks, isolation/service-client audits and both dependency audits (zero findings). The additional database runs passed: 26 agent, eight connection and 33 existing Sales scenarios. Known existing Vite chunk-size/dynamic-import warnings remain. Screenshots and preview-only draft interactions were verified; no authenticated hosted save, paid model call, live WhatsApp delivery or production deployment was performed.

Rebased onto fresh `origin/main` at `cce9eb9`, preserving the other session's property/legal fields and component-quantity changes. Tool responses show up to six candidate projects or thirty matching units with actual totals/facets; a requested unit code can narrow that catalog, and recorded component quantities are retained as facts. No private legal registers are exposed automatically.

## 2026-11-30 — replies on official lines no longer wait forever (board step A4)

Before this fix, `deliverAgentOnce` (`api/_lib/appAgent/runtime.ts`) asked the WAHA server about every line before sending. An official line (Meta's Cloud API) has no WAHA session, so the answer was always "not working" and every reply on it went back to waiting as `line_down`, forever.

Now delivery asks `cloudLineForSend` first, the same question `sendOnLine` asks. An official line is up when its registry row is open (Settings) and active (Meta confirmed the number); otherwise the reply waits as `line_down`, exactly as before. A WAHA line is still read on the WAHA server and its paired number still checked. The reply never moves to another line, and `sendOnLine` still runs the single safety check `app_private.wa_agent_block` before every send.

Proof: `api/_lib/appAgent/officialLineDelivery.test.ts` (failed with `line_down` before the change, passes after); all agent tests, the 27 agent database scenarios and the API typecheck pass. No switch, secret or model was touched.

## 2026-11-30 — automated messages pause the assistant, by decision (board step A8)

Question checked: do messages sent by automations count as "a person's message" and pause the assistant? Yes. `app_private.wa_agent_block` counts every outgoing message not tagged `send_source = 'ai'` and not one of the assistant's own outbox deliveries. So official-line Flows (`flow`), the Workflows builder's WhatsApp step (`workflow`), campaigns (`broadcast`) and the automatic unsubscribe reply (`opt_out`) all pause it in that chat until someone presses Resume. The assistant's own replies and follow-ups never pause it.

Options weighed: (a) keep this; (b) automations never pause it, which risks the Flow and the assistant both answering the same customer message; (c) a Flow pauses it only while its run is live. Decision (Saad, 30 Nov 2026): **(a), keep as is.** No code changed.

Proof that pins this behaviour: `api/_lib/appAgent/automatedSends.test.ts`. A later change to the rule must change that test on purpose.

## 2026-12-08: a person's message pauses the assistant only on its own line

Before: a message from a person or an automation on any of the company's lines paused the assistant for that customer on every line, because `app_private.wa_agent_block` and `wa_agent_human` matched the chat (the customer's number), not the line. A colleague writing on the official line silenced the assistant on the Wassel line too.

Decision (Saad, 8 Dec 2026): the pause belongs to the line the message went out on. Options weighed: (a) only that line; (b) all lines, as before. Chosen: (a).

Change (migration `20261208700000_assistant_pause_per_line.sql`): `wa_agent_block` and its copy `wa_agent_block_unstopped` count only outgoing messages with `device_id` equal to the line's session; `wa_agent_human` hands only that line's conversation to a person and cancels only that line's pending replies and queued turns. Unchanged: an opt-out on one line holds on all of them; Resume works per line; which senders count as a person (A8 above).

Proof: `automatedSends.test.ts` (a person's and a Flow's message on the other line leave this line answering; opt-out still holds everywhere) and `assistantDatabase.test.ts` (the old "any line" test, changed on purpose).

## 2026-12-12: the long-chat memory never loses a message

Before: the memory model (`claude-haiku-5-5`, effort `low`) still thought before it wrote, inside one limit of 1,200 tokens. Hidden thinking (180 to 530 tokens) plus a long chat's Arabic JSON (800 to 1,000) was cut off, so nothing was saved, while `ai_usage` said `ok`. The turn then read the last 8 messages beside an old summary, and everything in between was gone. Even a healthy chat missed the two messages that had just left the window.

Now (`memory.ts`, `memoryRun.ts`):

- **The answer fits.** Thinking is off, the limit is 3,000 tokens, and the lists are limited in the prompt and in code (the oldest entries go first; the budget, the quoted prices, the visits and the "do not" list go last). The result is always under the 3,000 and 12,000 characters `app_private.wa_agent_memory_save` accepts.
- **A turn reads the last 8 messages and every older one the summary does not hold**, up to 40. Normally that is just the 8: each run folds up to the 6 newest, and the reply plus the customer's next message complete the window. The first fold is still at the ninth message.
- **The summary says what it holds**: `covered_ids` (a short hash and the time of the last 40 folded messages) and `covered_from` (everything older is covered). Equal, missing or late timestamps therefore never count as read. A memory saved before this has only `covered_until`, which still works.
- **A large backlog catches up by itself**, oldest first, from `chat_messages` (the context returns only 40): at most two pieces of 24 messages, three model calls and 25 seconds per turn.
- **Two overlapping turns**: the stored marker is read again just before the save, and a summary that changed meanwhile is kept. The check and the save are two calls, so an older summary can still land last; it brings its older marker, and the messages are read and folded again.
- **After the reply.** A tick (`runAgentTick`) runs the memory updates when its turns and deliveries are done, inside its 100-second deadline and before it answers. A slow or failed update delays, repeats or fails no message, and one that has no time left waits for the chat's next turn.
- **The log** has one line per event, `[appAgent] chat memory: {"event": …}`, with codes, counts and the job id only: `failed` (reason `cut_off`, `bad_json`, `timeout`, `ai_budget`, `save_refused` and so on), `retry`, `history_cut`, `backlog_left`, `newer_summary_kept`, `facts_trimmed`.

Proof: `memory.test.ts`, `memoryDatabase.test.ts` (real turns on the real functions, with forced overlaps), and `scripts/ai-lab/long-chat.mjs` (paid, made-up chats).
