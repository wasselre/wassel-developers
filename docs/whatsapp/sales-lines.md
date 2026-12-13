# Salespeople's WhatsApp lines and "Send project"

Owner decisions, 11 October 2026. Migration `20261011140000_sales_lines_project_send.sql`, route `/api/whatsapp/send-project`.

## Lines

A salesperson's own number is a WAHA session on the existing gateway. It is linked by pairing code: WhatsApp → Linked devices → Link a device → Link with phone number instead. Each line has:

- an `app_whatsapp_connections` row: its name, purpose `sales`, `expected_phone`, and `owner_user_id`, which a Sales manager sets in Settings → WhatsApp. This row is what approves the line: server egress and the device list accept only lines their company's registry has opened, so no line is named in the repository and a new one needs no deployment;
- an active `whatsapp_numbers` row with `is_operations=false`, written when the line is activated.

The line is **ready** only when it is paired with its registered phone, approved for inbound, and active. Without an active row the gateway would send on the default line, so a line that is not ready never sends.

### Relay tenant and session names

The optional **server-only** `APP_WHATSAPP_TENANT` matches `[a-z][a-z0-9]{1,15}`. `api/_lib/whatsappTenant.ts` turns it into `app_<tenant>_`; with no tenant, the prefix remains the legacy `app_`. The outer rule in `config/whatsapp.json` remains `sessionPrefix: "app_"`, and no `VITE_` variable exposes the tenant.

The authenticated `/api/whatsapp/session?mode=tenant` response supplies `{ tenant, session_prefix }`. Normal status responses carry these fields too. `src/lib/whatsappSetup` uses that response to propose `app_<tenant>_<line>` for a new draft; it never rewrites a saved name. Both the session endpoint and `createSession` refuse a newly created session outside the configured prefix. Existing lifecycle actions and registered legacy names such as `app_sales` remain valid.

The relay filters its session list, and `listDevices` additionally keeps only own-prefixed or registry-approved names. Server egress uses `permitsTenantSession` before the registry: own-prefixed and unqualified legacy names can proceed to the registry check, while a name shaped as another tenant's session is refused before any gateway call. A malformed tenant fails closed. One unavoidable ambiguity remains: an old qualified name such as `app_rep_ahmed` has the same shape as a tenant-qualified foreign name, so it is refused by the tenant check when a tenant is configured, even though `listDevices` can retain it as a registry-approved legacy row. Such a line needs an explicit reviewed migration decision, not a relaxed egress rule.

## Sending a project from a task

Every follow-up task has **Send a project on WhatsApp**:

