# ManyChat broadcast reporting: discovery and diagnosis

Read-only investigation, 15 October 2026. Nothing was changed: no code, data, integration or configuration.
Scope: Alkhoyool OS (Supabase `bcarvwvdwybriatohjoz`, ManyChat account `1569714`), main at `b758089`.

**Evidence used**
- Repository source on `origin/main`.
- The live database, through read-only transactions.
  - Live function definitions were checked and match the migration files.
- ManyChat's broadcast **History** screen, opened read-only in the owner's Chrome.
- ManyChat's official public API specification (`api.manychat.com/swagger`).

All counts were taken around 12:10–12:25 UTC on 15 October. No customer names or phone numbers are reproduced here.

---

## 1. Verdict

**What works**
- **The app's recipient list is a real historical snapshot.** `alk_broadcast_recipients` stores, per broadcast:
  - every targeted ManyChat contact;
  - its CRM client (2,845 of 2,845 rows have a client);
  - when its tag was added.
- **Each app broadcast maps to exactly one ManyChat broadcast.**
  - The ManyChat broadcast is named `<template> - <app tag>`.
  - It targets that tag.
  - Each one sends a distinct template message identity (`_oid`), so 14 app broadcasts give 14 `_oid`s.
- **Button taps are accurate for the people the app can see.**
  - Across all 14 broadcasts, the app counts **362** contacts who tapped.
  - ManyChat's own **Clicked** total for the same broadcasts is also **362**.
  - Per broadcast, the two agree within ±1, except Samma-Priv-2, which is explained in §4.
  - A tap is matched to the exact template message (`reply._mid` = template `sourceId`), not inferred from tags.
- **The links to calls, appointments and tasks work for recent data.**
  - Since 11 October, 15 of 16 inbound calls are linked to a client.
  - Appointments carry `client_id`.
  - Call tasks that came from bot taps carry `broadcast_id`.

**What is unreliable**
1. **"Wrote" (`typed`) is always 0. This is a confirmed bug.**
   - A typed WhatsApp message stores `reply` as a JSON `null`.
   - The SQL test `payload->'model'->'reply' IS NULL` is false for a JSON null.
   - So typed messages are counted as "Used the bot" instead.
   - Recipients actually sent **67 typed messages from 36 contacts** after their broadcast.
2. **"Did nothing" mixes very different people.** Its denominator is "tagged in the app", so it includes:
   - people ManyChat never sent to: they were not opted in, or ManyChat excluded them, 7–19 per group;
   - people it sent to but who never received it: undelivered, 27–42 per 200-person group;
   - people who received it and did not react.

   The app cannot tell these apart.
3. **"Broadcast seen sent" is not a send metric.**
   - It only counts recipients whose conversation the collector happened to re-read after the send.
   - For the ten Samma-General.2 groups, that is exactly the people who reacted: 15–27 per group, against ManyChat's 181–199 sent.
   - It also counts sends that failed (22 template rows carry an `error_code` in Samma-OldCst-2).
4. **Only the first tap per person is kept.**
   - 21 recipients tapped two different buttons, giving 386 taps from 362 people.
   - Their second button is invisible in the per-button table.
5. **The time window is anchored on tagging, not on sending.**
   - The team sends 70–262 minutes after tagging.
   - So the 7-day window starts early, and it ends 7 days after tagging, not after the send.
   - It also stops counting anything later, such as a booking on day 9.
6. **The data arrives with a lag.**
   - Normally the median is 6–27 minutes and the 90th percentile 13–350 minutes after the event.
   - During collector outages it was 15–19 hours. Two outages are recorded: 11–12 and 13–14 October.

**Is the desired dashboard feasible on the current structure?** Partly. These already exist:
- Broadcast, then its recipients, then the client.
- Recipient, then the exact button tapped, then the client.
- Client, then later calls, appointments and tasks.

To make it trustworthy, three things are missing:
- **The per-recipient send outcome:** sent, failed, delivered and read. Today it exists only in ManyChat.
- **All taps per recipient,** not only the first.
- **A send time per broadcast** to anchor the windows.

Completed visits and reservations exist only as imported history up to 8 October. Nothing after a broadcast has been recorded there yet, so that part of the funnel cannot be shown with real data today. This is a gap in the data, not in the code.

