# When a WhatsApp line goes down

A session that is not WORKING is a line down. Before this, a company was not told: connection health read the registry alone, so a logged-out line stayed "ok", and the assistant's messages failed one by one. Migrations `20261102600000_whatsapp_line_state.sql` and `20261102600100_assistant_waits_for_line.sql`.

## Is a line down?

```sql
select * from app_whatsapp_line_state;      -- one row per line that anything has reported on
select * from app_channel_health;           -- what the alert reads
select * from system_alerts where kind like 'level_zero_channel:whatsapp:%' and resolved_at is null;
```

`down_since` is the start of the outage and is empty while the line is up. `status` is what was last seen, `last_good_at` the last time anyone saw it WORKING, and `recovered_at` when the last outage ended.

## One writer of health state

`app_whatsapp_line_observe(session, status, source, at, detail)` is the only writer of the status and outage columns. The new `detail` argument is optional (`NULL` for existing callers), and the signed webhook passes `payload.data` through it. The observer ignores a session that is not a line, orders reports by when they were seen so a late webhook retry cannot undo something newer, and never raises. Any WORKING ends the outage, however the line came back.

### Why the line failed

Migration `20261112700300_whatsapp_line_failure_kind.sql` maps `detail.reason` with `_waha_failure_kind`:

| WAHA reason | `failure_kind` | Re-link? |
| --- | --- | --- |
| `TemporaryBan`, or reason 402, 403 or 406 | `banned` | No |
| `ClientOutdated`, or reason 405 | `outdated` | No |
| `LoggedOut`, or reason 401 | `logged_out` | Yes |
| Any other or missing reason | `NULL` | Only when the status asks for a scan |

`failure_detail` retains the reason and its derived `expires_at`; a ban's `Expire` is nanoseconds relative to the event time. `failure_at` records when that reason was seen. A late reason can annotate the current outage without moving `status`, `status_at` or the source, and cannot replace a reason already recorded. WORKING clears all three failure fields.

`app_whatsapp_line_down_state`, `app_whatsapp_lines_down` and the health detail expose `failure_kind` and `banned_until`. `DownLine` carries the same two fields. A ban or an outdated gateway never asks for a re-link; a logout does. Reason-specific banner labels live in `src/lib/whatsappLine/labels.ts`, used by `src/components/chat/WhatsAppLineBanner.tsx`, rather than in the server adapter.

`restart_outcome` and `app_private.whatsapp_line_restart_lock` reserve the automatic-restart lock: once a restart sourced as `automatic_restart` lands on `SCAN_QR_CODE`, the lock stays on until WORKING, including through later non-WORKING reports. **There is no automatic-restart caller in this repository.** Settings restarts are manual and do not take the lock; no watchdog or worker was added.

| Who reports | When | `source` |
| --- | --- | --- |
| The signed webhook | every `session.status` | `webhook` |
| The signed webhook | a message, at most once a minute per line: a message proves the line is up, and this heals a lost WORKING event | `message` |
| A person's send | a refusal from the gateway, or no answer | `send` |
| Assistant delivery | the status it reads before sending | `delivery` |
| Settings → WhatsApp | each status read | `settings` |
| The device list | what the gateway listed | `devices` |
| Activation | the gateway just proved the line WORKING | `activate` |
| The control plane | an accepted `POST /api/whatsapp/line-probe` observation | `probe` |

The probe uses the line-service HMAC signature and timestamp checks; a replayed `event_id` is acknowledged without observing the line again. Replays are recognised in the database by `app_whatsapp_line_probe_observe` (`20261112701100`), so every server instance sees them. Each line keeps the ids of the last ten minutes in one row of `app_whatsapp_line_probe_seen` (twice the five-minute signature window), trimmed on every write. An observation that could not be stored raises and rolls back its id, so it remains retryable; a stale probe (the line already has a newer state) is acknowledged with `applied: false` so it is not retried forever.

A failed report never fails the webhook: it goes to `haberchat_webhook_dlq` and WAHA gets its 200.

A gateway that does not answer is `UNREACHABLE`. That takes two failures in a row (a send and a status read, or two status reads), so a passing network fault does not become an outage.

