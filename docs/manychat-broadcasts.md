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

## Results

For each recipient, during the 7 days after their tag was added:

| Result | Where it comes from |
|---|---|
| Broadcast seen sent | the first ManyChat template sent to them after tagging began (mirror) |
| Tapped a button | their reply to that exact message (`model.reply._mid`); the text is the button |
| Used the bot | replies to other bot messages (lists, menus) |
| Wrote | messages without a reply context (typed text, voice, photos) |
| Asked for Sales | `alk_sales_requests` |
| Registered interest | ManyChat signals `register_interest` / `visit_request` |
| Called us | inbound Maqsam calls linked to the client |
| Booked | appointments or visits created for the client |
| Did nothing | tagged, and none of the above |

Totals are stored on the broadcast. Opening a broadcast recalculates it. The list recalculates up to five broadcasts older than 15 minutes, and stops recalculating 8 days after tagging. On production data the results for 2,000 recipients take under a second.

**Not available:**
- WhatsApp delivered and read status (ManyChat shows only totals in its broadcast screen).
- Taps on link buttons, which open a website instead of replying.
- A recipient who never reacts is never seen receiving the message, so "seen sent" counts only people who reacted.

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

- `node scripts/broadcast-tags/database-checks.mjs` (10 PGlite checks; per-button results since migration `20261011234500`)
- `npx vitest run api/_lib/manychatTags src/lib/isolation`
- Preview: `/broadcasts-preview.html` (synthetic data, nothing sent)

## Contacts the Inbox does not list (migration `20261012143000`)

The ManyChat collector finds conversations through ManyChat's Inbox thread list. Contacts the app creates through the API never appear there. On 11 October, 39 of the 117 people who tapped Samma-OldCst-2 were therefore invisible to the app; ManyChat Contacts filters confirmed it (broadcast tag AND campaign tag AND "Opted-In Through API").

`alk_manychat_watch` lists contacts the collector reads by ID:
- contacts the app created, for 30 days;
- recipients of a broadcast tagged in the last 8 days whose conversation the collector never read.

After its Inbox scan, each collector run reads up to 5 watched contacts (details and messages; `watchPerCycle`), each about every 30 minutes. Their messages then reach the mirror, broadcast results and Level Zero like any other conversation. Checks: `node --test scripts/manychat-mirror/watch-checks.mjs`.

**ManyChat's "Clicked"** counts unique people. The template flow adds the campaign tag (e.g. `Samma-OldCst-2`) when someone taps, so "Clicked" equals the contacts with both the broadcast tag and the campaign tag.

## Tag rules, a cap, and "any earlier broadcast" (migration `20261012213500`)

- **Client tags** (the clients' own tags, as in Sales → Clients): each tag can be set to Any, **Has** or **Not**. **"هذه الوسوم فقط"** keeps only clients with no tag besides the "Has" ones. Examples: "بنك الأرقام" only; "بنك الأرقام" but not "متابعة المبيعات". The rules work with or without other Sales filters and are saved in the broadcast's filter (`tagRules`), so re-running the filter later gives the same audience.
- **Max recipients**: after the skip rule, the app keeps a stable random sample of at most this many (`p_max`, `cap_limit`/`capped_out`). The rest stay free for the next broadcast. Combined with groups, e.g. max 800 in groups of 200 gives 4 tags.
- **Never twice** (migration `20261013093000`): a client already in any broadcast, prepared or tagged, is always left out (by contact and by client), whatever the filters. A trigger on `alk_broadcast_recipients` enforces it on every path. A failed tag does not count. The skip menu was removed.
- With a cap, clients without a ManyChat contact are not recorded for creation, because the cap already chose the audience.
- **Stored results** are cleared whenever a broadcast's status, recipients or tag time change, and the list refreshes up to 20 broadcasts per open (migration `20261013093000`). Before this, a group whose totals were computed mid-tagging kept showing them.