A full rewrite is **not** justified. The recommended path is:
- fix the counting bugs;
- capture each ManyChat send per recipient, using the existing collector;
- store taps as events;
- build the dashboard on top of these.

---

## 2. Current data flow

```mermaid
flowchart LR
  subgraph App["Alkhoyool app (Vercel + Supabase)"]
    UI["Sales → البث<br/>src/pages/Broadcasts/BroadcastsPage.tsx"]
    RPC["alk_broadcast_create / split / begin / report / list<br/>(SQL, SECURITY DEFINER)"]
    BT[("alk_broadcasts<br/>alk_broadcast_recipients<br/>alk_broadcast_missing")]
    API["/api/broadcast-tags<br/>api/_lib/manychatTags/run.ts"]
    OUT["broadcast_outcomes() → broadcast_totals()<br/>stored in alk_broadcasts.totals"]
    MIR[("alkhoyool_manychat_items<br/>alkhoyool_manychat_contacts")]
    SIG["triggers → alk_manychat_signal_events<br/>alk_sales_requests, alk_client_project_interest"]
    SALES[("records: phone_calls, appointments,<br/>visits, reservations, followups")]
    BOT["/api/manychat-call-request<br/>alk_bot_call_requests"]
    W[("alk_manychat_watch")]
  end
  subgraph MC["ManyChat 1569714"]
    TAG["Tag BC-…"]
    BC["Broadcast (sent by team in ManyChat UI)<br/>targets: tag AND opted-in AND not «تجاهل»"]
    WA["WhatsApp template + buttons → flows"]
    INBOX["Inbox internal API<br/>im/loadThreads, im/loadMessages, subscribers/details"]
  end
  FLY["Fly app alkhoyool-manychat-sync<br/>scripts/manychat-mirror/cloud-runner.mjs<br/>(Browserbase session, ~30 s cycles)"]
  MAQ["Maqsam"]

  UI --> RPC --> BT
  UI -- "run (45 s chunks)" --> API -- "public API addTag / createSubscriber" --> TAG
  TAG --> BC --> WA
  WA -- "External Request (location, booking, register)" --> BOT
  INBOX --> FLY -- "upsert" --> MIR --> SIG
  W -. "5 contacts / cycle by ID" .-> FLY
  MAQ -- "edge function every minute" --> SALES
  MIR --> OUT
  SIG --> OUT
  SALES --> OUT
  BT --> OUT --> UI
```

| Piece | Location | Notes |
|---|---|---|
| Audience, groups, cap, "never twice" | `supabase/migrations/20261011180000…`, `…190000` (split), `…213500` (cap), `20261013093000` (once) | The recipients are frozen when the broadcast is created. |
| Creating missing contacts | `…20261011200000`, `…223000`; `api/_lib/manychatTags/run.ts` | Uses ManyChat `createSubscriber` and `findBySystemField`. |
| Adding the tag | `api/broadcast-tags.ts`, `api/_lib/manychatTags/client.ts` | Calls `addTag` at 5 per second. The allowlist is in `src/lib/isolation/manychatTags.ts`. |
| **Sending** | **ManyChat UI, by the team** | The app never sends. ManyChat owns the broadcast definition, its targeting, the send, and delivered/read. |
| Collector | `scripts/manychat-mirror/cloud-runner.mjs`, `cloud-store.mjs` | Fly singleton using a Browserbase browser and the **internal** Inbox API. |
| Read watch list | `…20261012143000_alkhoyool_manychat_watch.sql` | Reads up to 5 contacts per cycle by ID. |
| Signals | `…20261011093000_alkhoyool_manychat_signals.sql` | Triggers on mirror items. |
| Fast path for bot taps | `docs/bot-call-tasks.md`; `alk_bot_call_requests` | ManyChat External Request: effectively instant (median 0 minutes). |
| Results | `alkhoyool_private.broadcast_outcomes`, `broadcast_totals`, `alk_broadcast_report`, `alk_broadcasts_list`, `alk_broadcast_followup` | Plain SQL calculated on read. Stored totals serve the list. |
| Calls | Maqsam edge function `maqsam-auto-import`, cron every minute → `records(phone_calls)` | |
| Jobs (live `cron.job`) | `alk-capture-drain` (15 s), `alk-ops-tick` (1 min), `alkhoyool-maqsam-auto-import` (1 min), `alkhoyool-maqsam-incoming-alerts` (10 s) | **No job recalculates broadcast results.** |