### What the tick does not do

`app_ops_tick` runs inside Postgres and cannot reach the gateway. It reads this state; it does not probe. The only way it could probe is `pg_net` with the gateway's address and key in the database, or a new service endpoint and secret, and either is a capability change that needs its own review.

So a gateway that dies whole sends no `session.status`, and nothing notices until a send fails, someone opens the app (the device list) or someone opens Settings → WhatsApp. A logout, a device removed or a stopped session do send one, which is the failure this was built for. Silence is deliberately not an outage: a quiet line at night looks the same as a dead gateway.

Nothing restarts a line either: this product has no watchdog. So no message here may say the system is bringing a line back.

## What happens to a dead line

The grace period (`grace_minutes`, 3 by default) keeps a restart silent. Past it, on the next minute's tick:

- **One system alert per line**, kind `level_zero_channel:whatsapp:<session>`, through the existing `health_tick`. It shows on the manager board with the other connections.
- **One in-app notification per person** (`kind` `whatsapp_line_down`), in the header wherever they are in the app, and a browser push where the company has pushes on. Nothing else in the app reads a Sales notification row, so `WhatsAppLineNotices` is what makes it visible. The hourly "still down" reminder reaches the same people, but only by push.
- **A red banner** on Chats and across the Sales workspace: which line, since when, what to do. Someone with `connections.manage` gets the link to the settings; everyone else is told who to tell.

It never goes over WhatsApp: telling someone over the channel that just died cannot work.

**When the line is back**, the banner goes at its next read, and the next tick closes the alert and marks the notification read. Nobody has to do anything. The next outage gets its own alert and notification.

## What waits

Send gates act at once, with no grace: a message must not leave on a line that is restarting. Existing `wa_agent_block` reasons keep their order, followed by `line_down` and the reasons added by `20261112700500_whatsapp_agent_block_reasons.sql`:

- `line_paused_billing`: the line's wallet subscription is paused. New outreach waits; service replies to a customer who wrote in the last 24 hours remain allowed. The optional wallet objects are read only when they exist.
- `restricted_new_contact`: a restricted WAHA line may answer an existing chat but not start one.
- `window_closed`: an official line is outside the 24-hour customer-service window and needs a template.
- `new_contact_cap`: the daily new-contact cap, or the gentle cap during a newly live line's gentle period, has been reached. Both caps come from `app_whatsapp_line_service_settings` when that table exists.

`line_down`, `line_paused_billing` and `new_contact_cap` mean wait. They never suppress, cancel or fail queued work:

| Step | Any other reason | A waiting reason |
| --- | --- | --- |
| Intake (`wa_agent_enqueue`) | not queued | queued: the customer is answered when the line can continue |
| Claim (`wa_agent_claim`) | suppressed | left queued, and skipped so other lines carry on |
| Commit (`wa_agent_commit`) | suppressed | kept: the reply waits in the outbox |
| A colleague's answer (`wa_agent_review`) | not queued | queued |
| Delivery claim | cancelled | left pending, and skipped so other lines carry on |
| Delivery, once claimed | `failed`, which also stops the chat until a person resolves it | released back to pending (`app_wa_agent_delivery_release`) |
| Follow-up round | ends or waits | left out of the batch, with the existing recovery timing retained |

A wait records nothing against the customer: no failed row, no used-up turn, no lost round. A person's message, an opt-out and the reply cap still end the assistant's part during an outage. A send that got no answer stays `uncertain`, because it may have gone. `sendOnLine` exposes the same service-role-only block check to automated sends and returns `{status: 'waiting', reason}` instead of sending.

**A person's send** gets a clear error in their language: `/api/haberchat/messages` and `/api/whatsapp/send-project` answer 409 with `code: 'LINE_DOWN'` and the line, and the browser words it (`lineDownSendError`). The gateway has the last word: when the stored state says down, the send path asks the gateway first, so a lost webhook cannot stop someone answering a customer, and the answer heals the state. A failed bubble stays on the thread so they can retry.

**A workflow's message** has no queue, so it does not wait: it is skipped, shows as `line_down` in the run, and leaves nothing on the customer's thread. It is not sent later.

