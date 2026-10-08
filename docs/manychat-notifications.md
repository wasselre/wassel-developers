# Unified-number incoming notifications

The ManyChat mirror keeps its existing system-owner permission boundary. New WhatsApp incoming messages create one notification event per source event. Closed chats still reopen through the existing inbox state calculation. Native-number records and message pipelines are unchanged.

The migration establishes a cutover time. Only INSERTs with an incoming WhatsApp message timestamp after that cutover count as unread. Toasts and device push additionally require a source timestamp within 15 minutes, so delayed sync after an outage preserves unread messages without a burst of stale alerts. Imported history before the cutover, retries (UPDATEs), multipart repetitions, reactions, outgoing messages and system events do not notify. The event sequence is allocated under a transaction advisory lock so polling cursors cannot pass a slower, uncommitted insert.

Read state is persisted per app user and contact. The browser submits only incoming source keys it has loaded. An incoming message racing a read stays unread. Older read requests cannot roll back a newer watermark. Hidden/unfocused tabs and users scrolled into older history do not auto-clear incoming messages.

An app-level feed polls every five seconds while visible, wherever the user is in the app. Its first fetch silently seeds the cursor. Later events produce a toast with the CRM client name and message preview. Granted browser notifications deep-link to the exact unified conversation. Transient failures preserve the cursor; logout discards late results. The existing WhatsApp header badge combines native chats and unified pending conversations, marks unified entries with their number, and opens their exact contact even beyond the first contacts page.

The list uses Wassel's unread presentation: cream background, copper avatar, bold name, darker preview and a 99+ count cap. Opening the chat and successfully loading its newest messages clears the viewer's unread count. The header's waiting state additionally requires the latest message to be incoming; reading removes that badge even before a reply is sent.

Notification routing prefers the linked client's owner when they can access this unified inbox (an active system owner). Otherwise it uses the configured authorized inbox user, then a deterministic active system owner. This change grants no broader ManyChat access to sales roles.

## Device push prerequisite

Device push is independently gated by `alkhoyool_manychat_notification_settings.device_push_enabled` (default false) and the existing `push_builtin_settings.whatsapp_inbound_enabled`. When both are enabled, the insert trigger queues one `whatsapp_inbound` push with a stable dedupe key and unified deep link. It does not enable any worker, cron or provider. Browser notifications are suppressed in favor of server push only when this gate is enabled and the device is subscribed.

Current read-only preflight found zero subscriptions and no builtin push settings. Closed-app delivery requires independent VAPID settings, a reviewed cloud push-delivery service, and the user's explicit device permission. Those are separate activation prerequisites; never turn on the inherited general worker as a shortcut.

## Verification and release

- `node scripts/manychat-notifications/database-checks.mjs`: real local Postgres/PGlite migrations, replay/backfill, routing, read races, per-user state, reopen, push gates, and permission denial.
- `npx vitest run src/lib/manychatNotifications/feed.test.ts`: initial silence, retry cursor, overlapping calls/logout, and safe deep links.
- DEV-only `/manychat-notifications-preview.html`: synthetic inbox, header badge, incoming-message simulation, Arabic/English, exact-contact navigation and unread styling.
- `node scripts/verify.mjs --full` before migration release.

The migration remains unapplied until an explicitly authorized migration release. Reconcile live migration history, acquire the Alkhoyool release lock, apply only this scoped migration, deploy the app, and verify on the bound project. Existing collector INSERTs then produce notification events without a collector redeployment. Start the device-push gate only after independently verifying its cloud delivery path.
