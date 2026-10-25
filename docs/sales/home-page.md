# Home page: the sales control room

**Since 20 October 2026 the home page is the dashboards.** Owner: dashboards live on the home page, in the same structure, not inside the Sales workspace. The page now shows the greeting and quick actions, then the dashboard tabs: لوحاتي، المبيعات، البث، التسويق، خدمة العملاء (see `docs/sales/dashboard-builder.md`).
- **This control room** is the first dashboard of the المبيعات tab, «ملخص اليوم» (`HomeView bare`, `src/pages/Home/HomeOverview.tsx`). Like any dashboard, it can be added to «لوحاتي».
- **Sales → «لوحة المؤشرات»** is gone; its old link opens the home page.
- **Who sees the tabs:** the same page access as before (`sw_dashboard`, the «عرض التقارير» permission). Everyone else sees the greeting and quick actions.

The rest of this page describes the control room itself.

Owner request, 18 October 2026: the old home page was useless. Its "today's follow-ups" and "upcoming follow-ups" read `followup_date` and `next_followup_date`, which the sales process no longer uses, so they always showed 0 or nothing. Its "recent records" printed "nan" names from the import.

The new page answers three questions in order: what is going wrong now, how today or the week went, and who or what needs action. Everyone in the Sales team, and administrators, sees the whole team, as on dashboards. Other accounts see the quick actions and a note.

Data: `public.alk_home_now()` and `public.alk_home_period('today' | 'week')`, migration `20261018233000`. Code: `src/pages/Home/HomePage.tsx`, `src/lib/home/client.ts`.

Clients tagged «تجاهل» in ManyChat and test numbers are left out of every list and count (since 25 October; [ignored-clients.md](ignored-clients.md)).

## 1. Needs attention now

Each box opens its list (up to 50, with the total). A task opens the task; anything else opens the client.

- **Overdue tasks:** open tasks (`open`, `in_progress`, `scheduled`) whose shift has ended. A task belongs to the assignee's working window that contains its due time, or the next one when it is due outside their hours; it becomes late when that window ends (`alkhoyool_private.task_late_after`, owner rule 2026-10-20). A task due at 10:00 for someone working 08:00–16:00 is late from 16:00.
- **Waiting for a reply over an hour:** the client's last WhatsApp message in the last 7 days is theirs and more than an hour old, so nobody, bot or team, answered it. The response-obligation board had nothing open, so the conversation itself is the rule.
- **Missed calls not returned:** a missed inbound call (`alk_contacts.outcome = 'missed'`) whose callback task is still open.
- **Wrote or tapped, no task:** a WhatsApp message or bot tap in the last 24 hours (campaign labels don't count), from a client with no open task.

## 2. Today, or the last 7 days

Today is measured since midnight, Riyadh time, against yesterday up to the same time. The week is the last 7 days against the 7 before.

- **New clients:** first contact, the same rule as dashboards.
- **Reached:** a connected call, or a task result other than no answer.
- **Appointments booked:** booked in the app (imports don't count).
- **Visits:** visits in the period.
- **Units reserved:** reservations in the period.

## 3. Where new clients came from

Each of the period's new clients gets one source, checked in this order:
1. **Broadcast:** a broadcast reached them in the 14 days before.
2. **ManyChat campaign:** they tapped one within a day.
3. **Call:** their first contact was an inbound call.
4. **Added in the app:** someone created the client in the app.
5. **WhatsApp bot:** everything else.

"Contacted" means one of these happened after they arrived:
- a task done;
- an outbound call;
- a WhatsApp message from the team.

## 4. The team

One row per person. Done and calls count the period; due and overdue count now:
- **Done:** tasks they completed themselves. Automatic closes are not credited.
- **Due today:** open tasks due later today.
- **Due:** also counts tasks already past their due time whose shift has not ended.
- **Overdue:** open tasks whose shift has ended (same rule as above).
- **Calls:** calls in `call_logs` with their user, with connected calls in brackets.
- **Booked:** appointments booked in the app.

Open tasks with nobody assigned get their own row.

## 5. Hot clients with no appointment

Clients who did any of these in the last 48 hours:
- asked for a visit;
- asked to talk to sales;
- registered interest;
- got an "interested" result.

They're listed only if they have no upcoming appointment and none booked since.

## 6. Visits today and tomorrow

Appointments that are booked, confirmed or rescheduled, dated today or tomorrow (Riyadh time), with project, rep and status.

## 7. Projects

Per project, for the period:
- clients who tapped it in the bot;
- appointments;
- visits;
- reservations;
- units still for sale (available, under offer, reservation requested).

## Measured

Live on 18 October as a manager, rolled back. Timings varied with load on the database.

| Function | Time | Values |
|---|---|---|
| `alk_home_now` | 1.0–3.4 s | 86 overdue, 22 waiting, 1 missed call, 5 with no task, 4 hot |
| `alk_home_period('week')` | 1.9–5.6 s | 106 new clients, 128 reached, 12 booked, 8 visits; 72 new clients came from broadcasts, 11 of them contacted |

## Checks

- `node scripts/dashboards/database-checks.mjs`, the check "the home page: what needs attention now, and how today went".
- Preview: `/home-preview.html` (synthetic data).