The scheduled queue's worker (`worker/src/runScheduledWhatsappJob.ts`) is off and has no line check. Add one before switching it on.

## A restriction is not a down line

Migration `20261112700400_whatsapp_line_restrictions.sql` stores `restriction_kind`, `restricted_until` and `restriction_seen_at` separately from the outage fields. Settings' explicit status read probes the session's `me` endpoint for `reachoutTimelock` and `messageCapping`. `readRestrictions` records `timelock`, `capped` or `capping_warning` through the service-role-only `app_whatsapp_line_restriction_observe`; no periodic probe or worker was added. An empty explicit reading or an expired restriction clears the stored restriction. A missing restriction field does not clear it.

The line stays WORKING and raises no down-line alert. An active timelock or cap appears as a separate restriction notice in the banner, saying that new chats are limited while replies still work. `isNewContactSendBlocked` calls `app_whatsapp_new_contact_send_blocked` before every WAHA send. A confirmed active timelock or cap refuses a chat with no inbound message on that line with 409 `NEW_CONTACT_SEND_BLOCKED`, before media resolution or a gateway request. If the state lookup itself is unavailable, the adapter logs a warning and permits the send so an outage in this extra check does not break the existing composer. An inbound message from the customer makes it a reply, which stays allowed. A warning alone does not block, and a line down still blocks replies through the existing down-line rules.

For the agent, `restricted_new_contact` and `new_contact_cap` keep new outreach distinct from `line_down`; replies to customers remain allowed.

Tenancy coverage is in `api/_lib/whatsappTenant.test.ts`, `api/_lib/__tests__/wahaTenancyRestrictions.test.ts`, `src/lib/isolation/whatsappTenant.test.ts` and `src/lib/whatsappSetup/{tenancy,client}.test.ts`. The database tests include the three failure shapes, late reasons, the restart lock, restriction/reply behavior and service-role-only access.

## Physical phone reminders

Migration `20261112700200_whatsapp_phone_reminder.sql` adds `app_whatsapp_line_phone_state`, keeping physical-phone activity separate from gateway health. `app_whatsapp_phone_reminder_sweep` considers only an outgoing `chat_messages` row with no `send_source` and no failed or gateway-generated `3EB0` id to be typed on the phone.

For a client phone, the configured `reminder_days` defaults to 10 and cannot exceed 13. At that point the sweep uses the existing in-app notification path to remind the registry's `app_whatsapp_connections.owner_user_id` and the line-alert recipients, once per line per cycle. It skips a line that is down.

A `wassel_cloud` phone produces no person notification. No typed phone activity for more than 12 days opens the system alert `whatsapp_cloud_phone_stale:<session>`; newer activity resolves it.

The latest `app_private.health_tick` calls the sweep only when `app_private.module_on('whatsapp_line')` is enabled, guarded by `to_regprocedure('app_private.module_on(text)')`. This adds no cron and does not replace `app_ops_tick`.

## Settings and permissions

| Key | Workspace | Opens | Seeded to |
| --- | --- | --- | --- |
| `whatsapp.alerts.recipients` (was Technical `connections.alerts.manage`, then `whatsapp.alerts.manage`; both still answer) | WhatsApp | Who is told, and the grace period: WhatsApp → Lines → alerts | every role holding `connections.manage`, carried over by `20261218400000` and `20261225300000` |
| `conversations.line_status` | Sales | The banner, also open to `connections.view` | every Sales role, the default role included |

Stored in `app_whatsapp_line_alert_settings`, through `app_whatsapp_line_alerts_save`, which logs to `app_access_audit`. With nobody chosen, or only people who left, it goes to the Sales supervisor (`ws_supervisor`), as other connections do.

## Checks

`api/_lib/whatsappLineDatabase.test.ts` runs the real migrations in PGlite. `api/_lib/__tests__/whatsappLineWebhook.test.ts`, `whatsappLineSend.test.ts`, `api/_lib/appAgent/lineDown.test.ts` and `src/components/chat/WhatsAppLineBanner.render.test.tsx` cover the rest.
