# Left out of every dashboard: «تجاهل» clients and test numbers

Two owner rules, one test:
- **«تجاهل» (20 October 2026):** a client whose ManyChat contact carries the «تجاهل» tag (not qualified) is never counted in any dashboard. On 20 October 534 clients carried it. When the tag is removed in ManyChat (`alk_manychat_ignored.removed_at`), the client counts again.
- **Test numbers (25 October 2026):** the numbers in Settings → Sales → «مهام الاتصال من البوت» (`alk_task_exclusions`) are never counted either. These are staff who test the bot and the phones from their own numbers. The list already kept their tasks and ad leads out (`docs/bot-call-tasks.md`). In the 7 days to 25 October, 10 of the 12 inbound calls in «الأهم» were test calls. On 25 October the list was Abdulrahman's 0554107812 and 0583947511, plus 0500882373 «الخيول العربية» (added that day at the owner's request). Removing a number counts it again everywhere.

The client is left out completely: their tasks, calls, messages, bot taps, appointments, visits and reservations don't count either.

## Where the test is

| Dashboard | Where | Migration |
|---|---|---|
| Every dashboard card (the client group) | `alkhoyool_private.dashboard_group` | `20261020150000` |
| Paid ads | `alk_marketing_ads` (ad leads on a test number were already left out: `outcome = 'test_number'`) | `20261020150000` |
| «الأهم» key numbers and the records behind them | `alk_key_numbers`, `alk_key_drill`, `alk_interested_clients`; calls and conversations also by their own phone | `20261020150000`, `20261020190000`, `20261025120000` |
| «ملخص اليوم»: now | `alk_home_now`: overdue, waiting, missed calls, no task, hot, visits today and tomorrow | `20261025100000` |
| «ملخص اليوم»: today / the week | `alk_home_period`, `home_metrics`: reached, booked, visits, reserved; the team's done, due, overdue, calls and bookings; project interest, bookings, visits and reservations | `20261025100000` |
| WhatsApp report (الرقم الموحد) and its evidence lists | `whatsapp_insight_messages`, `whatsapp_contact_origins` (ManyChat contacts) | `20261025100000` |
| Calls report | in the browser: `withoutIgnoredCalls` (`src/pages/Sales/dashboard/loadCalls.ts`), by phone | — |
| Sales results report | in the browser: `SalesReports.tsx`, by client id | — |

New clients and where they came from (`new_clients`, «المصادر») come from `dashboard_group`, so they were already covered.

Not covered: «آخر البثوث» shows ManyChat's own delivered / read / responded totals per broadcast. ManyChat counts those, not the app.

## The pieces

- `alkhoyool_private.dashboard_ignored(client)`: the test for one client (no client: not ignored). True when the client is tagged «تجاهل» or is a test client.
- `alkhoyool_private.dashboard_test_clients()`: test clients, the clients whose phone number is listed. It is found through the phone index (`alk_records_model_phone_canon`). A ManyChat contact is linked to a client by that client's phone, so the contact's WhatsApp number is the same number. The other phone is not looked at: on 25 October 5 of 11,689 clients had one and none was listed, and reading it means reading every client.
- `alkhoyool_private.dashboard_test_contacts()`: test contacts. Their WhatsApp number is listed, also when no client has it, or they are linked to a test client.
- `alkhoyool_private.dashboard_ignored_clients()`: the same test as a set. Large sets use `x NOT IN (SELECT … dashboard_ignored_clients())`, hashed once per query. Postgres never inlines a SQL function that has a subquery, so the one-client test costs about 20 µs a row: +0.25 s for «ملخص اليوم» over 11,640 clients.
- `alkhoyool_private.dashboard_ignored_contacts()`: the ignored ManyChat contacts («تجاهل» and test), for administrators and Sales members only. The WhatsApp report runs as the caller, who can't read `alk_manychat_ignored`. Bot taps (`alk_manychat_signal_events`) are tested by contact too, because a tap may have no client.
- `alkhoyool_private.dashboard_ignored_phones()`: their phones as 966XXXXXXXXX:
  - for «تجاهل»: the ManyChat contact's phone and WhatsApp id, the matched phone, and the linked client's two phones;
  - for test numbers: the listed numbers and the test clients' two phones.
