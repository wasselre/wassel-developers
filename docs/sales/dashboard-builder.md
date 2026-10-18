# Dashboards each manager builds, on a traceable client timeline

Owner request, 15 October 2026: different managers want to follow different things, every record should be traceable, and any of it should be possible to put on a dashboard. Built in three layers.

## 1. Change history (migration `20261016090000`)

Until now, clients, tasks, appointments, visits, reservations and calls were edited in place: only the latest state was kept. A client was changed up to 41 times and a task 17, with no trace. `audit_log` held 4 rows (user accounts), and `activity_log` held mostly sign-ins.

From this migration on, every create, change and delete of those records is kept in `alk_record_history`. Each entry has:
- the record and its client;
- which fields changed, with only those fields' values before and after;
- who did it (`actor_user_id`, empty = the system);
- when, to the millisecond.

- **Which records:** set in `alk_history_models`. Clients, follow-ups, appointments, visits, reservations and phone calls are tracked.
- **Skipped fields:** fields that triggers recompute on every touch are not kept. For example `last_activity_at` and the next-action fields on clients, and the AI summaries and payloads on calls.
- **Safety:** the trigger (`zz_alk_record_history`, AFTER each row) never blocks a save; any error in it is swallowed. A tested fault left the save intact.
- **Who sees it:** `alk_record_history_for(record)` returns a record's history only to someone who may see that client (`alkhoyool_private.can_see_client`, the sales list rule).
- **Not recoverable:** changes before this migration. The app never stored them.

## 2. Client timeline (migration `20261016100000`)

`alk_client_timeline(client)` lists everything that happened to a client, newest first, with who did it and the record it came from. `alkhoyool_private.timeline_events(clients[], from, to)` is the same for a group. The timeline reads the sources directly; nothing is copied.

| Event | Source | Who |
|---|---|---|
| `client_created` | the client record (imported or not, creation source) | creator |
| `whatsapp_in` / `whatsapp_out` / `whatsapp_staff` | ManyChat copy (`alkhoyool_manychat_items`) through the client links | staff name on Live Chat messages |
| `bot_signal` | `alk_manychat_signal_events` (button taps, tags, fields with a meaning) | — |
| `broadcast` | `alk_broadcast_recipients` (when the tag was added) | who created the broadcast |
| `call_in` / `call_out` | Maqsam calls (`phone_calls`); connected = `status = 'completed'` | agent |
| `task_created` / `task_done` / `task_cancelled` | follow-ups (type, result, reason, automatic or by a person) | creator / who completed |
| `task_assigned` | `alk_sales_allocations` | the person given the task |
| `appointment` / `visit` / `reservation` | their records | creator |
| `change` | the change history, fields listed in `alk_timeline_fields`: stage, status, owner, project, lost reason, task reschedules and reassignments, appointment and reservation status | who changed it |

For more than 500 clients, WhatsApp is read by time instead of contact by contact. A check confirms both paths give the same events.

**Measured on 15 October (rolled back):** every client over the last 7 days took 1.8 s, giving 3,645 broadcast tags, 770 inbound messages, 469 tasks, plus calls and bookings.

**Known gaps:**
- Calls before 11 October are mostly not linked to clients (21 of 1,162).
- Fixed 18 October (migration `20261018150000`): records imported on 8 October were dated by the import day, so 82 old appointments, 274 old visits and 2,506 old tasks counted as booked, visited and created in any period that included it. Imported records are now dated by when they happened: tasks by their due time (and their assignment with them), appointments by the appointment date, visits by the visit time. An imported client shows as «استيراد العميل» (`client_imported`), not as added. An imported record with no date (20 visits) is in no period. Over the 30 days to 18 October this took the pipeline from 1,811 active clients, 75 booked and 278 visited to 594, 11 and 8.
- There is no Meta ad data in the app.

## 3. Dashboards (migration `20261016110000`, Sales → Dashboard → **My dashboards**)

A dashboard is a named list of cards (`alk_dashboards`). It is private by default; its owner can share it with the team. Only the owner edits it; others can duplicate cards. Each card makes four choices:

1. **Which clients** (`alkhoyool_private.dashboard_group`):
   - **All clients:** activity in the period.
   - **New arrivals:** first contact in the period: first WhatsApp message ever, first inbound call, or a client added in the app (not imported). Imported clients are never "new" because of their import date.
   - **Broadcasts:** recipients of the chosen broadcasts, from when their tag was added.
   - **ManyChat campaigns:** clients who tapped, from their first tap.
   - Optional: only clients of certain owners.
2. **When:** last 7, 30 or 90 days, or dates. A client's activity counts from the moment they joined the group.
3. **What:**
   - clients;
   - what happened (timeline events);
   - tasks created, by status (open, done, cancelled, overdue = open past its due time), type, result, person, day or week;
   - task results;
   - a funnel;
   - the journey;
   - a report: taps, tasks and results (below).
4. **Show as:** a number, bars, over time, a funnel, a journey tree, a table, or a report.

**The funnel's steps:** the card's clients (named after the group, e.g. «العملاء النشطون في الفترة»), we contacted, reached, interested, booked, visited, reserved. Each step counts clients who did it at least once. Clients do not always pass through them in order, so the funnel shows counts, not a path:
- **We contacted:** a staff WhatsApp message, an outbound call, or a task done.
- **Reached:** a connected call, or a task result other than no answer.
- **Interested:** the result interested or booked, or a bot interest or visit request.