**ManyChat contact ↔ client.**
- `alkhoyool_manychat_client_links` links a contact to a client by normalised phone, never by name.
- Each recipient row stores both `contact_id` and `client_id`.
- No ManyChat webhook exists: ManyChat events reach the app only through the collector and the External Request steps added to flows.

---

## 3. Data-availability matrix

**Key**
- **A**: collected and stored now.
- **B**: available upstream but not collected, and verified to exist.
- **C**: availability not verified.
- **D**: cannot be recovered for the past, where this is established.

| Information | Status | Where / how it arrives | Freshness | History or latest state |
|---|---|---|---|---|
| App broadcast identity: tag, label, project, filter, creator, times | A | `alk_broadcasts` | At creation and tagging | Historical |
| ManyChat broadcast identity: post id (e.g. `31204074`), name, `post…` ns, targeting conditions, send time | **B** | ManyChat UI (Broadcasts › History). The public API has **no broadcast endpoints** (verified in the spec). | — | Historical in ManyChat |
| Per-send template identity (`_oid`), body, buttons (`keyboard[].caption`, `content_id`) | A, partial | Mirror item `payload.model`, **only for recipients the collector re-read** | Collector lag | Historical |
| What each button triggers: action groups, flows | B | ManyChat flow builder (internal `getFlowData`, see the memory notes) | — | Current version only (C for past versions) |
| Intended recipients (app list) | A | `alk_broadcast_recipients` (contact, client, tag status, tag time) | Fixed | Historical snapshot |
| Actual ManyChat audience (tag **and** opted in **and** not «تجاهل») | B | ManyChat broadcast detail → "Targets". The per-contact **Sends** list is visible in ManyChat's UI. | — | Historical in ManyChat |
| Opt-in status per contact | A, stale | `alkhoyool_manychat_contacts.profile.optin_wa` (updated only when the contact is re-read; many are from 7 October) | Irregular | Latest seen |
| Send attempts / sent per contact | B (UI list), not collected | ManyChat "Sends" list | — | Historical in ManyChat |
| Send failure per contact | A, partial | Template `model.error_code` in the mirror, for contacts re-read. **The meaning of the codes (`0`, `1`, `2`, `58_x`) is not verified (C).** | Collector lag | Historical |
| Delivered / read, totals per broadcast | B | ManyChat History screen | ManyChat | Historical |
| Delivered / read per contact | **C** | Not in the public API (verified). Whether the UI lists contacts per delivered/read was not verified. | — | — |
| Button clicks (quick reply), per contact | A, for contacts the collector reads | Inbound mirror item with `reply._mid` = the template's id. The caption is the text. | Median 6–27 min | Historical. **All taps are stored; the report uses the first.** |
| Button clicks, totals and per-button CTR | B | ManyChat broadcast detail (node stats) | — | Historical |
| Clicks on link (URL) buttons | A, partial | `click_url` system events (url, caption), **not tied to a message or broadcast**. `docs/manychat-broadcasts.md` says these are unavailable; that is outdated. | Collector lag | Historical |
| Incoming / outgoing messages | A | `alkhoyool_manychat_items` (390,966 rows): full retained history for contacts read; source time to the second | Median minutes; outages up to ~19 h | Historical |
| Tags and tag changes | A | `tag_added` / `tag_removed` events (tag id, title, time). Current tags are in `profile.tags` (stale). The public API `getInfo` gives the current state only. | Collector lag | Historical events |
| Custom fields and field changes | A | `user_cuf_set` events with `field_id`, `old_value`, `value` | Collector lag | Historical events |
| Automation events | A, partial | `automation_triggered` (`flow_ns`, `flow_name`), `user_rule_triggered` (rule id and name), `seq_resume`, `flow_send_from_lc`, smart delays. **No node-by-node execution trace (C).** | Collector lag | Historical |
| Bot actions via External Request | A | `alk_bot_call_requests` (event, `event_at`, `received_at`, `broadcast_id`, outcome) | Effectively instant | Historical |
| Event timestamps | A | `occurred_at`, from ManyChat epoch seconds | — | — |
| Ingestion timestamps | **A only for signals; D otherwise** | `alk_manychat_signal_events.applied_at` is the first processing time. The mirror's `observed_at` is **overwritten on every re-read**, so it is the last time seen, not the first. | — | The first ingestion time of past mirror items cannot be recovered |
| Calls | A | `records(phone_calls)` from Maqsam; `client_link`, `direction`, `call_time` | Every minute | Historical |
| Appointments | A | `records(appointments)`: `client_id`, `created_at`, `appointment_date`, `appointment_status` | Live | Historical rows; mutable status |
| Completed visits | A, imported only | `records(visits)`: 274 rows, last created 8 October. 17 appointments are `completed` with `completed_by_visit_id`, all imported. | — | No visits recorded after any broadcast |
| Reservations | A, imported only | `records(reservations)`: 3 rows, created 7–8 October | — | None after any broadcast |
| Follow-up tasks | A | `records(followups)`. 45 carry `broadcast_id`. | Live | Mutable status |

