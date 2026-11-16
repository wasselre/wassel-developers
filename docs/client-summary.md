# AI client summary (Kimi K3)

Owner decision, 2026-10-18. Before a follow-up, the rep reads one AI briefing of everything that happened with the client.

## Saved summaries, kept up to date

Migration `20261018230000`, worker route `api/client-summary-worker.ts`, Kimi helper `api/_lib/clientSummaryAi.ts`.

- **One summary per client** (`app_client_summaries`) with its **watermark** `covered_until`: the newest activity it includes — calls, WhatsApp on both numbers, bot taps, broadcasts, task results, appointments, visits, reservations, client stage/status changes (`client_summary_latest`; task creation, assignment and cancellation do not count).
- **A new task queues its client** (`zz_alk_client_summary_task` → `app_client_summary_queue`). Every minute, while the queue has due work, pg_cron (`app-client-summary-worker`) calls the worker with the vault secret `client_summary_worker_secret` (the same value as Vercel's `CLIENT_SUMMARY_WORKER_SECRET`). The worker claims up to 6 clients at a time:
  - **full** (no summary, «تحديث», or 10 updates since the last full one): the whole history (`app_client_summary_facts(client, null)`) → Kimi K3 without thinking;
  - **update** (activity after the watermark): the saved summary plus only the new items (`app_client_summary_facts(client, covered_until)`) → Kimi K3 **without thinking**, told to keep what is still true, revise what changed and refresh the next step;
  - **none**: the request is dropped.
  Failures retry after 1, 5, 15, 60 minutes, then every 6 hours (`last_error`).
- **Opening a task**: the card reads the saved summary at once (`app_client_summary(client, false)`), then checks for newer activity (`app_client_summary(client, true)`, about 1 s), which queues an update; the card follows the queue every 8 s and shows «يُحدَّث الملخص بآخر ما حدث…» until the new version lands, then «محدّث حتى …». «تحديث» asks for a full rewrite.
- **Backfill**: the migration queued every client with an open task (96 on 2026-10-18).

## The short format (2026-10-18)

The first summaries averaged ~850 characters (task logs with clock times, project prices and areas, employee and campaign names, lists of what was missing). The prompt (`api/_lib/clientSummaryAi.ts`) now asks for exactly three lines — **الوضع** (≤15 words), **آخر ما حدث** (≤20), **التالي** (≤12) — plus **انتبه** (≤12) only when a fact changes how to contact the client. Tested on the 5 longest: 190–350 characters, 4–7 s without thinking; with thinking the strict format took up to 105 s and once came back empty, so both modes run without thinking.

## Where it shows

- **Task page** (`FollowUpWorkspacePage`): «ملخص العميل» under the task header (`ClientContextCard`).
- **My Work WhatsApp popup** (`TaskChatModal` → `FollowupContextPanel`): the same card first, above the reason and the previous step.
- **Who sees it** (AI-10, migration `20261112500003_client_summary_permission.sql`): Sales `client_summary.view` «عرض ملخص العميل وطلب تحديثه» / "See the client summary and ask for a fresh one", listed with the client rows in Sales → Roles and seeded to every Sales role that held `clients.view` or `followups.view`, so the release changes no one's access. `app_client_summary`, `app_client_summary_refresh` and `/api/client-summary` refuse without it; the card then reads nothing and draws no summary, keeping only its history buttons (follow-ups, calls, WhatsApp), which follow their own access. A refusal the card meets later (42501) hides the summary part the same way, with no error.
- **What it spends when nobody may see it**: a new task queues its client's background summary only while at least one active person holds `client_summary.view` through a Sales role (a membership's role or the workspace's default role; `app_private.client_summary_has_readers()`). System owners are not counted there: when an owner opens the card, the read itself queues a summary that is missing or stale. Taking the key off every role therefore stops the background spending; the feature's spending is otherwise controlled in AI use.

## What it reads

`app_client_summary_facts` (service role, in the worker):

- client name, stage, status, preferences, lost reason;
- tasks (type, status, result, notes, cancel reason, rep) — in a full summary also the open ones;
- appointments, visits, reservations, and client/appointment/reservation changes;
- calls from `call_logs` (Maqsam): direction, status, length, agent, sentiment, Maqsam's summary and transcript;
- WhatsApp on the sales number (`chat_messages` of the client's chats);

`fitFacts` keeps the facts under 55,000 characters: old call transcripts go first (summaries stay), then the oldest messages of the longer WhatsApp history, then old bot taps and tasks.

The on-demand route `/api/client-summary` (facts sent by the caller, Kimi K3 without thinking) stays for callers that hold their facts.

## Provider and switches

- **Moonshot Kimi K3** (`kimi-k3`, `https://api.moonshot.ai/v1/chat/completions`), key `KIMI_API_KEY`. Usage is recorded as provider `moonshot` (call sites `api/client-summary`, `api/client-summary-worker`, operations `full` / `update`).
- Capability: `src/lib/isolation/clientSummary.ts`. Both routes are allowed by `apiPathEnabled`; the server may make only that one POST, and only while `APP_CLIENT_SUMMARY_ENABLED=true`.
- The model gets only the facts, must not invent anything, and quotes short or unclear notes as written.
- Timing (2026-10-18): about 5–10 s per summary (full or update), without thinking.
- **Claude Haiku 5.5 option (Sales V1 S5, off):** `clientSummaryCapability.provider` `'anthropic'` sends the same prompts to `claude-haiku-5-5` (effort low; medium for a full summary) through the metered `trackedAnthropic` client, feature `client_summary`, key `APP_ANTHROPIC_API_KEY`; the egress gate then allows only `POST https://api.anthropic.com/v1/messages`. A reply cut off at `max_tokens` is an error, never a half summary. It stays on Kimi until `node scripts/ai-compare/client-summary.mjs --live --yes-spend` (owner's approval; dry run by default) shows it as good and no dearer; the switch is a one-word code change.

Checks: `src/lib/isolation/clientSummary.test.ts`, `api/_lib/__tests__/clientSummaryHaiku.test.ts`, `src/lib/clientSummary/timelineFacts.test.ts`; the queue cycle was checked on production in a rolled-back transaction (11 checks).