1. The project is pre-selected: the task's, else the client's main project.
2. If the project has a price list, the panel asks **«إرسال قائمة الأسعار معه؟» نعم / لا** (see [Price lists](#price-lists)). The send buttons stay off until the salesperson answers.
3. The salesperson presses **Send in Arabic** or **Send in English**. One press sends; apart from the price-list question there is no confirmation step.
4. The send runs in the background (`src/lib/projectSend/background.ts`). The salesperson can complete the task or leave the page straight away. A toast reports the result, and a dropped connection is retried with the same reference, which the server never sends twice.

The salesperson cannot see or change the message or the files here. The send uses the project's saved message and saved files from Project messages, plus the price list only when the answer is «نعم».

### Price lists

Owner decision, 13 October 2026: price lists are not sent to everyone.

- A **price list** is any of the project's sendable files whose name contains «أسعار», «اسعار» or "price" (`src/lib/projectSend/priceList.ts`). Today that is SAMA's «قائمة الاسعار المعتمدة».
- The question is asked on every send. The answer resets after each send and when the project changes. Projects without a price list are not asked.
- «لا» sends the saved files without any price list, even one a manager added to the saved files in Project messages. «نعم» adds the price list after the saved files; if that would pass 6 files, it takes the place of the last saved file.
- Renaming the file so its name no longer says prices turns the question off.
- The server is unchanged: the price list is already one of the project's sendable files, so `app_project_send_prepare` accepts it.

What the server does:

- **Checks everything** (`app_project_send_prepare`):
  - the caller's own ready line;
  - the client's phone;
  - the task belongs to that client;
  - the files are the project's sendable files;
  - at most 30 project sends per line per hour;
  - a reference, so the same press never sends twice.
- **Checks the conversation rule** (`authorizeWhatsappSend`), the same as every other send.
- **Sends the text, then each file**, 3.5 s apart, from storage links signed on the server. A page refresh cannot cut the send short.
- **Records every part** in `chat_messages` and `activity_log`, the send in `app_project_sends`, and `project_sends` on the task.

## Project messages

Settings → Sales → **Project messages**:

- One message per project, in Arabic and English (no AI).
- Up to 6 files, sent after the text in the chosen order. The defaults are the brochure, then the hero image.
- **Sendable files** are the project's own PDFs and images, up to 16 MB, not archived, not internal or restricted, never floor plans.
- Editing needs `workspace.settings.manage`.
- Projects with no seeded text start empty.
- Only SAMA has files today. Its price list is not in the saved files; it is offered per send (see [Price lists](#price-lists)).

## Measuring the line (option A)

A message on an owned sales line is captured by Level Zero, like the official line:

- The client is found or created by phone. A new client is the line owner's, with the first call and the reply, whichever of the three paths brings the message first: the webhook, the capture queue or an ad (migration 20261214130000, owner's rule of 13 Dec 2026).
- The reply deadline starts at the first message. Off shift, the deadlines of the first call and of the reply count from the owner's next shift, plus the company's own target for each.
- On leave the client stays the owner's. The cover, or without one the person on duty, makes the first call and gets the reply.
- The owner is gone (not active, not a Sales member, or no clients view): new clients go to the person on duty, and what is still open is handed on at once. Clients already theirs stay.
- The open first call and the reply are always with one person, who keeps them until they are done. Only somebody who goes on leave or is gone hands them on.
- The app lets anybody who may open the conversation answer on that line; the line itself is not asked.
- A client who already has an owner is answered by that owner, also on another employee's line (migration 20261216120000, rule of 13 Dec 2026); only a client without one goes by the line.
- A message sent from the phone is the line owner's reply; one sent from the app is the reply of whoever sent it.

- On leave, a known customer's reply goes to the cover or the person on duty too, also without an open first call (migration 20261214220000).

The company number is `waha:<session>`, so these deadlines are reported separately from the official line's.

## People linked to a client

A wife, a father, a representative: the section "Linked people" (الأشخاص المرتبطون) on the client's Profile tab (migration 20261216125000; the assistant's half is 20261216130000, in the same release).

- **Their chat is never the client's.** The link is only in `app_client_people`; a trigger keeps `client_link` empty on their chat and calls, whoever writes it. The assistant is off there, no reminder of the client goes there, and each person's stop is their own.
- **No new client.** A message, an ad message or a call from a linked number makes none (`sales_intake`, `mos_capture_ad_acquisition`). A form they fill in themselves makes their own profile. With a profile of their own they are an ordinary client, and the link stays.
- **Who answers:** on a shared line as for the client (their owner first); on a salesperson's own line the line's owner. A number linked to two clients goes by the usual routing, and the employee says which client it is about.
- **Who sees what:** who may see the client's conversations reads the person's messages on the Sales lines, never those on another department's. The chat itself is in their list only when every line its record names is a Sales line, because the record keeps the newest text of each line; one new message on another line takes it out. Whoever must answer such a chat does so through the open reply. Who only has to answer learns which employee the client is with, never the client's name.
- **When the client moves** to another employee, the linked people and a waiting reply go along.
- A chat whose id hides the number is recognised only when its record knows the number.

## Answering a reply to a colleague's client

Whoever is given a reply may read that one conversation and answer it, without seeing the client otherwise (migration 20261214220000, owner's rule of 13 Dec 2026). "Open conversation" then opens a small window of its own (`OpenReplyWindow.tsx`) instead of the full conversation.

- **Who and how long:** the person the reply is assigned to, until it is closed or handed on. After their own answer, 30 more minutes.
- **What:** the messages on Sales lines, older ones and files included, and text on the line the customer wrote to. No files, templates, projects, scheduled messages, status, tags, flows or undo of a stop: the window names the client's salesperson for those.
- **No read rule changes.** Many rules ask only whether a person sees the conversation's record, so the record and its messages stay unreadable. Three functions answer instead, and ask at every call whether the reply is theirs: `app_open_reply_access`, `app_open_reply_messages`, `app_open_reply_file`.
- **On the server** `authorizeWhatsappSend` asks the first one only where a route passes `replyLine`: a text sent now (`api/haberchat/messages.ts`) and marking read (`api/whatsapp/cloud-read.ts`). Every other route refuses, because it doesn't pass it.
- The first opening is written on the reply, with who and when.
- It needs contact capture (`settings.capture.enabled`): without it no replies are recorded, so there is nothing to open.

## Tests

- `node scripts/test-open-reply-access-database.mjs`: who may read and answer a reply, when it ends, and every other door tried and shut.
- `node scripts/product/rendered/openreply.mjs`: the answer window at three sizes in Arabic and English.

- `node scripts/test-sales-lines-database.mjs`: 5 PGlite checks.
- `node scripts/test-line-owner-database.mjs`: whose a new client of a person's line is, on every migration. The on-shift, off-shift and leave cases by each path are in `test-whatsapp-capture-database.mjs`.
- `npx vitest run src/lib/isolation`.
- `npx vitest run src/lib/projectSend/priceList.test.ts`: which files count as a price list and which files each answer sends.
- Preview: `/project-send-preview.html` (synthetic data, nothing sent).

## Adding a line (runbook)

All of this happens in Settings → WhatsApp, and needs the Technical workspace's `connections.manage` permission (system owners have it). Nothing is deployed and no SQL is written.

1. Add a line: the setup proposes `app_<tenant>_<line>` when the server has a tenant, or a legacy name such as `app_rep_<name>` otherwise. Enter its phone and purpose and save it. A Sales manager sets the owner.
2. **Open line for pairing** (`app_whatsapp_pairing_set`). This approves the line for the gateway.
3. Create the session, then request the code. The owner enters it on the phone within about 2 minutes.
4. When the status is `WORKING`, **Confirm link and activate line**. The server checks that the gateway reports the registered phone, then `app_whatsapp_line_activate` sets `paired_phone` and `inbound_enabled` and writes the `whatsapp_numbers` row. The company's first sales line becomes its default.
5. Test one incoming message and one project send to an approved test number.

**Pause line** takes it out of messaging and lets it be edited; open and activate it again to bring it back.