---

## 4. Inaccurate metrics and reporting delays

### 4.1 How each metric is calculated

Source: `alkhoyool_private.broadcast_outcomes` and `broadcast_totals`; the live definitions match the migrations.

For each recipient, `t0` = the recipient's `tagged_at`, or else when the broadcast started tagging. The window is `[t0, t0 + 7 days)`.

| UI label | Rule | Denominator shown |
|---|---|---|
| Tagged (استلم الوسم) | `tag_status = 'tagged'` | App recipients |
| Seen sent | The first outbound `template` item in `[t0 − 1 h, t0 + 7 d)` | Recipients (not shown as a rate) |
| Tapped a button | The first inbound item whose `reply._mid` = that template's `sourceId`; the caption is its text | Tagged ("Tapped is out of everyone tagged") |
| Used the bot | Inbound items with a `reply` whose `_mid` ≠ the template, after the send or `t0` | Tappers, in the per-button table |
| Wrote | Inbound items whose `reply` **IS NULL** | Same |
| Asked for Sales | `alk_sales_requests` for the client **or** contact in the window | Same |
| Registered interest | Signals `register_interest` / `visit_request` in the window | Same |
| Called us | **Inbound** `phone_calls` linked via `client_link` in the window | Same |
| Booked | An `appointments` or `visits` record **created** in the window | Same |
| Did nothing | Tagged and none of the above | Tagged |

### 4.2 Reconciliation against ManyChat (all 14 app broadcasts)

ManyChat figures were read from Broadcasts › History at about 12:20 UTC. App figures are the stored totals from 11:53 UTC.
- The groups are matched by send time, and the d4-g-4 name was confirmed on its detail page.
- ManyChat's percentages are of *Delivered* and its Clicked counts unique contacts on the first message only. The app's percentages are of *tagged*.

| App broadcast | App recipients | Opted in (mirror) | MC Sent | MC Delivered | MC Read | **MC Clicked** | **App tapped** | App "seen sent" | App "did nothing" |
|---|---|---|---|---|---|---|---|---|---|
| 10-11 Private-customers (Priv-2) | 62 | 62 | 66 | 61 | 43 | 21 | 18 | 18 | 42 |
| 10-11 alkhoyool-customers (OldCst-2) | 377 | 366 | 366 | 314 | 230 | 120 | 121 | 219 | 255 |
| 10-12 d2-g-1 | 206 | 197 | 199 | 157 | 99 | 21 | 20 | 27 | 184 |
| 10-12 d2-g-2 | 200 | 188 | 188 | 159 | 100 | 25 | 26 | 26 | 174 |
| 10-12 d2-g-3 | 200 | 190 | 190 | 153 | 84 | 17 | 17 | 18 | 182 |
| 10-12 d2-g-4 | 200 | 190 | 190 | 163 | 82 | 24 | 25 | 26 | 174 |
| 10-13 d3-g-1 | 200 | 189 | 181 | 144 | 74 | 17 | 17 | 17 | 183 |
| 10-13 d3-g-2 | 200 | 191 | 181 | 149 | 82 | 14 | 14 | 15 | 185 |
| 10-13 d3-g-3 | 200 | 189 | 182 | 155 | 77 | 20 | 21 | 21 | 179 |
| 10-13 d3-g-4 | 200 | 192 | 185 | 155 | 84 | 17 | 17 | 17 | 183 |
| 10-14 d4-g-1 | 200 | 193 | 183 | 149 | 78 | 13 | 13 | 15 | 185 |
| 10-14 d4-g-2 | 200 | 197 | 182 | 151 | 87 | 16 | 16 | 17 | 183 |
| 10-14 d4-g-3 | 200 | 192 | 187 | 158 | 80 | 20 | 20 | 20 | 180 |
| 10-14 d4-g-4 | 200 | 192 | 182 | 144 | 63 | 17 | 17 | 19 | 181 |
| **Total** | **2,845** | | **2,662** | **2,212** | | **362** | **362** | | |

