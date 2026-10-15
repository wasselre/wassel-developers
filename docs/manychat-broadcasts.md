# Broadcasts: audiences from the app, results per customer

Owner decision, 11 October 2026. Migration `20261011180000_alkhoyool_broadcast_tags.sql`, route `/api/broadcast-tags`, page Sales → **Broadcasts** (البث).

## How a broadcast works

1. **Choose the audience in the app.** A Sales manager (`workspace.settings.manage` on Sales) opens Sales → Broadcasts → New broadcast:
   - writes the group name, and optionally the project and a note;
   - filters clients with the same filters as Sales → Clients;
   - can skip clients who got a broadcast in the last 3, 7, 14 or 30 days.
2. **Prepare the list.** The app freezes the recipients: the matched clients' WhatsApp contacts in ManyChat (`alkhoyool_manychat_client_links`). Retired clients and clients without a ManyChat WhatsApp contact are left out and counted. Nothing is sent and no tag is added yet; the broadcast can still be deleted.
   **Groups (optional):** "Split into groups of N" divides the prepared audience into groups of at most N people (migration `20261011190000`). Recipients are spread in a stable random order, so the groups are alike. Each group is its own broadcast with its own tag (`…-1`, `…-2`, …), tag button and results, so the team can send one group at a time and compare them. Only an audience whose tags were never added can be split.
   **Clients without a ManyChat contact** (migration `20261011200000`): when the audience has them, the app records them, and the card offers "إنشاء جهات الاتصال في ManyChat". The server creates each one with ManyChat's `createSubscriber`, using the client's WhatsApp number and name. If ManyChat says the number already exists, it finds the contact by phone with `findBySystemField` instead. The contact is stored in the mirror, linked to the client and added to the broadcast; if tagging had already started, the tag is then added to them too. Clients without a usable phone are never created. Since migration `20261011223000`, numbers ManyChat cannot accept are caught before the API call (a Saudi mobile needs 12 digits, `9665XXXXXXXX`). "عرض العملاء غير المضافين" lists each client not added, with the reason and a link to the client. After the numbers are fixed, "إعادة المحاولة بالأرقام الحالية" reads them again and creates the contacts. Audiences prepared before this release re-run their saved filters to find these clients. The card warns that WhatsApp marketing should go only to people who agreed to be contacted.
3. **Add the tag.** "Add the tag in ManyChat" creates the tag `BC-<Riyadh date>-<group>` (or reuses one with that exact name) and adds it to each recipient through ManyChat's public API (`addTag`), paced at 5 per second (halved on each ManyChat rate limit, which only pauses the run). The page repeats 45-second server runs until none remain. A closed page leaves the rest pending; "Continue" picks them up. Unknown subscribers are marked failed; timeouts are retried (up to three attempts); a rate limit waits and retries the same contact without using an attempt.
4. **Send in ManyChat.** The team sends the broadcast in ManyChat to that tag. The app never sends.
5. **Read the results** on the broadcast's page.

## Results (migration `20261015160000`, 15 October 2026)

Evidence and reconciliation: `docs/manychat-broadcast-reporting-discovery.md`.

### Where each number comes from

| Shown | Source | Counted as |
|---|---|---|
| Targeted | the app's frozen list (`alk_broadcast_recipients`) | clients in the list |
| Sent / Delivered / Read | ManyChat's own per-contact lists for the broadcast (see "ManyChat send status" below) | clients; "Not available yet" until the lists are read |
| Not sent / Not delivered | in the app list but not in ManyChat's sent list / sent but not in its delivered list | clients |
| Unknown | no delivery evidence yet (lists not read, nothing seen in the chat) | never counted as "no response" |
| Responded | tapped the broadcast's message, wrote, or used the bot after it | clients |
| No response | ManyChat delivered it and shows no activity from them since | needs ManyChat's lists |
| Being checked | ManyChat shows activity after the send that the app has not read yet (re-read is queued) | clients |
| Tapped (clients / taps) | every reply to the broadcast's own message (`reply._mid`); the caption is the button | unique clients and tap events, separately |
| Wrote | inbound messages with no reply context (`reply` missing or JSON null) | clients and messages |
| Asked for Sales, bot steps | `alk_sales_requests`, ManyChat signals (location, register interest, visit request) | clients |
| Called us / We called / Call connected | Maqsam calls linked to the client: inbound, outbound, and `status = 'completed'` (Maqsam `completed`/`serviced`, with talk time) | clients |
| Booked an appointment | an `appointments` record created in the window | clients; 🔗 when made from a task linked to this broadcast |
| Visit recorded / Reservation recorded | a `visits` / `reservations` record created in the window | clients; nothing is assumed from a passed appointment date |

