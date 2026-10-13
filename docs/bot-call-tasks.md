# Call tasks from the WhatsApp bot

Owner decision, 13 October 2026 (plan: `reviews/broadcast-call-flow/flow-ar.pdf` in the coordination folder).
Migration `20261013140000_alkhoyool_bot_call_tasks.sql`, route `/api/manychat-call-request`,
Settings → Workspaces → Sales → **Bot call tasks** (مهام الاتصال من البوت), broadcast page → **Follow-up** (المتابعة).

## What it does

A client who shows clear intent in the ManyChat bot gets a call task at once:

| The client… | In the app |
|---|---|
| taps «بيانات المشروع» only | nothing (interest level only, as before) |
| opens the project's location link | call task «فتح موقع المشروع» |
| registers interest (name + phone) | call task «سجّل اهتمامه»; the call goes to the number they wrote |
| taps «حجز موعد» | call task «طلب حجز موعد» |
| taps «التحدث مع المبيعات» | WhatsApp reply task (unchanged, `docs/manychat-signals.md`) |
| is tagged «طلب اتصال» by a salesperson in Live Chat | call task «طلب اتصال من الموظف» |

- **Due and owner:** the "new leads first call" service rule (5 minutes inside its hours; outside them, when the shift next opens). The task goes to whoever holds `new_lead_calls`, the client's owner first, with a "call now" notification and phone push.
- **One call task per client:** an open call task of any call type is brought forward. Its badge shows the strongest reason: visit > registered > staff request > location. The task keeps the list of what the client did (`bot_call_events`).
- **Not again:** no task when the client had an answered call in the last 24 hours (configurable, 0 to 168) or has an upcoming appointment. A salesperson's «طلب اتصال» always creates one.
- **New number:** the client is created from the WhatsApp number, as Level Zero does. Their first call becomes the call task.
- **Registration:** the name replaces only an automatic name. A different phone is saved as Other phone and shown on the task header ("Call the registered number").
- **Broadcast:** if the client was in a broadcast tagged in the 8 days before, the task carries `broadcast_id`. The broadcast's Follow-up tab lists each recipient's bot actions and their call and reply tasks, with person, status, due time and result.
- **Switches:** everything is off until a Sales manager turns it on, per event. It also follows Level Zero's capture switch.

## Test numbers never get tasks (migration `20261013230000`)

Staff test the bot and the phones from their own numbers. Settings → Sales → Bot call tasks → **أرقام الاختبار** lists them (seeded with Abdulrahman's 0554107812 and 0583947511).

- **Born cancelled:** a follow-up task for a client on a listed number (phone or other phone), or a task carrying that phone, is created with `cancel_reason: test_number`. It is unassigned, so no queue, push or in-app notification. The source does not matter: the bot, calls, WhatsApp requests, call results, or by hand. Trigger: `zzzz_alk_task_exclusion` (BEFORE INSERT OR UPDATE on `records`).
- **No reopening:** reopening such a task by hand keeps it cancelled.
- **Bot log:** the bot's requests are logged as «رقم اختبار — لا مهام له» (`test_number`).
- **Adding and removing:** adding a number cancels its open tasks. Removing it lets tasks be created again.
- **Unchanged:** the client and its ManyChat history are still recorded. Level Zero reply tracking (obligations) is not affected.

## How events arrive

1. **ManyChat's External Request** (seconds) posts to `https://alkhoyool-os.vercel.app/api/manychat-call-request`:
   ```json
   { "event": "location", "contact_id": "{{user_id}}", "project_id": "<project uuid, optional>" }
   ```
   `event` is `location`, `register_interest`, `visit_request` or `call_request`.
   - **No secret.** The route reads that contact from ManyChat's API (`GET /fb/subscriber/getInfo`, its tags and fields). The database acts only when ManyChat shows the tag or field behind the event, so a forged request cannot create a task:
     - **location:** a tag mapped as *location*.
     - **visit_request:** a field or tag mapped as *visit_request*.
     - **register_interest:** a *register_interest* tag or the registration phone field.
     - **call_request:** the tag ID set in Bot call tasks.
   - **Limits:** while switched off nothing is read from ManyChat. Above 120 requests a minute, requests are refused.
2. **The ManyChat sync (backup):** mapped *location*, *visit_request*, *register_interest* and *registration_phone* signal events reach the same function, usually 10 to 20 minutes later. Events older than 12 hours never create tasks, so backfills and later mapping saves stay quiet.

The same event for the same contact within 30 minutes counts once. Every request and its result is listed in Bot call tasks.

## ManyChat setup (done in ManyChat, after release)

Each place gets an **External Request** action: method POST, URL as above, header `Content-Type: application/json`, and the body with the event. Sama's project ID is `03254032-0754-4d2b-9739-d1a121eba74e`.

1. **Project Info flow, location link:** the URL button's click action (which already adds «ضغط موقع المشروع») sends `location`.
2. **Project Info flow, end of «لتسجيل اهتمامك»:** after the Google Sheets step, send `register_interest` with the project ID.
3. **Booking flow** (`content20260702081811_378495`, opened by «حجز موعد زيارة»): first step, send `visit_request` with the project ID.
4. **«طلب اتصال» tag:**
   - Create the tag.
   - Add a Rule: *Tag «طلب اتصال» applied* → External Request `call_request` → remove the tag (so it can be used again).
   - Enter the tag's ID in Bot call tasks.
   - Salespeople add the tag in Live Chat. Do not use "send flow from Live Chat": the app counts that as a staff reply.

## Checks

- `node scripts/test-bot-call-tasks-database.mjs`: 14 PGlite checks on the real migration chain.
- `npx vitest run api/_lib/manychatTags src/lib/isolation/manychatTags.test.ts`
- Previews: `/bot-calls-preview.html` and `/broadcasts-preview.html` → open a broadcast → Follow-up. Synthetic data.
