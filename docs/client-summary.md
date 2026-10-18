# AI client summary (Kimi K3)

Owner decision, 2026-10-18. Before a follow-up, the rep reads one AI briefing of everything that happened with the client.

## Where it shows

- **Task page** (`FollowUpWorkspacePage`): «ملخص العميل» under the task header (`ClientContextCard`).
- **My Work WhatsApp popup** (`TaskChatModal` → `FollowupContextPanel`): the same card first, above the reason and the previous step.

It is generated when the card opens, kept for 5 minutes in the browser, and «إعادة توليد الملخص» regenerates it.

## What it reads

`gatherClientFacts` (`src/lib/clientSummary/client.ts`), under the rep's own access:

- client stage, status, preferences;
- tasks (type, result, notes, rep), appointments, visits;
- calls from `call_logs` (Maqsam): direction, sentiment, Maqsam's summary and transcript;
- WhatsApp on the sales number (`chat_messages` of the client's chats);
- the unified number (ManyChat) from `alk_client_timeline` (`timelineFacts.ts`): messages (client, bot, staff), the bot buttons the client tapped, the broadcasts they received.

`fitFacts` keeps the facts under 55,000 characters: old call transcripts go first (summaries stay), then the oldest messages of the longer WhatsApp history, then old bot taps and tasks.

## Provider and switch

- `/api/client-summary` (edge, `syd1`) sends the facts and the fixed instructions to **Moonshot Kimi K3** (`kimi-k3`, `https://api.moonshot.ai/v1/chat/completions`) and returns the briefing. Usage is recorded as provider `moonshot`.
- Capability: `src/lib/isolation/clientSummary.ts`. The route is allowed by `apiPathEnabled`; the server may make only that one POST, and only while `ALKHOYOOL_CLIENT_SUMMARY_ENABLED=true`. The key is the server variable `KIMI_API_KEY`.
- The model gets only the facts and must not invent anything; a missing source is listed as unavailable.
- Kimi K3 reasons before answering: a briefing takes about 30 seconds (synthetic test 2026-10-18: ~2,100 tokens).

## Going live

Set `KIMI_API_KEY` and `ALKHOYOOL_CLIENT_SUMMARY_ENABLED=true` in the Vercel production environment, then deploy. Without them the card shows «تعذّر توليد الملخص».

Checks: `src/lib/isolation/clientSummary.test.ts`, `src/lib/clientSummary/timelineFacts.test.ts`.