**The broadcast's message** is the ManyChat template the recipients received after tagging, identified by its ManyChat template identity (`_oid`) shared across recipients. A stray template to a few people (a different identity) is not it.

**Time window.** Activity counts from each client's send time over a window the manager picks (3, 7, 14 or 30 days; saved per broadcast, `alk_broadcast_set_window`). The send time is, in order: the message in that client's own chat; ManyChat's send time for the broadcast; (labelled as an estimate) another recipient's message time; (labelled) the tagging time. The page says how many clients use an estimate.

**After versus linked.** Everything is "after": the same client did it later, which is not proof the broadcast caused it. "Linked" (🔗) means a ManyChat bot request or a follow-up task that carries this broadcast's id, or an appointment made from such a task. A client who had an appointment open before the broadcast is marked.

**By button.** One row per button of the template (untapped ones too), then "No button tapped". A client who tapped two buttons is in both rows. The columns are what those clients did later (client-level). Any count opens the clients behind it.

**Needs follow-up** (defined in `alkhoyool_private.broadcast_rows`):
- *Asked for a call — no call attempt since*: asked for Sales, a call or a visit; no outbound call after the request, no connected call, no booking, no task with a result.
- *Tapped — not contacted, no open task*.
- *We called — not reached*: outbound calls, none connected, no booking.
- *Wrote — no staff reply*: no Live Chat message from the team after their message.
- *Appointment passed — outcome not recorded*: date passed, status still open, no visit.
- *Data still being collected*.

**Client list**: delivery and response, every button with its time, later activity, the client's stage and status, owner, and next follow-up (date and person).

**Freshness** is shown in two separate parts: the collector (heartbeat, last completed cycle, queue) and this broadcast's data (when ManyChat's lists were last read, how many chats were read since the send, how many have new activity being collected). The report refreshes every 3 minutes while the page is visible. The list shows stored totals (recomputed when older than 15 minutes, up to 20 per open).

### ManyChat send status

ManyChat's broadcast screen lists, for each broadcast, the contacts it was sent to, delivered to, read by and clicked by. The app reads those lists through the collector's existing ManyChat session (internal UI calls, read only):

1. `broadcasting/loadHistory` (GET): ManyChat broadcasts, newest first. A broadcast belongs to an app broadcast when its targeting filter has **Tag is** that broadcast's tag id and it sends a message (ManyChat reports delivery for it). Actions-only broadcasts that target the tag, such as the team's field updates, are ignored (migration `20261015180000`). Saved in `alk_broadcast_posts` (send time, aggregate stats).
2. `subscribers/search` (POST) with `content:<sent|delivered|read|clicked>_<message id>|<content holder>`, 40 contacts a page. Saved per contact in `alk_broadcast_contact_states` with when we first saw each state (ManyChat gives no per-contact times) and the contact's last interaction.

Totals matched ManyChat exactly on 15 October (Samma-OldCst-2: 366 / 314 / 230 / 120), and Delivered ⊂ Sent, Read ⊂ Delivered, Clicked ⊂ Read.

Status lists are re-read every 10 minutes for 6 hours after the send, every 30 minutes for 2 days, then every 3 hours until the window + 2 days. ManyChat broadcasts are looked for every 20 minutes until found, then every 3 hours.

