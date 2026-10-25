# «تجاهل» clients are never counted

Owner rule, 20 October 2026: a client whose ManyChat contact carries the «تجاهل» tag (not qualified) is never counted in any dashboard. On 20 October 534 clients carried it. When the tag is removed in ManyChat (`alk_manychat_ignored.removed_at`), the client counts again.

The client is left out completely: their tasks, calls, messages, bot taps, appointments, visits and reservations don't count either.

## Where the test is

| Dashboard | Where | Migration |
|---|---|---|
| Every dashboard card (the client group) | `alkhoyool_private.dashboard_group` | `20261020150000` |
| Paid ads | `alk_marketing_ads` | `20261020150000` |
| «الأهم» key numbers | `alk_key_numbers`, `alk_interested_clients` | `20261020150000` |
| «ملخص اليوم»: now | `alk_home_now`: overdue, waiting, missed calls, no task, hot, visits today and tomorrow | `20261020180000` |
| «ملخص اليوم»: today / the week | `alk_home_period`, `home_metrics`: reached, booked, visits, reserved; the team's done, due, overdue, calls and bookings; project interest, bookings, visits and reservations | `20261020180000` |
| WhatsApp report (الرقم الموحد) and its evidence lists | `whatsapp_insight_messages`, `whatsapp_contact_origins` (ManyChat contacts) | `20261020180000` |
| Calls report | in the browser: `withoutIgnoredCalls` (`src/pages/Sales/dashboard/loadCalls.ts`), by phone | — |
| Sales results report | in the browser: `SalesReports.tsx`, by client id | — |

New clients and where they came from (`new_clients`, «المصادر») come from `dashboard_group`, so they were already covered.

## The pieces

- `alkhoyool_private.dashboard_ignored(client)`: the test for one client (no client: not ignored).
- `alkhoyool_private.dashboard_ignored_clients()`: the same test as a set. Large sets use `x NOT IN (SELECT … dashboard_ignored_clients())`, hashed once per query. Postgres never inlines a SQL function that has a subquery, so the one-client test costs about 20 µs a row: +0.25 s for «ملخص اليوم» over 11,640 clients.
- `alkhoyool_private.dashboard_ignored_contacts()`: the ignored ManyChat contacts, for administrators and Sales members only (the WhatsApp report runs as the caller, who can't read `alk_manychat_ignored`). Bot taps (`alk_manychat_signal_events`) are tested by contact too, because a tap may have no client.
- `alkhoyool_private.dashboard_ignored_phones()`: their phones as 966XXXXXXXXX: the ManyChat contact's phone and WhatsApp id, the matched phone, and the linked client's two phones. It normalizes like `public.ksa_phone_canon`, but inline: the function took 0.54 s for the 2,700 values, inline 35 ms.
- `public.alk_dashboard_ignored()`: `{ clients, phones }` for Sales members and administrators. The browser reads it once and shares it for 5 minutes (`src/lib/sales/ignoredClients.ts`), from the read replica (`READ_ONLY_RPCS`). If it can't be read, the calls and sales results reports show their error instead of counting everyone.

The calls report drops a call when any of its customer phone fields (`maqsam_caller`, `maqsam_callee`, `customer_phone`) is an ignored phone. A person's calls in «ملخص اليوم» (`call_logs`) are tested by `contact_phone`.

## Measured on 20 October (live, rolled back, warm)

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

Timing: `alk_home_now` 0.19 s (0.21 before), the week 2.5 s (2.4–3.4 before), the 30-day WhatsApp report 0.37 s (0.4–0.7 before), `alk_dashboard_ignored` 36 ms.

## Releasing alongside the shift-based late rule

`20261020130000` (the shift-based late rule) rewrites `alk_home_now` and `alk_home_period` whole. `20261020180000` patches those functions as they are when it runs, and every anchor it uses is in both versions (checked locally with both). Release `20261020130000` first. If it is applied after `20261020180000`, run `20261020180000` once more: each patch is skipped where the test is already there.

Checks: `node scripts/dashboards/database-checks.mjs` (synthetic data; the WhatsApp part needs its tables and was checked live).
