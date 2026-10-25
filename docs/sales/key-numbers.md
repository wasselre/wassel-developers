# «الأهم»: the main dashboard

Owner request, 20 October 2026: the most important numbers of every department on the main dashboard. «الأهم» is the first tab of the home page's dashboards, and the home page opens on it. It has three rows, in the owner's order: خدمة العملاء, المبيعات, التسويق.
- Each row is also the first dashboard of its own tab, so it can be added to «لوحاتي».
- Every number is for the tab's period (اليوم, ٧, ٣٠, ٩٠ يوماً or exact dates) and is compared with the same number of days just before.

Data comes from `alk_key_numbers(from, to, seed)` and `alk_interested_clients(offset, limit)` (migration `20261020150000`), plus `alk_marketing_ads` for marketing. Code: `src/pages/Sales/dashboards/KeyBlocks.tsx`.

## Never counted: clients tagged «تجاهل», and test numbers

Clients whose ManyChat contact carries «تجاهل» (not qualified, `alk_manychat_ignored`) are left out of every number. One test, `alkhoyool_private.dashboard_ignored(client)`, is applied to:
- the client group behind every dashboard card (`dashboard_group`);
- the paid-ads numbers;
- these key numbers.

If the tag is removed in ManyChat, the client counts again. On 20 October 534 clients carried the tag, and the 30-day count of active clients went from 777 to 739.

Since 25 October (migration `20261025100000`) the rest of the home page's tabs leave them out too: «ملخص اليوم», the WhatsApp report, and the calls and sales results reports.

Test numbers are left out the same way (owner, 25 October; migration `20261025120000`). They are the numbers in Settings → Sales → «مهام الاتصال من البوت». Here a call or a conversation is also checked by its own phone, because some have no client. Before this, 10 of the 12 inbound calls in the 7 days to 25 October were test calls, so «نسبة الرد على المكالمات» was mostly measuring them.

See [ignored-clients.md](ignored-clients.md).

## Customer service

| Number | How it is counted |
|---|---|
| نسبة الرد على المكالمات | Inbound calls (`phone_calls`) starting in working hours, answered (handled seconds > 0) ÷ all of them. Working hours are the Sales coverage windows chosen for call answering (`call_answer_coverages`; customer service 08:00–16:00, sales 16:00–22:00). Calls outside hours are shown under it. |
| متوسط زمن الرد على واتساب | Average minutes from when the working-hours clock started to the first reply by a person. Covers conversations that needed a reply (`alk_response_obligations`, on both the ManyChat number and the reps' lines; "no reply needed" left out). |
| نسبة الرد على واتساب | The same conversations, replied within one working hour ÷ all of them. |
| محادثات / مكالمات عشوائية | Five random conversations, and five random answered calls (recorded first). «خمس غيرها» draws another five. A conversation opens its client; a call opens its record with the recording. |

## Sales

| Number | How it is counted |
|---|---|
| إنجاز المهام | Tasks due in the period (not cancelled or skipped) that are completed ÷ all of them. Under it: how many were done by the end of their due day. Done-before-the-minute was only 6% because tasks are completed hours after their exact time, which says little. |
| مهتمون | Clients at «مهتم» now, with how many moved to «مهتم» in the period. |
| مواعيد / زيارات / حجوزات | Booked, visited and reserved in the period. Imports count on their real dates. |
| مغلق ناجح | Clients moved to «مغلق ناجح» in the period. Stage changes have been kept since 16 October 2026. |
| العملاء المهتمون | Every client at «مهتم», 10 per page, most recently updated first. Each shows: the last completed task (type and result), the next action (red when there is none or it is overdue), and the last update. |

## Marketing

| Number | How it is counted |
|---|---|
| العملاء من الإعلانات | People the app recorded from an ad, with how many were new clients. |
| الصرف | Meta spend. |
| CTR | Link clicks ÷ impressions. |
| تكلفة العميل CPL | Spend ÷ leads. |
| أفضل الإعلانات | The three ads with the lowest cost per lead, among ads with at least 2 leads (or 1 when none has 2). |

## Measured on 20 October (last 7 days, live, rolled back)

- **Customer service:**
  - **WhatsApp:** 46 conversations needed a person, all 46 got a reply, 42 of them within an hour, 27 minutes on average.
  - **Calls:** only 5 inbound calls. Both `phone_calls` and Maqsam's `call_logs` agree.
- **Sales:** 332 tasks due, 324 completed, 285 done by the end of their due day. 17 booked, 15 visits, 13 became interested.
- **Marketing:** 11 leads from ads, 426 SAR spent.

Timing: about 1.4 s for the key numbers and 0.6 s per page of interested clients.