**Failure codes on a message** (`model.error_code`, from ManyChat's own app code): 0 undeliverable, 1 the number is part of a Meta experiment, 2 Meta chose not to deliver, 3 something went wrong. ManyChat shows any of them as "Message failed to send". On 15 October all 20 messages with code 1 or 2 were in ManyChat's sent list and none was delivered. One message with code 0 was delivered and tapped, so a code is "failure reported", and a tap on the exact message outranks it.

**Not available:**
- Per-contact times for delivered/read (only when we first saw the state).
- Before the collector reads the lists: delivery states show "Not available yet" and undelivered recipients are "Unknown".

## Safety

- **Capability manifest** `config/manychat-tags.json`:
  - `tagWritesEnabled` (true since activation on 11 October 2026).
  - The server switch `ALKHOYOOL_MANYCHAT_TAGS_ENABLED=true` is also required.
  - So is the key `MANYCHAT_API_KEY`, which must start with `1569714:`.
- **Network allowlist** `src/lib/isolation/manychatTags.ts` permits only:
  - `GET /fb/page/getInfo`
  - `GET /fb/page/getTags`
  - `POST /fb/page/createTag`
  - `POST /fb/subscriber/addTag`
  - `POST /fb/subscriber/createSubscriber`
  - `GET /fb/subscriber/findBySystemField?phone=+…` (phone only)

  Sending, removing tags and custom fields stay blocked.
- **Permissions:**
  - Every database function requires a Sales manager.
  - The claim and finish steps are service-role only.
  - The tables have row-level security and no direct grants.

## Activation (separate, owner-authorized)

1. Apply the migration (single version, history row).
2. Set `tagWritesEnabled: true`, run `node scripts/generate-runtime-bindings.mjs`, and deploy.
3. On the Vercel project, set `ALKHOYOOL_MANYCHAT_TAGS_ENABLED=true`. `MANYCHAT_API_KEY` is already set.
4. Test on one contact: create a broadcast for the owner's test client, add the tag, and check it in ManyChat.

## Checks

- `node scripts/broadcast-tags/database-checks.mjs` (13 PGlite checks: audiences, tagging, groups, missing contacts, cap)
- `node scripts/broadcast-tags/reporting-checks.mjs` (9 PGlite checks: ManyChat send status, all taps, typed replies, anchors, calls/bookings/visits/reservations, follow-up groups, collector status jobs, watch tiers)
- `npx vitest run src/lib/broadcasts` (branches and client filters)
- `node --test scripts/manychat-mirror/watch-checks.mjs` (watch share, status step)
- `npx vitest run api/_lib/manychatTags src/lib/isolation`
- Preview: `/broadcasts-preview.html` (synthetic data, nothing sent)

## Contacts the Inbox does not list (migration `20261012143000`)

The ManyChat collector finds conversations through ManyChat's Inbox thread list. Contacts the app creates through the API never appear there. On 11 October, 39 of the 117 people who tapped Samma-OldCst-2 were therefore invisible to the app; ManyChat Contacts filters confirmed it (broadcast tag AND campaign tag AND "Opted-In Through API").

`alk_manychat_watch` lists contacts the collector reads by ID:
- contacts the app created, for 30 days;
- recipients of a broadcast tagged in the last 8 days whose conversation the collector never read.

Since migration `20261015160000`, each collector run starts with up to 4 watched contacts (`watchPerCycle`), before the Inbox scan, so an Inbox backlog cannot starve them (on 15 October it had: 130 watched contacts were overdue). Order: contacts ManyChat shows as active since our last read (`manychat_activity`, from the broadcast status lists), contacts never read, then app-created contacts — every 30 minutes while they wrote in the last 3 days, otherwise every 4 hours. Their messages then reach the mirror, broadcast results and Level Zero like any other conversation. Checks: `node --test scripts/manychat-mirror/watch-checks.mjs`.

**ManyChat's "Clicked"** counts unique people. The template flow adds the campaign tag (e.g. `Samma-OldCst-2`) when someone taps, so "Clicked" equals the contacts with both the broadcast tag and the campaign tag.

## Tag rules, a cap, and "any earlier broadcast" (migration `20261012213500`)

- **Client tags** (the clients' own tags, as in Sales → Clients): each tag can be set to Any, **Has** or **Not**. **"هذه الوسوم فقط"** keeps only clients with no tag besides the "Has" ones. Examples: "بنك الأرقام" only; "بنك الأرقام" but not "متابعة المبيعات". The rules work with or without other Sales filters and are saved in the broadcast's filter (`tagRules`), so re-running the filter later gives the same audience.
- **Max recipients**: after the skip rule, the app keeps a stable random sample of at most this many (`p_max`, `cap_limit`/`capped_out`). The rest stay free for the next broadcast. Combined with groups, e.g. max 800 in groups of 200 gives 4 tags.
- **Never twice** (migration `20261013093000`): a client already in any broadcast, prepared or tagged, is always left out (by contact and by client), whatever the filters. A trigger on `alk_broadcast_recipients` enforces it on every path. A failed tag does not count. The skip menu was removed.
- With a cap, clients without a ManyChat contact are not recorded for creation, because the cap already chose the audience.
- **Stored results** are cleared whenever a broadcast's status, recipients or tag time change, and the list refreshes up to 20 broadcasts per open (migration `20261013093000`). Before this, a group whose totals were computed mid-tagging kept showing them.