What the table shows:
- **Taps reconcile.** The totals are equal, and per group the difference is at most 1, except Priv-2.
  - Priv-2's ManyChat audience included contacts outside the app list: Sent 66 > 62 recipients.
  - 5 contacts who received Priv-2's campaign tag are not app recipients.
  - The cause is unverified: possibly the tag was also added in ManyChat directly.
- **183 of the app's "did nothing" were never sent, and about 450 more were not delivered.**
  - ManyChat targets `Opted-in for WhatsApp = true AND tag = BC-… AND tag ≠ «تجاهل»` (seen on the d4-g-4 detail page).
  - The mirror's opt-in flag explains the gap exactly for 10-11 and 10-12, apart from Priv-2 and d2-g-1 (+2).
  - For 10-13 and 10-14, ManyChat sent 5–15 fewer than the mirror's opted-in count. **Hypothesis:** the mirror's opt-in or tags are stale, or WhatsApp/ManyChat excluded them. Unverified.

### 4.3 Confirmed causes of wrong numbers

| # | Issue | Evidence | Effect |
|---|---|---|---|
| C1 | **"Wrote" never counts.** A typed message has `reply: null` (JSON). `IS NULL` is false, so it is counted as `bot_replies`. | Last 5 days: 168 inbound text messages have JSON-null `reply`, 560 have a reply object. After their broadcast, recipients sent 67 typed messages from 36 contacts. Every broadcast shows `typed = 0`. | "Wrote" is 0. "Used the bot" is inflated. "Reacted" is unaffected. |
| C2 | **The denominator is app-tagged, not sent or delivered.** | 2,845 tagged, 2,662 sent, 2,212 delivered (table above) | "Did nothing" includes 183 never sent and about 450 undelivered. Tap rates look about a fifth lower than ManyChat's (12.7% of tagged vs 16.4% of delivered). |
| C3 | **"Seen sent" depends on the collector reading the contact.** The collector discovers changed Inbox threads (`activityChanged`) and stops scanning at the first page with no changes. A broadcast send to someone who does not reply is never re-read. | For every Samma-General.2 group, "seen sent" = recipients whose contact row was updated after tagging. `alk_manychat_watch` has **0** `broadcast_recipient` rows, because recipients already have `history_complete = true`, which the watch rule excludes. | "Seen sent" means "reacted", and never reaches the sent count. The UI's "awaiting send" badge is based on it. |
| C4 | **Failed sends count as "seen sent".** | Samma-OldCst-2: 22 of 219 seen templates carry `model.error_code`. | "Seen sent" overstates delivery. The codes' meaning is unverified. |
| C5 | **First tap only.** | 21 recipients tapped 2 different buttons. 386 taps, 362 contacts. | Per-button counts and filters lose the second choice. |
| C6 | **The window is anchored on tagging.** | Sends came 70–262 minutes after tagging. ManyChat broadcast times: 18:30–20:00 Riyadh. | Activity between tagging and sending is credited to the broadcast. The window ends hours early. Nothing after day 7 is counted. |
| C7 | **"Booked" counts created appointments or visits; there is no post-broadcast visit or reservation data.** | `visits` last created 8 October (import). Reservations: 3, all imported. | "Booked" counts bookings, not visits held. Visits and reservations cannot be reported yet. |
| C8 | **"Called us" covers inbound calls only.** | Rule `direction = 'inbound'`. Sales' outbound calls to tappers are not shown. | It means "client called us". It does not mean "we reached the client". |
| C9 | **Collector outages delay everything taken from the mirror.** | Outages 2026-10-11 16:55Z (≈16 h) and 2026-10-13 20:01Z → 10-14 10:46Z (≈15 h); see `docs/manychat-cloud-sync.md` and the memory notes. | Results during an outage are incomplete. Nothing in the UI tells the reader. |

