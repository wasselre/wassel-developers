# ManyChat signals: clients, project interest, sales requests

Owner decisions, 11 October 2026 (plan: `reviews/manychat-to-app-build-plan.md` in the
coordination folder). Migration `20261011093000_alkhoyool_manychat_signals.sql`.
Replies are written in ManyChat; the app never sends them.

## What it does

The ManyChat mirror (cloud collector, every 30 s) already copies each contact's
tags and fields and every system event with its time: `tag_added`,
`user_cuf_set`, `assign`, … This migration turns those events into app data.

| Piece | Behaviour |
|---|---|
| **Clients** | Unchanged Level Zero capture: an inbound WhatsApp message finds the client by the standard phone (`ksa_phone_canon`), creates one if none, and reports an exception if several share it. Plus the extra steps below. |
| **Signals** (`alk_manychat_signals`) | A ManyChat **tag ID** or **field ID (+ value)** maps to a meaning, an optional project, model and campaign. Mapping by ID, never by name: SAMA's "back"/"no thanks" add a tag *named* «…مبيعات», and its "talk to sales" adds «سما الخيول - مهتم». Seeded from the 11 October flow audit (147 rows). |
| **Meanings** | Interest levels: `project_view` 1, `location` 2, `register_interest` 3, `visit_request` 4, `sales_request` 5. Also `maintenance`, `campaign` (no level: broadcast tags are added when sent), `registration_name`, `registration_phone`, `ignore`. |
| **Signal events** (`alk_manychat_signal_events`) | Each mapped event once (idempotent), with client, project, model, campaign. It is also the client's timeline. A contact linked later (new client, phone change) moves its events to the client. |
| **Project interest** (`alk_client_project_interest`) | One row per client and project: highest level, the first time each level was reached, first/last time, model, campaign, number of sales requests. A signal without a project (e.g. SAMA's shared model tags) uses the contact's latest project-bearing signal. Interest never writes `main_project_id`, because a project change switches off "owner first" routing. |
| **Sales requests** (`alk_sales_requests`) | While capture is on, a `sales_request` signal opens a `sales_request` task. **Routing:** the client's owner if they hold `whatsapp_replies`, otherwise the least-busy holder. **Deadline:** from rule 1 (official WhatsApp), with an in-app notification. **Repeats:** a request while one is unanswered attaches to it. **Reply:** the first ManyChat message from a person (`bot = false`), a Call tap on the task, or an outbound call. A reply collected before its request answers it too. The task stays open until the result is recorded. |
| **Rule 1's clock** | Signal kind `mapped` = "any mapped sales request". The migration switches an unconfigured signal to it. Level Zero's rule is unchanged: until a request has been seen once, the first message starts the clock (flagged). |
| **ManyChat users ↔ members** | `alk_member_profiles.manychat_email` is entered per member (Members → member panel). ManyChat's team list (user ID, name, email) is stored in `alkhoyool_manychat_agents` through `alk_manychat_agents_import` (service role). Replies are credited when the emails match: `alk_contacts.responded_by`, the obligation it answered, and the sales request. A later email re-credits earlier replies. Users seen in messages and assignments are recorded with name only. |
| **Maintenance** | A maintenance tag cancels a new number's unanswered first call (`initial:`, last 24 h) with reason `maintenance`. It creates a `maintenance_request` task routed to Customer service (`role:customer_service`). Existing clients keep their sales work. |
| **Registration form** | The name replaces only an automatic name (the WhatsApp display name or the phone) on a client created from WhatsApp. A different phone is saved as **Other phone** (`other_phone`, a new client field). If that phone belongs to another client, the pair is listed for review instead (`alk_client_duplicates`). Nothing is merged automatically. |
| **Replying from the app** | Off: `alkhoyool_manychat_reply_settings` gates false. The composer only opens the chat in ManyChat. |

Every trigger catches its own errors and raises a `manychat_signal_failed` system alert, so the collector's insert never fails.

## Screens

- **Settings → Workspaces → Sales → ManyChat**
  - The mapping: filter, search, edit, delete.
  - Tags not mapped yet, with counts.
  - ManyChat users and their matched members.
  - Possible duplicate clients.
- **Members → member panel:** the ManyChat email.
- **Coverage → Service rules → official WhatsApp:** the signal option "Any sales request mapped in ManyChat".
- **Client → WhatsApp section** ("From ManyChat"):
  - Project interest cards.
  - Requests with reply time and person.
  - The plain-language timeline.
- **Sales Overview → Level Zero board:** the "Requests for a salesperson (ManyChat)" card.
  - On time against rule 1's target, median reply time, waiting requests.
  - Breakdown per person and per project, with late requests listed.

## Permissions

- **Reads** follow the client: `response_visible`, i.e. managers, or those who see the client's conversations.
- **Writes** happen only through RPCs:
  - `alk_manychat_settings_save` checks `workspace.settings.manage`, or `workspace.members.manage` for emails, and audits every save.
  - The backfills and the team-list import are service role only.

## Release

1. Take the release lock.
2. `node scripts/manychat-signals/release.mjs --dry-run`: the migration in a rolled-back transaction (seconds). Add `--with-backfill` to rehearse the backfills too; that holds the `records` trigger lock for the whole run, so use it only off-hours.
3. `--apply`, then `--backfill`:
   - Past events become interest.
   - ManyChat users are recorded.
   - Contacts with no client and a WhatsApp message in the last 90 days become clients, without tasks. Owner decision, 2026-10-11: only clients who arrive after capture starts get the first call. The function can still give first calls to an outage window if asked (`p_outage_from`).
4. `--verify`.
5. Push and deploy the UI, then unlock.
6. Import ManyChat's team list (emails) with `alk_manychat_agents_import`, and enter members' ManyChat emails.
7. Tasks and reply clocks start only when the owner turns Level Zero capture on (see `level-zero-go-live.md`).

## Tests

- `node scripts/test-manychat-signals-database.mjs`: 13 PGlite checks on the real migrations with synthetic data.
- `npx vitest run src/lib/manychatSignals`.
- Browser preview: `/manychat-signals-preview.html` (synthetic data; Arabic and English; desktop and 375 px).

## For the ManyChat team (not done by the app)

1. Add a shared «طلب موظف مبيعات» tag to every "talk to sales" step, then map it as a sales request.
2. Fix the SAMA tag names, the SAMA text (31 units / 151–343 m² → 17 units / 101–260 m²) and Diyar's place in the Arabic list.
3. Make the visit button notify sales.
4. Check the Zapier condition that uses the الخيول 58 tag in other projects.

## Go-live, 11 October 2026 (owner-authorized full release)

| Step | Result |
|---|---|
| Migrations | `20261011093000` (signals, interest, requests, Maqsam account per member, call→task link, task push) and `20261011110000` (sweep scope), each applied once with its history row |
| Backfill | 25,690 tag and 94 field events → 14,654 interest rows; 7 ManyChat users; 7 catch-up clients (no tasks) |
| Configuration (`scripts/manychat-signals/configure.sql`) | Backstop and quality reviews off. Official WhatsApp due 30 min after opening (08:30 / 16:30). Every other Sales member unavailable and off the roster, so Ahmed (`a.alnumani@alkhoyool.com`) holds every duty and gets every task. His Maqsam account and ManyChat user (6159586) are linked. |
| Capture | On since 2026-10-11 10:48 UTC; `task_scope.automatic_since` = the same instant |
| Jobs | `alk-ops-tick` every minute; `alkhoyool-maqsam-auto-import` every minute (runtime switch on; first run imported 18 calls and 4 recordings); `alkhoyool-maqsam-incoming-alerts` every 10 s (unchanged) |
| Reply sender | Off (gates false, Fly app suspended); the stale browser lease from 2026-10-08 was released |

ManyChat does not show teammates' emails, even to the owner. A ManyChat user is therefore linked to an email with `alk_manychat_agents_import` (user ID from messages and assignments, plus the email the member signs in with).

Still to do outside the app:
- **Live incoming-call alerts** need Maqsam's IVR webhook step pointed at `maqsam-incoming-alerts` with the Vault secret `maqsam_incoming_webhook_secret`, then one real call to confirm the call-ID path.
- **Each person enables push on their phone:** home-screen app → Profile → Enable this device.