- `alkhoyool_private.phone_key(text)`: a phone as 966XXXXXXXXX, exactly as `public.ksa_phone_canon` gives it. It was checked against all 62,752 phone values in the database on 25 October. It is one expression without a search_path of its own, so Postgres inlines it. `ksa_phone_canon` costs about 0.2 ms a call: 0.54 s for 2,700 values.
- `public.alk_dashboard_ignored()`: `{ clients, phones }` for Sales members and administrators. The browser reads it once and shares it for 5 minutes (`src/lib/sales/ignoredClients.ts`), from the read replica (`READ_ONLY_RPCS`). If it can't be read, the calls and sales results reports show their error instead of counting everyone.

The calls report drops a call when any of its customer phone fields (`maqsam_caller`, `maqsam_callee`, `customer_phone`) is an ignored phone. «الأهم» tests a call's `customer_phone` and a conversation's `customer_phone` the same way, so calls and chats with no client are left out too. A person's calls in «ملخص اليوم» (`call_logs`) are tested by `contact_phone`.

## Speed (migration `20261025110000`)

Before, the dashboard cards, «الأهم», interested clients and paid ads tested each row with `NOT dashboard_ignored(x)`, about 20 µs a row. Every card goes through `dashboard_group` over all clients. Now they use the set: `x NOT IN (SELECT … dashboard_ignored_clients())`. The numbers don't change.

«الأهم» reads the ignored phones once per call (`ig_phones`).

## Measured on 25 October (live, as the owner, rolled back)

The three migrations together, with 0500882373 on the list. The home page numbers below change for both rules; «الأهم» already left out «تجاهل», so its changes are the test numbers.

| | Before | After |
|---|---|---|
| «الأهم»: inbound calls in working hours, 7 days | 12 (4 answered) | 2 (2 answered) |
| «الأهم»: tasks due / done, 7 days | 398 / 383 | 397 / 382 |
| «الأهم»: WhatsApp conversations, 30 days (list) | 93 | 91 |
| «ملخص اليوم»: wrote or tapped, no task (now) | 10 | 8 |
| «ملخص اليوم»: reached, 7 days | 199 | 196 |
| «ملخص اليوم»: new clients, 7 days | 77 | 76 |
| «ملخص اليوم»: the team's tasks done / calls, 7 days | 406 / 5 | 404 / 2 |
| «ملخص اليوم»: project interest, 7 days | 304 | 299 |
| Active clients, 30 days (a card) | 1,066 | 1,064 |

Timing, best of two:

| | Before | After |
|---|---|---|
| `alk_key_numbers`, 7 days | 404 ms | 428 ms |
| `alk_key_numbers`, 90 days | 561 ms | 584 ms |
| `alk_key_drill` (calls) | 40 ms | 104 ms |
| `alk_home_now` | 358 ms | 399 ms |
| `alk_home_period('week')` | 2.2–3.6 s | 2.2 s |
| A card over active clients, 30 days | 1.50 s | 1.25 s |
| WhatsApp report, 30 days | 498 ms | 468 ms |
| `alk_dashboard_ignored` | — | 43 ms (542 clients, 543 phones) |

The sets: `dashboard_ignored_clients` 3 ms, `dashboard_ignored_phones` 36 ms, `dashboard_ignored_contacts` 8 ms. The one-client test over every appointment, visit and reservation takes 41 ms.

## Measured on 20 October («تجاهل» only, live, rolled back, warm)

| | Before | After |
|---|---|---|
| Waiting for a reply (now) | 37 | 32 |
| No task (now) | 82 | 80 |
| Hot (now) | 31 | 30 |
| Reached, last 7 days | 172 | 166 |
| Tasks done, last 7 days (team) | 361 | 352 |
| Project interest, last 7 days | 340 | 332 |
| WhatsApp: clients who wrote, last 30 days | 732 | 697 |
| WhatsApp: asked for sales / answered | 56 / 50 | 50 / 45 |

## Release

Written on 20 October as `20261020180000` and `20261020200000`; released on 25 October as `20261025100000`, `20261025110000` and `20261025120000`, after the shift-based late rule (`20261020200000`). Each migration patches the functions as they are when it runs, and each patch is skipped where its test is already there. So if a later migration rewrites one of these functions whole, run the three files again in order.

Checks:
- `node scripts/dashboards/database-checks.mjs` (synthetic data). The WhatsApp report's part and «الأهم» need their tables and were checked live.
- `npx vitest run src/lib/sales src/pages/Sales/dashboard`.