The journey is the client group, then the task types created for them, then what happened to each type (open, cancelled, done with each result), plus clients with no task.

**The client list's columns:** stage and owner are the client's now. The time column says what it means for the group: «أول تواصل» (new arrivals), «وصله البث» (broadcasts), «أول ضغطة» (campaigns), «أول نشاط» (clients active in the period). It is hidden for every client, where it would only be the period start. «كم مرة» shows how many of the row's items (tasks, events) a client has, and is hidden when that is always one.

Every number opens the clients behind it, 10 per page with pages for the rest (most active first, then by name; migration `20261016130000`), showing stage, owner and since when, and each client opens their timeline. Every page is counted for the same period as the card. **Who sees which clients:** for now everyone in the Sales team, and administrators, sees every client on dashboards and can open any client's timeline (owner decision 18 October 2026; migration `20261018100000`, switch `alkhoyool_private.dashboards_show_all()`). Client pages, lists, tasks and change history keep their own access rules. With the switch off, people count only clients they may see: managers who read all clients see everyone, and others see their own.

**The report** (migration `20261016140000`, owner request 15 October): for a group, usually a broadcast's recipients, every client with:
- **what they tapped** in the bot after joining the group. Taps are grouped by what the button means (project details, location, talk to sales, book a visit, registered interest, maintenance); the exact ManyChat label and time show on each tap. Campaign labels (`meaning = campaign`) are not taps.
- **the tasks created for them** in the app since then;
- **how each task ended:** open, overdue, cancelled, or done with its result.

The summary on top counts clients per button, who got a task, who tapped but got no task, and task results (tasks · clients). Each line filters the client list below it, 10 per page with the most active clients first.

Measured live on all 18 broadcasts (3,645 clients), as a manager, rolled back: 1.4 s for the summary and for each page. 361 tapped a button, 213 got a task, and 175 tapped but got no task.

**Standard dashboards** (owner request, 18 October 2026; defined in `src/lib/dashboards/templates.ts`). Everyone in the Sales team, and administrators, sees them at the top of «لوحاتي» without creating anything. They are read-only; **Copy to my dashboards** makes a personal copy to change. Everyone sees all clients for now (see **Who sees which clients**).

| Dashboard | Group and period | Cards |
|---|---|---|
| متابعة العملاء الجدد | new arrivals, 7 days | per day; their tasks by status; results; taps, tasks and results; journey |
| تقرير البث | every broadcast in the last 30 days | taps, tasks and results; funnel; task results |
| نتائج الحملات | every ManyChat campaign tapped in the last 30 days | funnel; taps, tasks and results; task results |
| أداء الفريق | all clients, 7 days | tasks by person; results by person; tasks by status; tasks per day; what happened |
| مسار المبيعات | clients active in the last 30 days | funnel; by stage; by owner; task results |

They stay current without edits because of three group options (migration `20261018090000`):
- **broadcasts, every broadcast in the period** (`in_period`): broadcasts tagged in the card's period.
- **campaigns, every campaign in the period** (`in_period`): campaigns tapped in the period.
- **all clients, active only** (`active`): clients someone did something with in the period: a message from them or the team, a bot tap, a call, a task created or done, a booking or visit, or a client added in the app. Imports, broadcasts, bot messages and field changes alone do not count. On 18 October that was 1,811 of 11,611 clients over 30 days.

**Cards load one at a time.** A card over every client takes about 3.5 s of database work. Measured 18 October as a manager (rolled back): two such cards at once took 4.8 s each, and three or four at once all passed the 8-second limit. So a dashboard fills card by card (`oneAtATime` in `client.ts`), and a card that is no longer on screen is skipped. Every standard card loads in 0.7 to 3.5 s on its own.

**Measured live on 15 October, as a signed-in manager (rolled back):**

| Card | Time | Result |
|---|---|---|
| All clients, 7 days, by stage | 2.0 s | |
| New arrivals, 7 days | 0.7 s | 94 clients |
| Their tasks | 0.7 s | 62 cancelled, 29 done, 9 overdue, 3 open |
| Samma-General.2 funnel | 1.2 s | 224 → contacted 51 → reached 41 → interested 32 → booked 3 |
| Every event, 30 days | 3.1 s | 28,807 events |

**Large groups (migration `20261016120000`):** a funnel on all 18 broadcasts (3,645 clients) hit the 8-second limit, and the journey took 8.7 s. Both checked each client's events one client at a time. They now group the events once per client, with the same results. Measured as a manager on 15 October (rolled back): funnel 1.6 s, journey 1.6 s, tasks 1.6 s.

## Checks

- `node scripts/dashboards/database-checks.mjs`: 10 PGlite checks. History capture, actor and no-blocking; access; the timeline's sources and order; the large-group path; dashboard ownership and sharing; access scope on cards; new arrivals by first contact; tasks, results, funnel and journey from each client's start; campaigns; pickers.
- `npx vitest run src/lib/dashboards`
- Preview: `/dashboards-preview.html` (synthetic data, Arabic/English, phone width).