**Ruled out by evidence**
- **Duplicate recipients across broadcasts:** none by contact or by client, since the "never twice" trigger.
- **Clients missing from recipient rows:** 0 rows without a client.
- **Mismatched live functions:** the live definitions are identical to the migrations.
- **Timezone errors:** none found. Tag dates use Riyadh time; windows use `timestamptz`; ManyChat shows UTC+03:00 and its times agree with the mirror's source timestamps.
- **Tap captions:** all 386 captions match a button of the template.

### 4.4 Delays, separated

Ingestion is measured by `applied_at − at` on `alk_manychat_signal_events`. Each event is inserted once, so this is a true first-ingestion delay. The mirror's own `observed_at` cannot be used for this, because it is overwritten.

| Stage | Measurement | Observed |
|---|---|---|
| Upstream: tagging to send (a human step in ManyChat) | First template time − `tagged_at` | 70–262 min (median about 150) |
| Upstream: ManyChat to client tap | Not a delay; client behaviour | — |
| Ingestion, normal days (signals from recipients) | Per group: 10-12 and 10-14, p50 6–19 min, p90 13–35 min. 10-13, p50 16–27 min, p90 32–350 min (max 840). | Minutes, with tails of hours |
| Ingestion, outage days (10-11) | Signals from 10-11 recipients | p50 50–85 min, p90 ≈ 18.5 h |
| Ingestion, all mapped signals by day | 10-12 p90 116 min; 10-13 p90 32 min; 10-14 p90 286 min; 10-15 p90 24 min | |
| External Request path (bot taps) | `received_at − event_at` | 0 min (p50 and p90) |
| Processing | Results are SQL calculated on read. `broadcast_outcomes` takes about 0.1 s server-side for 377 recipients. | Negligible |
| UI staleness | The list refreshes stored totals older than 15 min (up to 20 per open), and stops 8 days after tagging. A report recalculates on open. No auto-refresh while a page is open. | Up to 15 min on the list. 0 on open. |

**Hypotheses, not established**
- **The 10-13 tail (p90 up to 350 min) and 10-14 (max 840 min) may come from watch reads.**
  - Watch reads (142 `created_by_app` contacts, each every 30 minutes) only run after the Inbox scan has no pending work.
  - The collector's 45-second session budget plus 30-second waits may let a backlog build after busy send hours.
  - Per-cycle logs were not examined; the Fly logs need the owner's `fly` login.
- **Some contacts that reacted may not have been read for a while** if their thread sank below the scan's stopping point.
  - This was the 10-12 issue in the memory notes.
  - Today's reconciliation (362 = 362) suggests it is not losing taps at present.

---

## 5. Capability and gap assessment for the proposed dashboard

