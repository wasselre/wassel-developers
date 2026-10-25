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
   - tasks created, by status (open, done, cancelled, overdue = open and its shift has ended, see home-page.md), type, result, person, day or week;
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

**Never in a card:** clients tagged «تجاهل» in ManyChat, and test numbers (Settings → Sales → «مهام الاتصال من البوت»). See [ignored-clients.md](ignored-clients.md).

**The report** (migration `20261016140000`, owner request 15 October): for a group, usually a broadcast's recipients, every client with:
- **what they tapped** in the bot after joining the group. Taps are grouped by what the button means (project details, location, talk to sales, book a visit, registered interest, maintenance); the exact ManyChat label and time show on each tap. Campaign labels (`meaning = campaign`) are not taps.
- **the tasks created for them** in the app since then;
- **how each task ended:** open, overdue, cancelled, or done with its result.

The summary on top counts clients per button, who got a task, who tapped but got no task, and task results (tasks · clients). Each line filters the client list below it, 10 per page with the most active clients first.

Measured live on all 18 broadcasts (3,645 clients), as a manager, rolled back: 1.4 s for the summary and for each page. 361 tapped a button, 213 got a task, and 175 tapped but got no task.

**The dashboard page as tabs** (owner request, 18 October 2026; migration `20261019090000`). Since 20 October the tabs are the home page; Sales → «لوحة المؤشرات» was removed and its link opens the home page. «ملخص اليوم», the control room from `docs/sales/home-page.md`, is the first المبيعات dashboard. There are five tabs: لوحاتي، المبيعات، البث، التسويق، خدمة العملاء. A tab shows all of its dashboards at once, most important first; there is no clicking into a dashboard to open it. The ready-made dashboards are defined in `src/lib/dashboards/catalog.ts`. Each is either builder cards, counted for the tab's period (اليوم، ٧، ٣٠ أو ٩٠ يوماً، or «تواريخ…»: exact days, both included, at most 400 days; added 20 October), or one of the app's existing reports, which keep their own filters.

| Tab | Dashboards, most important first |
|---|---|
| المبيعات | ملخص اليوم; مسار المبيعات; متابعة العملاء الجدد; أداء الفريق; نتائج المبيعات وتقدم العملاء (the existing sales report) |
| البث | تقرير البث; مسار تحويل البث; آخر البثوث (ManyChat delivered, read, responded) |
| التسويق | الحملات الإعلانية; كل إعلان; مسار عملاء الإعلانات; الإعلانات يوماً بيوم; نتائج حملات ManyChat; تحليلات مساحة التسويق; نبض المنصات |
| خدمة العملاء | ينتظر رداً (WhatsApp unanswered over an hour, missed calls not returned); المكالمات; واتساب (the existing reports) |

**Paid ads in the التسويق tab** (owner request, 20 October 2026; migration `20261020120000`). `alk_marketing_ads(from, to)` joins two sources:
- Meta's numbers, imported every 15 minutes by Meta ID (`alk_meta_insights_daily`, `alk_meta_objects`);
- the people each ad brought into the app (`alk_ad_leads`).

What the blocks show:
- **الحملات الإعلانية:** spend, impressions and link clicks; WhatsApp conversations (Meta's count) and their cost; leads in the app and their cost; bookings and visits. Each figure is compared with the same number of days just before, and each campaign gets a row.
- **كل إعلان:** every ad with its spend, CTR, conversations, cost per conversation, leads, cost per lead and bookings. The lowest cost per lead is shown in green; an ad that spent 20 or more with no conversation and no lead is shown in amber.
- **مسار عملاء الإعلانات:** builder cards on the «ads» group for the period: the funnel with Meta's cost per step, then taps, tasks and results.
- **الإعلانات يوماً بيوم:** spend, conversations and leads for each day.

Days are the ad account's days. A lead is someone the app recorded from an ad's ManyChat tag, so an ad whose tag isn't linked shows Meta's numbers but no leads. Anyone in Sales or Marketing, and administrators, can read these.

On 20 October, «Samma - IG1» over the last 7 days showed 414 SAR spent, 5,609 impressions, 47 link clicks, 15 WhatsApp conversations, 10 leads in the app (8 of them new clients) and 1 booking.

**«لوحاتي»** is each person's own list (`alk_dashboard_pins`), and it starts empty:
- **Adding:** «أضف إلى لوحاتي» on any dashboard adds it; a dashboard someone builds is added to theirs. Dashboards people had already built were added to their owners' lists by the migration.
- **On the page:** items show open, in the person's order, with move up, move down and remove.
- **Adding back:** the dashboards you built or that the team shares, but that aren't in your list, are listed underneath to add back.
- **Deleting:** a deleted dashboard leaves everyone's list.

**Who sees which report:**
- آخر البثوث: only people who can manage broadcasts.
- The marketing summaries: only people with marketing access.

The earlier standard dashboards are now the المبيعات, البث and التسويق dashboards.

They stay current without edits because of three group options (migration `20261018090000`):
- **broadcasts, every broadcast in the period** (`in_period`): broadcasts tagged in the card's period.
- **campaigns, every campaign in the period** (`in_period`): campaigns tapped in the period.
- **all clients, active only** (`active`): clients someone did something with in the period: a message from them or the team, a bot tap, a call, a task created or done, a booking or visit, or a client added in the app. Imports, broadcasts, bot messages and field changes alone do not count. On 18 October that was 1,811 of 11,611 clients over 30 days.

**Cards load three at a time** (`fewAtATime` in `client.ts`); a waiting card that is no longer on screen is skipped. Until migration `20261018180000` a card over every client took 2–3.5 s of database work, and three at once took 5–7 s each, close to the 8-second limit, so cards loaded one at a time.

**Cheaper events for large groups (migration `20261018180000`, applied after `20261018150000`, whose events it keeps).** `timeline_events` took ~2.7 s for all 11,611 clients over 30 days. As a SQL function its queries were planned as if the client list held 10 clients. So WhatsApp messages were read contact by contact (11,266 lookups, ~294k buffer hits), and each task assignment was compared with the 11k ids one by one. Also, `sales_id()`, `as_uuid()` and `ts_or()` carry their own search path, so they are not inlined; ~10 calls per task row cost ~0.45 s. It is now plpgsql planned for each call's own clients (`plan_cache_mode = force_custom_plan`). Clients are matched by joins, not long id lists, which kept planning at 4 ms instead of 0.34 s. The per-row helpers are written out inline, and each call's link is worked out once. The card analyses only the event columns plans use. The events are the same: `scripts/dashboards/database-checks.mjs` compares them with the previous function. Live, all 25 checked cards, their first drill pages and 60 client timelines were identical inside one snapshot.

Measured 18 October as a manager (Ahmed, rolled back, 8-second limit, times seen by the caller):

| | Before | After |
|---|---|---|
| `timeline_events`, all clients, 30 days | 2.7 s | 1.0 s |
| Pipeline card (594 active clients, 30 days), alone | 2.3 s | 1.3 s |
| Team card (all clients, 7 days), alone | 1.9–2.2 s | 0.8 s |
| Pipeline, 3 cards at once | 4.5–5.1 s each | 2.2–2.4 s each |
| Pipeline, all 4 at once | | 3.3–3.4 s each |
| Team, 3 cards at once | 4.9–5.1 s each | 1.7–2.0 s each |
| Team, all 5 at once | | 2.8–3.0 s each |
| A client's timeline (60 clients) | 163 ms average | 146 ms |

A short-lived cache of a group's events (one per access scope, card and rounded period) was considered. So was one call per dashboard. Neither was needed for three cards at once, so cards stay stateless.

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
