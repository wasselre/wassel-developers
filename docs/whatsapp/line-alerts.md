# When a WhatsApp line goes down

A session that is not WORKING is a line down. Before this, a company was not told: connection health read the registry alone, so a logged-out line stayed "ok", and the assistant's messages failed one by one. Migrations `20261102600000_whatsapp_line_state.sql` and `20261102600100_assistant_waits_for_line.sql`.

## Is a line down?

```sql
select * from app_whatsapp_line_state;      -- one row per line that anything has reported on
select * from app_channel_health;           -- what the alert reads
select * from system_alerts where kind like 'level_zero_channel:whatsapp:%' and resolved_at is null;
```

`down_since` is the start of the outage and is empty while the line is up. `status` is what was last seen, `last_good_at` the last time anyone saw it WORKING, and `recovered_at` when the last outage ended.

## One writer

`app_whatsapp_line_observe(session, status, source, at)` is the only writer of that table. It ignores a session that is not a line, orders reports by when they were seen so a late webhook retry cannot undo something newer, and never raises. Any WORKING ends the outage, however the line came back.

| Who reports | When | `source` |
| --- | --- | --- |
| The signed webhook | every `session.status` | `webhook` |
| The signed webhook | a message, at most once a minute per line: a message proves the line is up, and this heals a lost WORKING event | `message` |
| A person's send | a refusal from the gateway, or no answer | `send` |
| Assistant delivery | the status it reads before sending | `delivery` |
| Settings → WhatsApp | each status read | `settings` |
| The device list | what the gateway listed | `devices` |
| Activation | the gateway just proved the line WORKING | `activate` |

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

Send gates act at once, with no grace: a message must not leave on a line that is restarting. `wa_agent_block` answers `line_down`, after every other reason, and `line_down` means wait. Each caller treated any reason as final, so each one changed:

| Step | Any other reason | `line_down` |
| --- | --- | --- |
| Intake (`wa_agent_enqueue`) | not queued | queued: the customer is answered when the line is back |
| Claim (`wa_agent_claim`) | suppressed | left queued, and skipped so other lines carry on |
| Commit (`wa_agent_commit`) | suppressed | kept: the reply waits in the outbox |
| A colleague's answer (`wa_agent_review`) | not queued | queued |
| Delivery claim | cancelled | left pending, and skipped so other lines carry on |
| Delivery, once claimed | `failed`, which also stops the chat until a person resolves it | released back to pending (`app_wa_agent_delivery_release`) |
| Follow-up round | ends or waits | left out of the batch, and its two days count from when the line came back |

Nothing is recorded against the customer: no failed row, no used-up turn, no lost round. A person's message, an opt-out and the reply cap still end the assistant's part during an outage. A send that got no answer stays `uncertain`, because it may have gone.

**A person's send** gets a clear error in their language: `/api/haberchat/messages` and `/api/whatsapp/send-project` answer 409 with `code: 'LINE_DOWN'` and the line, and the browser words it (`lineDownSendError`). The gateway has the last word: when the stored state says down, the send path asks the gateway first, so a lost webhook cannot stop someone answering a customer, and the answer heals the state. A failed bubble stays on the thread so they can retry.

**A workflow's message** has no queue, so it does not wait: it is skipped, shows as `line_down` in the run, and leaves nothing on the customer's thread. It is not sent later.

The scheduled queue's worker (`worker/src/runScheduledWhatsappJob.ts`) is off and has no line check. Add one before switching it on.

## Settings and permissions

| Key | Workspace | Opens | Seeded to |
| --- | --- | --- | --- |
| `connections.alerts.manage` | Technical | Who is told, and the grace period: Settings → WhatsApp → Line alerts, and Workspaces → Technical | every role holding `connections.manage` |
| `conversations.line_status` | Sales | The banner, also open to `connections.view` | every Sales role, the default role included |

Stored in `app_whatsapp_line_alert_settings`, through `app_whatsapp_line_alerts_save`, which logs to `app_access_audit`. With nobody chosen, or only people who left, it goes to the Sales supervisor (`ws_supervisor`), as other connections do.

## Checks

`api/_lib/whatsappLineDatabase.test.ts` runs the real migrations in PGlite. `api/_lib/__tests__/whatsappLineWebhook.test.ts`, `whatsappLineSend.test.ts`, `api/_lib/appAgent/lineDown.test.ts` and `src/components/chat/WhatsAppLineBanner.render.test.tsx` cover the rest.