| Requirement | Supported today? | Gap |
|---|---|---|
| Broadcast → targeted clients | **Yes.** It is a frozen snapshot with client ids. | ManyChat's actual audience differs: opt-in, «تجاهل», and extra tagged contacts (Priv-2). The per-recipient sent outcome is missing. |
| Per-recipient sent / failed / delivered / read | **No.** | Sent and failed can be captured. Delivered and read per contact are unverified upstream (§7). |
| Button(s) each client chose in **that** broadcast | Yes for the first tap, tied to the exact message | Keep **all** taps. Store them as events with message, `_oid` and caption. |
| Multiple clicks; the same client in several broadcasts | Several broadcasts: prevented by "never twice". Multiple clicks: lost. | An event table keyed by source message id. |
| Retries and duplicate events | The mirror is idempotent on the source key. Signals are deduplicated by `source_key`. | Fine. Reuse the same keys. |
| Filter clients by interaction | Yes in the UI: outcome chips and a button row filter. | Wrong for "Wrote" (C1). There is no filter on sent or delivered state. |
| Subsequent calls, appointments, visits, reservations | Calls, appointments, sales requests and tasks: yes. Visits and reservations: no data after 8 October. | Usable statuses: `appointment_status` (scheduled / confirmed / no_show / completed / cancelled) is mutable; there is no status history except in follow-up tasks. |
| Open the clients behind every number | The report returns all recipients, so this can be done for every count. | — |
| Before versus after the broadcast | Possible: every source has times. But the window starts at **tagging**. | Anchor on the send time (per `_oid`, or ManyChat's send time). |
| "Happened afterwards" versus "caused by this broadcast" | **Only for bot-driven tasks:** `alk_bot_call_requests.broadcast_id` and `followups.broadcast_id` (45 tasks). Calls and appointments are "afterwards" only. | Present these as "after", not "because of", unless a direct link exists (a tap, then a bot event, then a task, then an appointment from that task, through `source_followup_id`). |
| Reusable for future broadcasts | **Yes for the mechanics:** audience, tags and results work for any template without code. | The per-button breakdown already reads the template's `keyboard`. Mapping buttons to meanings (project info, booking, sales) could reuse `alk_manychat_signals`. |
| Branching response view | Supported from real data: button, then the bot steps after it (signals: location, register interest, booking, sales), then tasks and outcomes. | Overlapping paths are real: a contact can tap two buttons and do several things. Show a tree or Sankey with overlapping counts, **not** a linear funnel. |
| Linear funnel (sent → delivered → read → tapped → …) | Only from ManyChat's aggregate numbers today | Needs per-recipient send data. Read per contact is unverified. |

---

## 6. Recommendation (prioritised, smallest first; nothing has been done)

**P0: repair the existing section's meaning.** SQL only: one migration replacing `broadcast_outcomes` and `broadcast_totals`; no new tables.
1. **Fix "Wrote".** Treat `jsonb_typeof(reply) = 'null'` as no reply (C1).
2. **Anchor windows on the send.**
   - Per recipient: the template's `occurred_at` when it is seen.
   - Otherwise: the broadcast's first seen send. This is the same `_oid` for the whole group, so one recipient seeing it dates everyone.
   - The fallback is `t0`.
   - Make the window length explicit in the UI, or extend it to 14–30 days for calls and bookings.
3. **Return all taps per recipient** (an array of caption and time), and count each button by people who tapped it.
4. **Relabel and re-base.**
   - Show ManyChat's Sent / Delivered / Clicked next to the app's numbers, entered by hand or captured as in P1.
   - Rename "did nothing" to "no reaction seen".
   - Rename "seen sent" to "seen in chat", or drop it.
   - Exclude failed templates (`error_code`) from it.
5. **Show freshness.** Display the collector's `heartbeat_at` and `last_cycle_at` on the report, with a warning when they are stale. The data already exists in `alkhoyool_manychat_collector`.

Performance: unchanged. Same queries, around 0.1–0.5 s per broadcast.

**P1: capture the per-recipient send outcome.** Uses the existing collector; no new external access.
- Watch recent broadcast recipients **whether or not their history is complete**. Today `alk_manychat_watch_due` requires `NOT history_complete`, so it never adds them.
- Read each one once, about 1–3 hours after its broadcast's send, plus once after 24 hours.
- This stores their template message: `_oid`, time and `error_code`.
- For 2,000 recipients at today's 5 per cycle, about 60–75 seconds per cycle, a full pass takes **about 7–9 hours**. Options:
  - raise `watchPerCycle` for broadcast reads;
  - or read only a contact's newest message page, which already happens for contacts with complete history (`known` overlap).

  Either one needs the reply-sender priority and Browserbase budgets checked.
- This makes "sent" per recipient exact, and "failed" per recipient visible. Its meaning must first be confirmed (§7).
- It also catches recipients who do not appear in the Inbox scan.

**P2: an event table for taps and bot actions** (one migration and a trigger on mirror inserts).
- A table such as `alk_broadcast_events` (broadcast, contact, client, kind, caption, source message id, `occurred_at`, `ingested_at`).
- Filled from mirror inserts: taps, `click_url`, signals, and External Request rows that already carry `broadcast_id`.
- The trigger pattern already exists in `alk_manychat_signal_events`.
- This gives multiple taps, a true first-ingestion time and cheap filters.
- It can be **backfilled** for all existing broadcasts from the mirror, because the source messages are stored.

**P3: the dashboard.**
- **Extend** the current Broadcasts report; do not create a new section.
- It already has the recipient list, the per-button table and filters, and `alk_broadcast_followup` for tasks.
- Add:
  - the branching view: button, then bot steps, then tasks, then calls and appointments;
  - "after" versus "linked" attribution;
  - a project/template-level comparison across groups.

**Not recommended now**
- A rewrite.
- Replacing the collector.
- Polling ManyChat's public API per contact: `getInfo` returns only the current tags and fields, at 10 requests per second.

**Reliable today**
- Recipients and their clients.
- Who tapped which button first: for broadcasts after the 10-12 watch fix, it reconciles with ManyChat's Clicked.
- Sales requests, interest signals, inbound calls and appointments created after tagging, read as "after", not "caused by".

**Can be backfilled for past broadcasts**
- Taps (all of them, not just the first), from the mirror.
- Corrected "Wrote".
- Send-anchored windows: the `_oid` and send time are known for all 14 broadcasts.
- Per-recipient sent / failed: by re-reading recipients, as long as ManyChat still shows their history (P1, run once).

**Needs tracking from a start date**
- The first-ingestion time of mirror items (D for the past).
- Any visit, reservation or outcome history not yet recorded in the app.

---

## 7. Open questions and access limits

1. **Per-contact delivered and read.** *Resolved 15 October:* ManyChat's contacts search returns the per-contact sent, delivered, read and clicked lists (totals matched exactly); now collected — see `docs/manychat-broadcasts.md`.
   - ManyChat's UI shows a per-contact "Sends" list for each broadcast (verified on d4-g-4).
   - It was **not verified** whether Delivered, Read or Clicked open contact lists.
   - The mirror's template item has no delivery or read field. The fields stored are `_mid`, `_oid`, `content`, `keyboard`, `type` and `error_code`.
   - The public API has none (verified in its spec; ManyChat's community confirms there are no broadcast metrics in the API).
2. **The meaning of `model.error_code`** (`0`, `1`, `2`) on template messages. *Resolved 15 October:* ManyChat's own app code defines 0 undeliverable, 1 Meta experiment, 2 Meta chose not to deliver, 3 something went wrong. (`58_4`/`58_6` in the first draft were template names from a query column clash, not codes.)
3. **Why ManyChat sent 5–15 fewer than the opted-in count** on 10-13 and 10-14, and **why Priv-2 sent to 66** when the app had 62 recipients.
4. **Fly collector logs** for per-cycle timing were not read. `fly` needs the owner's login, which another session keeps clearing.
5. **Retention of ManyChat history:** how long ManyChat keeps per-contact broadcast messages and per-broadcast statistics was not verified. This limits backfill.
6. **The Supabase MCP tool returned "no permission" for this project.** The database was read through a read-only transaction over the pooler, the project's established access path.
7. **Outcome statuses:** whether the sales team will record visits and reservations in the app for broadcast-driven clients is a process question for the owner. Without it, the end of the funnel stays empty.

## Sources

- ManyChat public API specification: <https://api.manychat.com/swagger> (Page API: no broadcast, message-history or statistics endpoints; `getInfo` returns the current state)
- ManyChat Help, broadcast statistics definitions (Sent, Delivered, Read, Clicked; CTR on unique clicks of the first message node): <https://help.manychat.com/hc/en-us/articles/14281228205212-Broadcasting-in-Manychat-Connecting-with-your-audience-at-scale>
- ManyChat Community, a request for broadcast metrics in the API (open, March 2026): <https://community.manychat.com/ideas/manychat-api-for-the-ai-agent-era-broadcast-templates-metrics-flow-management-9298>
- Related docs: `docs/manychat-broadcasts.md`, `docs/manychat-cloud-sync.md`, `docs/manychat-mirror.md`, `docs/manychat-signals.md`, `docs/bot-call-tasks.md`, `docs/whatsapp-reports.md`
