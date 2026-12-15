# The WhatsApp workspace «واتساب»

Owner decision, 15 Dec 2026: WhatsApp is its own workspace, holding both WhatsApp products. One is the Business
solution: salespeople's own numbers on the cloud phone (module `whatsapp_line`). The other is the official numbers on
Meta's platform (module `whatsapp_official`). Placement and page details come from the study
(https://claude.ai/artifact/LybGj53kY5XXXxzPtQVuS5).

Sales keeps its chat section, `/sales-workspace/whatsapp`.

## Address and sections

`/whatsapp-workspace/:section`. The code is in `src/pages/WhatsApp/`, with the page grants in
`src/lib/whatsapp/pageGrants.ts`.

Each section opens by its own key and shows only when the company has one of its modules.

| Section | Address | Opens with | Modules |
| --- | --- | --- | --- |
| «المحادثات» | `inbox` (and `inbox/:recordId`) | `whatsapp.inbox.view`, plus the chats record type | either product |
| «الحملات» | `campaigns` | `whatsapp.broadcasts.view` or `.send` | official |
| «القوالب» | `templates` | `whatsapp.templates.manage` | official |
| «الردود الآلية والمساعد» | `automations` (`?view=flows` or `assistant`) | `whatsapp.automations.view` or `.manage`; `whatsapp.assistant.view` | official for flows, `ai_agent` for the assistant |
| «الخطوط» | `lines` (`?view=wassel` «أرقام الموظفين» or `official` «الأرقام الرسمية») | Technical `connections.manage`, or `whatsapp.lines.*`, `whatsapp.usage.view`, `whatsapp.official.connect`, `whatsapp.alerts.recipients` | each page its own product |
| «إعدادات المساحة» | `settings` | `whatsapp.tags.manage` or `workspace.settings.view` | either product |

A section with nothing in it for this person is not shown. For example, «الردود الآلية والمساعد» is hidden when the
person holds the assistant key but the company has no `ai_agent`.

«جهات الاتصال والموافقات» and «الاستهلاك والتكلفة» come with step 3: the consent and usage pieces.
- Usage stays on the lines page and the broadcasts page for now.
- Coordinator decision, owner may reverse: an empty section is not shown before its piece is built.

## Old addresses

`/settings/whatsapp?tab=…&section=…` opens the matching section (`whatsappPathForSettings` in `sections.ts`):

| Old tab | Opens |
| --- | --- |
| `lines` and the aliases `numbers`, `add-line`, `official`, `alerts` | lines |
| `messages` / `templates` | templates |
| `tags` | settings |
| `broadcasts` | campaigns |
| `flows`, `ai` | automations |

Other query values travel with the redirect: a broadcast's `?template=&lang=` and the lines' `?view=`.

`/settings/whatsapp-numbers` and `/settings/whatsapp-ai` also open the workspace.

The Settings home card «خطوط واتساب» opens the lines section.

## Permissions

Migration `20261218400000_whatsapp_workspace.sql` changes no one's access.

Seventeen keys moved, and `app_private.permission_moves` records each move.
- Twelve Sales keys moved to new names:
  - `lines.assign`
  - `templates.manage`, `tags.manage`
  - `broadcasts.*`
  - `automations.*`
  - `assistant.*`
- Four Technical keys kept their names:
  - `whatsapp.lines.order`, `whatsapp.lines.cancel`
  - `whatsapp.official.connect`
  - `whatsapp.usage.view`
- `connections.alerts.manage` became `whatsapp.alerts.manage`, renamed `whatsapp.alerts.recipients` by `20261225300000` (both old names still answer through `app_private.permission_moves`).

A function, row rule, endpoint or screen that still asks for an old key under its old kind gets the answer of the new
key. In the database that is `app_private.can` and `public.app_user_holds`. In the browser it is `movedTwin` in
`src/lib/access/movedKeys.ts`. `scripts/product/check-access.mjs` accepts such a use when a move covers it.

Twin roles:
- Every Sales role that held a moved key has a twin here. A role that held only the chats keys has none: those
  people keep their chats in Sales, so an agent has one inbox, not two (review BW-3; coordinator decision, owner may
  reverse).
  - The twin follows its Sales role, as the Brokers twins do: same names, keys at the same scopes, same members.
  - The twin's members keep their Sales status.
  - The Sales default role's twin is this workspace's default role.
- Every Technical role that held a moved Technical key has a twin with its active members.
  - This twin does not follow the Technical role. From now on these keys are given in this workspace's Roles.
  - It gets only the moved keys, not workspace administration: Technical could not change Sales people's access
    before (review BW-4). The Sales twins (the manager's) and system owners administer this workspace.

Membership follows Sales. Each person's status here is their Sales status, also for someone who joined, was invited or
was removed after the split and has no row here yet (trigger `app_role_follow_members`, now on insert as well; the same
for Brokers, review BW-1). Removing someone from Sales takes away what this workspace gave them, the Technical keys
included.

The conversation keys (`conversations.*`) stay in Sales, because `conversations.view` also opens calls and decides
which clients a person sees.
- The chats section's own key, `whatsapp.inbox.view`, went to the twins of roles that held `conversations.view` and
  a moved key.
- The chats it shows are still the ones Sales `conversations.view` lets the person see.

Known edge case: a person who is not active in Sales but held a moved Technical key through Technical loses those keys.
This fails closed. The migration lists them in the `workspace_split` access record
(`technical_holders_not_active_in_sales`) so they can be granted again. The test company has none.

The workspace shows only in a company with at least one WhatsApp product (`whatsapp_line` or `whatsapp_official`,
`PAGE_NEEDS_ANY_MODULE` in `src/lib/modules/state.ts`, review BW-2); its sections check their own products.

The workspace has no teams (`NO_TEAMS_KINDS`). No module has `workspaceKind: 'whatsapp'`, so the kind itself is always
entitled. Each moved key keeps its old module, so a plan opens exactly what it opened before.

Checks: `node scripts/test-whatsapp-workspace-database.mjs` compares every old key's answer before and after for each
kind of person, then replays the migration.

## Lines and health (step 3, first piece)

An official line's health is kept current without a click, and read in one verdict.

- **Reading it again:** `refreshCloudLineHealth` (`api/_lib/whatsappCloud/activation.ts`) makes the same Meta read as
  the check, with an 8-second limit. It stores the facts through `app_whatsapp_cloud_line_health` (migration
  `20261218500000_whatsapp_line_health.sql`, service role only), including Meta's number status
  (`meta_status`: CONNECTED, FLAGGED, RESTRICTED…).
  - It never activates or opens a line, keeps any fact Meta left out, and refuses an answer for another number.
  - A closed line is skipped, since its calls to Meta are refused.
  - A refused read keeps its reason code (`health_error`, `health_error_at`, through
    `app_whatsapp_cloud_line_health_failed`) until a read works. A refusal of the line itself also marks it down, as
    a send does.
- **When:**
  - On the official lines' timer, for every company whose timer runs (`app-whatsapp-cloud-tick`).
    `app_whatsapp_cloud_due()` now also wakes for `app_whatsapp_cloud_health_due()`: open lines whose facts are six
    hours old, with no refusal in the last hour. `/api/whatsapp/cloud-tick` reads up to ten a round.
  - When the lines page opens on such a line (`POST /api/whatsapp/cloud-line` `{ action: 'health' }`, for holders of
    Technical `connections.manage` or `whatsapp.official.connect`, the keys that open the line rows).
  - On the test company only, when Meta reports a quality, name-review or account change. Meta sends those to the
    app's own callback. The webhook asks Meta again rather than trusting the payload, at most once a minute per
    account and kind of change.
- **The verdict** (`lineHealth` in `src/pages/WhatsAppCloud/format.ts`) is shown in an active line's status chip,
  «مفعّل · سليم». The reasons appear in one sentence under the line's head, each saying what to do.
  - «يحتاج إجراء»: a refused read of the line, a restricted, banned, flagged, disconnected or deleted number, low
    quality, or a declined or expired name.
  - «يحتاج انتباهاً»: Meta not answering the last read, medium quality, a name still in review, or facts older than a
    day with no refusal to explain them (not while they are being read again).
  - No verdict until Meta has rated the line.
- **Pausing** asks first (design standard P3.2), because resuming takes opening the line and a check with Meta. It
  holds the line's work rather than losing it: see "Pausing a line" below.
- Staff numbers (the cloud phone) already have their health: the line-down state, banner and alerts
  (`docs/whatsapp/line-alerts.md`).
- Tests: `src/pages/WhatsAppCloud/lineHealth.test.ts`, `scripts/test-whatsapp-line-health-database.mjs`.

## Pausing a line (step 3, after the business profile)

Owner rule, 15 Dec 2026: a full product, nothing deferred. Pausing an official line holds its work; nothing is lost.
Pausing is Wassel's own switch (`app_whatsapp_connections.pairing_enabled`, then `inbound_enabled`): Meta keeps the
number registered and keeps delivering customers' messages to the webhook. Migration
`20261218700000_whatsapp_pause_holds.sql`; `app_private.whatsapp_line_held` says which lines hold (a connection that
exists and does not take messages: paused, or opened and not yet checked).

- **Broadcasts:** a held line's waiting recipients are neither taken nor failed (`app_whatsapp_broadcast_claim`), and
  one taken just before the pause goes back to wait (`api/_lib/whatsappCloud/broadcasts.ts`). Once the line is active
  the same broadcast resumes; each batch of a turn reads its line again, so a pause mid-turn holds the rest. The
  broadcasts page shows «بانتظار الخط» and why on a broadcast that is due (`app_whatsapp_held_lines`, for people who
  see lines or broadcasts). A broadcast whose line row is gone still ends with its recipients failed; a recipient
  handed back after its broadcast was stopped is skipped (`app_whatsapp_broadcast_sent`).
- **Flows:** a held line's run keeps its status, state and wait (`app_whatsapp_flow_runs_due` skips it). A customer's
  answer to a question already asked is kept in `held_input` (the first one, as a choice counts once) and taken
  first when the line is active again, before a timeout; the release that moves the run on spends it. A message
  during the pause starts and replaces no flow, as the assistant does not answer it.
- **After a long pause:** Meta allows free-form replies only within 24 hours of the customer's last message. A held
  run resumed after that is handed to a person (`handed_off`, `line_paused_window_closed`), so the chat shows as
  waiting for a reply instead of the run failing unseen. The pause confirmation says so.
- **Customers' messages** are filed in the chats as on an active line (`api/webhook/whatsapp-cloud.ts`); stop and
  start words still count. The assistant is not asked to answer them, and the line is not marked working by them.
  Coordinator decision, owner may reverse: a reply hours later to a message from the pause would read as out of place.
- The official lines' timer does not wake for held work (`app_whatsapp_cloud_due`).
- Tests: `scripts/test-whatsapp-pause-holds-database.mjs`, `api/_lib/whatsappCloud/pauseHolds.test.ts`,
  `src/pages/WhatsAppCloud/BroadcastsPage.render.test.tsx`.

## Business profile (step 3, second piece)

What customers see when they open an official number on WhatsApp: the picture, the about line, the description,
address, email, up to two websites and the category. It lives at Meta; Wassel reads it and saves it back and keeps
no copy. Built to Meta's published Business Profiles and Resumable Upload references (read 15 Dec 2026), not
observed live.

- **Where:** a card «ملف النشاط على واتساب» under the chosen line on the official lines page, once Meta has the line
  active. Fields are edited in place; «حفظ لدى ميتا» saves only a change, then shows the profile as Meta now holds it.
- **Who:** WhatsApp `whatsapp.lines.profile` (migration `20261218600000_whatsapp_business_profile.sql`), given when
  the key is added to the roles that connect official numbers (`whatsapp.official.connect`); a replay never gives back
  a grant the owner removed. On its own it opens the official lines page read-only (`app_private.whatsapp_setup` and
  the `app_whatsapp_cloud_lines_profile_read` policy); saving, opening, checking and pausing keep their own checks.
- **The route:** `GET/POST /api/whatsapp/cloud-profile` (`api/_lib/whatsappCloud/profile.ts`), served while the switch
  `businessProfileEnabled` (`src/lib/isolation/whatsappCloud.ts`, on) and an official line route are on.
  - Meta's limits are checked before anything is sent: about 1–139 characters, description 512, address 256, email
    128, two `http(s)` websites, one of Meta's categories. The alcohol, gambling and medicine categories are not
    offered (coordinator decision, owner may reverse); one already set shows by its name and cannot be chosen.
  - The browser checks a picture is a square JPEG or PNG of at least 640 px and up to 3 MB before sending it. A
    refusal says what to do by its code (`profileFailure`, `src/pages/WhatsAppCloud/format.ts`): Meta busy → try
    again; picture refused → choose another, shown under the picture; no connection or no app id → reconnect or ask
    Wassel support, with no retry. What was typed is kept.
  - A new picture (JPEG or PNG, up to 3 MB) is uploaded through Meta's Resumable Upload API on this deployment's own
    app (`VITE_WA_CLOUD_APP_ID`) for a handle, then saved with the fields.
- **Egress:** `permitsWhatsAppCloud` admits `GET ?fields=…` and `POST` on `/{number}/whatsapp_business_profile`, a
  `POST` starting an upload on this deployment's app (JPEG or PNG, named `profile.*`) and the `POST` of its bytes to
  the `upload:` session Meta returned (with its `sig` only). `permitsWhatsAppCloudLine` and the global Meta transport
  guard pass a profile call only for the number of this company's open line; the transport passes an upload, which
  names no number, only on this deployment's app (`cloudProfileUpload`).
- Tests: `api/_lib/whatsappCloud/profile.test.ts`, `api/_lib/whatsappCloud/profileEgress.test.ts`,
  `src/lib/isolation/whatsappCloudProfile.test.ts`, `src/pages/WhatsAppCloud/BusinessProfileCard.render.test.tsx`,
  `scripts/test-whatsapp-business-profile-database.mjs`, `api/_lib/meta/transportProfileUpload.test.ts`, and the
  rendered check `scripts/product/rendered/whatsapp-lines.mjs` (read, saved, refused, unread at 360/390/1366).

## Add-a-line checklist (step 3, third piece)

Before Meta's sign-up window, the «ربط خط رسمي» card lists what Meta asks for, in plain words, and the person answers
each item «جاهز» or «ليس بعد» (`src/pages/WhatsAppCloud/OfficialConnectChecklist.tsx`). An item not ready says what to
do. Wassel cannot see the person's Meta account before sign-up, so the list is the person's own answer; nothing is
stored. Facts from Meta's developer documentation (Embedded Signup, phone numbers, display names, messaging limits,
pricing), read 15 Dec 2026.

- **Before connecting** (the «الربط عبر فيسبوك» button waits for these, saying why under it): a personal Facebook account
  of someone who runs the business (the business portfolio can be created in Meta's window); a number the company owns, with its country
  code, that receives a text or a call and is not in a WhatsApp app (delete it from the app first; a landline works
  without forwarding or a voice menu); the display name customers will see (Meta allows 10 changes in 30 days).
- **Before the first message:** a payment card in Meta's Billing Hub. Meta needs billing before the line sends; it can
  be added after connecting, so it does not hold the button.
- **A note, not an item:** business verification is not needed to start; without it Meta starts each line at 250 new
  customers every 24 hours and allows the business two numbers.
- Coordinator decision, owner may reverse: the button waits for the three "before connecting" items.
- Same permission as connecting (Technical `whatsapp.official.connect`); no route, migration or stored data.
- Tests: `OfficialConnectChecklist.render.test.tsx`, `OfficialSignupButton.render.test.tsx`, and the rendered check
  `scripts/product/rendered/whatsapp-lines.mjs`.

## Templates (step 3, fourth piece)

Templates (`src/pages/WhatsAppCloud/TemplatesPanel.tsx`, the editor `TemplateEditor.tsx`, its rules `templateDraft.ts`)
offer every part Meta's message templates take. Facts from Meta's developer documentation (message templates,
components, media headers, buttons, authentication templates, supported languages), read 15 Dec 2026.

- **Writing:** a header (none, text with one value, a picture, a video or a document), the message with an example for
  each `{{n}}`, a footer, and up to 10 buttons: reply, link (two at most; an address may end in `{{1}}`), call (one) and
  offer code (one, marketing only). Kinds: service, marketing and verification code; a verification-code template's
  message is Meta's own, with an optional safety note, a code lifetime (1 to 90 minutes) and the copy button's words.
  18 of Meta's languages. The send button says, under it, the first thing Meta would refuse (W7).
- **Editing:** an approved, rejected or paused template is edited in place and goes back to Meta's review
  (`POST /{template-id}`); its name and language stay, and an approved one keeps its kind (Meta allows an approved edit
  once a day and 10 times a month). One in review waits for Meta's answer; one Meta disabled is copied instead.
  **Copy** opens a new template from an existing one with a new name.
- **Header files:** the file goes up through Meta's Resumable Upload as the sample Meta reviews (`sample.jpg/png/mp4/
  pdf`, each name with its own type) and is kept in this company's private `whatsapp-templates` bucket (migration
  `20261219100000`), so every send carries it from a 24-hour signed link. A template made at Meta has no kept file:
  chats, Broadcasts and flow steps grey it with «يحتاج ملف العنوان», and its sheet in Templates adds the file
  (`keep_file`) with no new review, since a send only carries a link to it. A copy reuses the original's kept file. A
  file must fit its header's kind (JPEG/PNG, MP4, PDF); choosing another kind while editing asks for a new file.
  Sizes follow Meta's own limits for what a message carries (Cloud API media reference, "Supported media types",
  https://developers.facebook.com/docs/whatsapp/cloud-api/reference/media, read 15 Dec 2026): pictures 5 MB, MP4 video
  16 MB, PDF 100 MB (brochures and floor plans fit). The browser asks for a one-use signed upload (`upload_slot`) and
  puts the file in the bucket's `staging/` folder itself, so a large file never passes through a request to this
  server; create, edit and `keep_file` name it as `header_upload`, and the server reads it back and checks its kind,
  first bytes and size before keeping it at the template's own path. Staged files left over a day are dropped. The
  upload to Meta resumes where it stopped (Resumable Upload API, `GET upload:<id>` gives `file_offset`), twice at most;
  the egress guard allows that GET on an upload session only, and a `file_length` up to 9 digits. Migration
  `20261219200000` raises the bucket's limit to 100 MB.
- **Sending:** `sendCloudTemplate` reads the template's parts (`src/lib/whatsappCloud/templateParts.ts`) and fills the
  header file or value, the body, each link's ending and the offer code; a verification-code template takes the code
  alone, also once Meta stores its copy button as a URL to Meta's own address. The sender's values stay one list with
  the body first, so lists saved before keep their meaning; chats, broadcasts and flow steps name each value («نهاية
  رابط الزر 1», «رمز العرض»). A saved broadcast or flow step whose template now takes more values, or an empty link
  ending, offer code or header value, is refused (`TEMPLATE_VALUES_CHANGED`) rather than sending «-»; a missing kept
  file fails that one recipient, never the whole batch.
- **What sends a template:** before an edit (in the editor) and a delete (in its question), the screen lists the
  unfinished broadcasts on the template's account and the flows whose steps send it (`uses`, `templateUses.ts`, for a
  holder of `templates.manage`). Everyone who manages templates sees how many; names only with Sales
  `broadcasts.view`/`broadcasts.send` (broadcasts) or `automations.manage` (flows). The delete question waits while the
  list loads, and a failed read says so with a retry.
- **Values filled for another template:** a template keeps its shape, what it asks a sender to fill as kinds and counts
  (`templateShape`: body values, a header value, link endings, an offer code, or a verification code; `parts_shape`,
  migration `20261219200000`). Wording, the header's file kind and the order of the buttons are not part of it. A
  broadcast keeps the shape its values were saved for (`params_shape`, set by trigger `wa_broadcast_shape` on every
  draft save, which also refuses scheduling a draft saved for another shape); a flow's template step keeps it in the
  step (`shape`, written by the step editor; «اعتماد هذه القيم» keeps the values as they are). A send compares the two and
  refuses another shape (`TEMPLATE_VALUES_CHANGED`), even when the number of values matches; a flow will not switch
  on with such a step (`template_changed`). When an edit here or a refresh from Meta changes a template's shape
  (`templateShapeChanged`, run before the new form is stored so a failure is met again at the next refresh; an edit
  made here keeps its own form while Meta reviews it), on that template's account only:
  - broadcasts (`app_whatsapp_template_shape_changed`, under the claim's lock): unfinished ones saved before shapes
    were recorded take the old shape; a scheduled or sending one filled for another shape goes back to drafts, its
    pending recipients dropped and whoever was already sent kept, so scheduling it again never sends to them twice
    (one sending on a wallet hold stops instead, so the hold settles); `last_error = 'template_values_changed'` puts
    the reason on its row and the next save clears it;
  - flows: unshaped template steps take the old shape, and a running flow whose published step was filled for another
    shape is paused (its runs stop at their next step) until the step is checked and the flow switched on again;
  - the person who edited sees how many broadcasts went back or stopped and how many flows were paused or wait.
- **Header uploads show progress** beside the file, and a failed upload says so there with «إعادة المحاولة»; the
  template's sheet stays open while its missing file uploads. The file service on every company stack accepts up to
  100 MB (`FILE_SIZE_LIMIT`, wassel-infra `install-stack.sh`, applied 15 Dec 2026 to wd-test and wd-control).

- **The list:** filter by kind and, with more than one, by account; columns for Meta's status, the reason for a refusal
  and the quality Meta gives.
- **Egress:** a template's edit names only the template, so the transport and egress guards bind it to a template
  synced from an open line's account (`cloudTemplateApproved`). Same permission as before (Sales `templates.manage`).
- Tests: `templateParts.test.ts`, `templateDraft.test.ts`, `templateEdit.test.ts`, `transportTemplates.test.ts`,
  `SettingsPanels.render.test.tsx`, and the rendered check `scripts/product/rendered/whatsapp-templates.mjs`.

## Campaign results (step 3, fifth piece)

«النتائج» on a broadcast opens its results in a sheet (`src/pages/WhatsAppCloud/BroadcastResults.tsx`). Same
permission as the list: `whatsapp.broadcasts.view` or `.send`, and only the recipients whose conversation the person
can open (the recipients' row rule).

- **Four boxes, which are also the filters:** delivered, read and replied as a share of those Meta took (sent,
  delivered or read), then how many it did not reach. A pressed box filters the list; pressed again, it shows all.
  «الرد» counts a customer's first message in that conversation within 7 days of the send and before the next
  broadcast sent to them, so one answer never counts twice; a customer who asked to stop after it was sent did not
  answer it. When the person may open only some of the conversations, a line says the figures cover those.
- **The list:** one row per customer: name (or number), state, number, when the latest thing happened, and a note:
  why it was not reached, or when they wrote back (one note keeps a phone card to three facts). The chips hold only the groups no box shows, with their counts (all, sent,
  waiting and not sent; the last two only when they hold someone). Search by name or by
  digits of the number. 50 rows at a time, more as the list ends. A row opens the conversation in «المحادثات» for
  someone who may open it.
- **Why it failed, in plain words** (`src/lib/whatsappCloud/broadcastResults.ts`): Meta's codes from its error-code
  page (https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes, read 15 Dec 2026), our own
  refusals before Meta (line not active, line refused) and the skips (asked to stop, record closed, stopped,
  template changed). A code we have no words for shows its number, so support can look it up. No reason promises a
  retry: the app has no «send again to those not reached» yet (proposed as the next small piece).
- **Back from a conversation:** the open sheet and its group stay in the address (`?results=<id>&group=<group>`), so
  Back finds them again.
- **Data** (migration `20261219600000_whatsapp_broadcast_results.sql`):
  - Each recipient keeps when Meta said it was delivered, read or failed. The time is Meta's own when the receipt
    carries one (`p_at`, never later than now). A read with no delivery receipt counts as delivered at the read's
    time. A send refused before Meta is stamped failed by a trigger.
  - `app_whatsapp_broadcast_report` and `app_whatsapp_broadcast_recipient_list` run as the caller.
  - Who wrote back comes from `app_private.wa_broadcast_replied_at`, which reads the chat history for those rows only.
    It runs as the caller, so the chat history, the other broadcasts and the stops are read under their own rules.
- **Copy and edit before sending:**
  - «نسخ» starts a new draft with the same line, template, values and audience. Nothing is saved until «حفظ».
  - «إعادة إلى المسودات» takes a scheduled broadcast back to drafts and opens it for editing, while its time has not
    come.
    - The endpoint (`/api/whatsapp/cloud-broadcast`, action `unschedule`, `whatsapp.broadcasts.send`) calls the
      service-only `app_whatsapp_broadcast_unschedule` under the claim's lock.
    - It is refused once anyone was taken, or on a stale version.
    - It drops the waiting rows; the audience is chosen again when the broadcast is scheduled again.
    - It releases the wallet hold (wallet-paid Meta only), with one retry; a release that still fails is logged with
      its reference. Each scheduling holds under its own reference (`wa_bcast:<id>:<suffix>`), because a released
      reference cannot be opened again.
    - The time it had stays picked while it is still ahead.
  - «نسخ» and «إعادة إلى المسودات» are greyed while an open draft has unsaved changes, and bring the form into view
    with the name field focused.
- **Opted out:** the audience line says how many it leaves out because they asked to stop.
- `ListControls`' «المزيد» sheets open with `replace`: inside an open sheet they become a layer of it, with a way
  back, instead of a second sheet the shared `Overlay` refuses; on a page they are the usual sheet (16 Dec, replaces
  the earlier `phoneViews` workaround). The results sheet has at most four groups in its row, which never fold
  («المزيد» never holds a single one); the layer itself is checked in `Overlay.test.tsx`.
- Tests: `broadcastResults.test.ts`, `BroadcastResults.render.test.tsx`, `BroadcastsPage.render.test.tsx`,
  `broadcastResults.database.test.ts`, and the rendered check `scripts/product/rendered/whatsapp-official-s2.mjs`.

### Sending again to those not reached (migration `20261221100000`)

A broadcast's results sheet offers «إعادة الإرسال لمن لم تصلهم (N)» when some recipients failed for a reason that can
pass: Meta held it back (131049), too many in a short time (131056), the sending speed (130429, `RATE_LIMITED`), Meta
down or in maintenance (131016, 131057, `META_UNAVAILABLE`), no reason given (131000), or the line not active at their
turn (`LINE_NOT_ACTIVE`). The list lives twice and must stay the same: `app_private.wa_broadcast_retryable` and
`RETRYABLE` in `src/lib/whatsappCloud/broadcastResults.ts`. The «لم تصل» box says how many of them can be sent again.

- Its own permission, `whatsapp.broadcasts.resend` (WhatsApp workspace), seeded when the key is first added to every
  role that holds `whatsapp.broadcasts.send`, so the release changes no one's access; a replay never gives back a grant
  the owner took away. The action is hidden without it; a resend audience asked for without it is refused in words
  (42501, `wa_broadcast_resend_permitted`), and a draft opened by such a person says so instead of counting.
- The action opens a new, unsaved draft «إعادة إرسال: <name>» with the same line, template and values. Its audience is
  `{"resend_of": "<id>"}`: tags and days are not used and not shown. Saving, the cost review and scheduling are those of
  any broadcast, and the recipients are taken when it is scheduled, as the person may see them then, leaving out anyone
  who asked to stop since or whose client was closed. The draft can be edited (template, name) before it goes.
- Greyed while the broadcast still sends («انتظر حتى ينتهي إرسال هذه الرسالة.»), and while another draft is open with
  unsaved changes.
- A failure that will not pass (not on WhatsApp, turned off marketing, template or account problems) is never sent again.
- Nobody twice (`app_private.wa_broadcast_resendable`, which the report's number uses too): a recipient that another
  send-again of the same broadcast has waiting, sending or reached is not taken again; one it failed again, or one a
  cancelled send-again never reached, may be. Meta's per-customer marketing limit (131049) is taken only a day after
  it held the message back (also after a send-again's own 131049). A copy of a send-again draft does not keep «send
  again». Every send-again counts from the first broadcast: one named that is itself a send-again stands for its
  origin, and a send-again's own results sheet offers none, so send-agains never chain.
- The audience reads «retired» from the linked client row, as the ordinary branch does: `whatsapp_chat_client_retired`
  is not the caller's to run, and Postgres checks that when it plans the query, for every audience.
- The cost estimate (`app_whatsapp_broadcast_estimate`, migration `20261221800000`) counts a draft's audience as the
  person asking, as scheduling does, so the two counts agree. Its module and permission checks, the prices and a
  scheduled broadcast's recipients (all of them) are read with the owner's rights in `wa_broadcast_estimate_parts`.
  A draft the person may not read is «Unknown broadcast», as scheduling says, never an empty audience.

### Marketing turned off at WhatsApp (migration `20261221200000`)

Meta answers 131050 when a customer turned off marketing messages in WhatsApp. That answer on a broadcast recipient,
from the send or a later receipt, records the chat in `app_whatsapp_marketing_off` (trigger `wa_marketing_off_record`).

- A broadcast whose template is MARKETING skips them at their turn, as it skips those who asked to stop: the results
  show «لم تُرسل: أوقف العميل الرسائل التسويقية من واتساب.» A utility template still reaches them. The audience count
  and the cost estimate still include them (they are taken out at their turn, and Meta charges only what it delivers).
- The conversation shows one quiet line above the message box (in `StopLine`, under a full stop, which covers it):
  «أوقف العميل الرسائل التسويقية من واتساب · <time>».
- Back in: the customer's START (a keyword row in `app_whatsapp_opt_backs`), or a person through «تفعيل التسويق» and
  its confirmation (`app_wa_marketing_back`): the same access that undoes a stop, Sales `conversations.send` on a
  conversation they can open (coordinator decision, owner may reverse: no key of its own, because it is the same act as
  undoing a stop). Their name and the time are kept. A later 131050 turns it off again.
- Read under row security: a holder of broadcasts or conversations access, only for a conversation they can open.
- Flows (migration `20261221800000`, `flows.ts`): a template step Meta classed MARKETING is not sent to them, and the
  run goes on to its next step (coordinator decision, owner may reverse: skipping one message should not end a run
  whose later steps are service). Meta's 131050 in the send's own answer to a flow's template records them as the
  broadcast trigger does (`app_whatsapp_marketing_off_flow`, service only: the client and broadcast links are kept),
  and that step is skipped too. A 131050 Meta reports later, on the receipt of a flow's message, is recorded the same
  way (`ingestStatus`, migration `20261224500000`), on the message's first failure only, so a late copy cannot turn
  marketing off again after the team restored it. Before a marketing step the runner asks the database why it may not
  go (`app_whatsapp_marketing_block`, service only: a stop, then marketing off, then no consent). Each run counts its
  skipped steps with their reason (`app_whatsapp_flow_run_skipped`, service only: `marketing_skipped` for all,
  `consent_skipped` and `off_skipped` for their parts), and the flow's card gives them a row of their own for the last
  30 days: «رسائل تسويقية لم تُرسل: بلا موافقة مسجّلة N · التسويق موقوف في واتساب M · أسباب أخرى K». "Other reasons"
  are stops and skips counted before the reason was kept; they are not guessed at. A step skipped for no consent is also said in the
  conversation, as a line like the stop line («لم يُرسل المسار الآلي «…» رسالة تسويقية لعدم وجود موافقة مسجّلة»), with
  the consent window for a consent key holder; it goes once consent is recorded (`app_whatsapp_chat_flow_skip`, as the
  person: Sales `conversations.view` and a conversation they can open). A skip for marketing off needs no line: the
  stop line already says marketing is off.

## Consent (step 3, sixth piece)

Section «جهات الاتصال والموافقات» (`/whatsapp-workspace/consent`, page `whatsapp_consent`). Migration
`20261222100000_whatsapp_consent.sql`. Owner decision 2: imported customers are not counted as agreed. Service
messages are not affected.

Company setting «اشتراط موافقة مسجلة للرسائل التسويقية» (`app_whatsapp_consent_settings.require_opt_in`, changed in
this section with `whatsapp.consent.manage`, after a confirmation that names how many would stop receiving marketing).
On: marketing reaches only customers with an agreement on record. Off: marketing reaches everyone who has not asked to
stop and has not turned marketing off in WhatsApp (Meta's 131050); a stop and 131050 count in both modes. First value
(coordinator decision 15 Dec, owner may reverse): on for a company that had no WhatsApp line or conversation when the
migration ran (a new company), off for one that had them, so a running company's marketing audience does not drop to
nothing on release. While it is off the section shows how many conversations have no agreement on record and no stop.

Keys, both WhatsApp kind, module Sales (`config/modules.json`, as `whatsapp.inbox.`):
- `whatsapp.consent.view`: opens the section and the chat's «الموافقة على التسويق». Seeded to roles that hold
  `whatsapp.inbox.view`, `broadcasts.view` or `broadcasts.send`.
- `whatsapp.consent.manage`: records and withdraws an agreement, edits the company's stop words and the setting.
  Seeded to roles that hold `broadcasts.send`, and to WhatsApp roles that follow a Sales role holding
  `conversations.send`.
- Sales `conversations.consent_record` (review BW-2): records or withdraws an agreement from a chat the person may open,
  so a salesperson who gets the customer's yes on a call records it. Seeded to every role holding `conversations.send`.

A withdrawal, or a person's record that a customer with no agreement does not want marketing (`how = 'declined'`, the
chat's «لا يرغب في الرسائل التسويقية» while the setting is off), leaves the customer out in both modes (review BW-1).

The record, `app_whatsapp_opt_ins` (one row per conversation), keeps how (`chat`, `call`, `in_person`, `written`,
`keyword`), the words the customer agreed to (3–500 characters, required except for the start word), who recorded it
and when, and a withdrawal with who and how (`person` or `stop`). `app_whatsapp_consent_log` keeps every agreement and
withdrawal and is never changed. Nobody writes either table directly: `app_whatsapp_consent_record` and
`app_whatsapp_consent_withdraw` check the manage key and that the person can open the conversation.

A customer has agreed when the record is active, they have not asked to stop and WhatsApp has not reported marketing
off (131050). A stop word withdraws the agreement (how `stop`). The start word records a new one (how `keyword`).
Recording over a stop is refused (WS409): the stop line's way back or the customer's start word comes first.

Where it applies, all in the database so the browser cannot skip it:
- Broadcasts: the audience gets `consent_required` from the template's own category (MARKETING) when it is scheduled
  and estimated. The claim skips a customer without an agreement with reason `no_consent` («لم تُرسل: لم يوافق
  العميل على الرسائل التسويقية»). `app_whatsapp_broadcast_reach` gives the count, how many are left out for no
  agreement, and how many asked to stop; the broadcast form shows that line before review.
- Flows: a MARKETING template step is skipped with `no_consent` (`app_whatsapp_marketing_consent`, service only), and
  the flow page counts those skips.

The section lists five groups, each with its count: agreed, no recorded consent (conversations with no agreement, no
stop and marketing on, counted as the setting's own figure counts them; migration `20261224500000`), withdrawn, asked
to stop, and marketing off in WhatsApp.
Only conversations the person may open are listed. A row opens the consent window and, for someone who may open chats,
the conversation. The same window opens from the chat's tools («الموافقة على التسويق»), except in an operations chat.

Start and stop words: the built-in words show locked. The company's own words are edited here with the manage key
(`app_whatsapp_consent_words_save`, versioned; a change made meanwhile is refused and nothing is saved). They are the
same list as the assistant's settings. The start words (`OPT_BACK_WORDS`) are fixed.

Coordinator decisions (owner may reverse): the chat entry is a tool in «أدوات» and the chat actions, not a line in
every chat; a person without the manage key sees the state but no action; the wording box starts with a plain
default the person edits.

## Usage and costs (step 3, seventh piece)

Section «الاستهلاك والتكلفة» (`/whatsapp-workspace/usage`, page `whatsapp_usage`, key `whatsapp.usage.view`, module
core as `whatsapp_lines`). Migration `20261222200000_whatsapp_usage_section.sql`. Read only, month by month.

- Seats: the lines the company holds today. Employee lines (and how many are connected) and official numbers.
- Paid Meta messages this month, each once, with the free ones beside them (as the broadcast spend card reads them).
- The estimated Meta cost: paid messages at the list rate the price list records per type (USD, no margin, converted
  with the AI billing rate). No amount is shown while a paid type has no rate. Meta charges the card in the company's
  Meta account; the amount paid is on Meta's invoice (route 3).
- By line: an official number's messages by category (marketing, utility, authentication, replies) and how many were
  paid; an employee line's cloud-phone data.

Fix in the same migration: `app_whatsapp_cloud_usage_prepare` added a message to the day's use once per receipt (sent,
delivered, read), so official lines showed about three times their messages. Now only a message's first receipt
counts (a transaction lock on the message id keeps two receipts from both counting it), and the official daily rows
were rebuilt from the receipt log. Costs and cloud-phone data were kept. The wallet path was not affected: it is keyed
by message id.

Coordinator decisions (owner may reverse): seats are counted from the lines the company holds, not priced here (prices
are in the sales agreement); the estimate uses the recorded list rate and says so, with the rates in its help.

## Meta alerts (step 3, eighth piece)

**Every company, from its own reads (review BW-3; coordinator decision 15 Dec, owner may reverse).** Meta sends
account and template changes only to the app's one default webhook, the test company's. So migration
`20261223200000_whatsapp_meta_alerts_from_reads.sql` also raises the alerts from the reads each company already makes
on the official lines' timer: its templates and its numbers' health (every six hours). Templates are read per
account (`app_whatsapp_templates_due_accounts`): every 15 minutes while a scheduled broadcast or an active flow uses
one, again in the 5 minutes before a scheduled broadcast sends, every 10 minutes while one is in Meta's review, and
every six hours otherwise, so a pause on a template in use is found within a quarter of an hour. One read is one
paged list call per account. An account whose read fails waits an hour, and the others are read meanwhile. A read that finds a template paused,
disabled, rejected, approved, flagged or back in use, its quality low or back, or its type changed; or a number's
quality low or back, its daily limit lowered or raised, or its display name approved or rejected, tells the same
people in the same words as the webhook would. The webhook stays as the faster source where it arrives.

Told once per change: `app_whatsapp_meta_state` keeps the last known value of each template or number and aspect.
Whichever source moves it first tells; the other finds it already there and keeps its event untold
(`already_told`). A read's first sight of a value tells nobody, so a company is not sent its history on release
(a change that is real at that first read, such as a template stored approved that Meta has since paused, is told).
The app's own edits are not Meta's answers: sending a template for review moves its known status to "in review"
without an alert, so Meta's answer to the edit (approved, or rejected again) is told once, from either source; a type
the person chose while editing is not told as Meta's. Quality is told against the last known value (an edit empties
the row's own): low, and back only after a known low. Medium number quality never tells and never hides a known low,
so low, medium, high says "back" once and high, medium, high says nothing. A number's own
status (connected, banned, restricted) stays with the line-down alert; account-level changes (`account_update`,
`account_review_update`, `account_alerts`) have no read and still come from the webhook only, so for now only the
test company receives those. A failing alert never stops a read from being stored.

The timer runs at a company only once its vault and deployment hold the timer secret. `new-company.mjs` sets it for
every new company and each fleet rollout sets it for every company it releases to (`docs/fleet/releases.md`), so a
customer company gets these alerts with the release the owner rolls out to it; until then, only when someone opens
its templates or lines. The test company has it.

Migration `20261222300000_whatsapp_meta_alerts.sql`, `api/_lib/whatsappCloud/metaAlerts.ts`. Meta's signed webhook
changes other than messages were only logged. Now `/api/webhook/whatsapp-cloud` hands each one to
`app_whatsapp_meta_event_record` (service role only), which keeps it once in `app_whatsapp_meta_events` (a retry the
same day is ignored; an account the company does not hold is not kept) and, when it needs attention, tells the people
chosen in «من يُبلَّغ عن الخطوط» (`whatsapp_line_recipients`, key `whatsapp.alerts.recipients`; news of a template also
reaches everyone holding `whatsapp.templates.manage`, `wa_meta_recipients`, migration `20261225300000`, coordinator
decision BW-4, owner may reverse) with an in-app
notification of kind `whatsapp_meta_alert`, the way a line down is told. They see it in the header's WhatsApp list
(«تنبيهات واتساب», `WhatsAppLineNotices`, `app_whatsapp_line_notices`; migration `20261223600000`, release check RV-1),
beside a line down, with a link to Templates or Lines, until they mark it read; a line down still closes by itself.
Each notice shows when it came. Good news (approved, usable again, quality or daily limit back up; `good` from
migration `20261224500000`) shows with a check mark and a success toast; when every notice is good the header button
is green. «إخفاء الكل» marks every Meta notice read in one call (`app_whatsapp_line_notices_read_meta`; said «إخفاء تنبيهات ميتا» while a line is down, which closes by itself). A template's name and a number keep their own direction in Arabic,
and a language code is said as the language («العربية»).
Nothing goes out over WhatsApp. A failure to
keep one is logged; the line's health is still read from Meta as before.

Told: a template approved, rejected, paused, disabled, flagged or usable again; a template's quality turning medium
or low, or back to high; a template's category changed by Meta; a number's quality flagged or back, its daily limit
lowered or raised; a display name approved, rejected or deferred; the account approved or rejected, disabled,
restricted or found in violation; Meta's account notices marked critical or warning. Every other change is kept
without telling anyone. Each notice opens Templates or Lines.

Coordinator decision (owner may reverse): the alerts go to the notifications people already read, with no new
banner; a banner stays for a line that is down.

## The assistant: buy or rent (shared unit, owner 15 Dec 2026)

The rule is in `docs/shared-unit.md` (Inquiries): a buying inquiry goes to Sales and a renting one to Property
Management «التأجير والعقود», both on the same person. In the assistant (`api/_lib/appAgent`):

- **Only a company that rents.** `companyRents` (`runtime.ts`) checks for a Property Management workspace (an
  unknown answer counts as no). Only then does the prompt's company part carry the RENTING block (`prompt.ts`), and
  only then is a renting hand-over possible. A company that only sells behaves as before.
- **The model decides, the words confirm.** The model asks "buy or rent?" in one short question when it cannot tell.
  For someone looking for a home to rent it calls `handoff_to_rep` with reason `not_buying` and `intent: 'rent'`.
  `tools.ts` keeps the intent only when the customer's own words are renter talk (`renterTalk`). Current tenants,
  landlords letting their own place, rent payments and buyers (buying to rent out included) are excluded.
- **One fixed line,** «شكراً لتواصلك. وصّلنا طلبك لفريق التأجير، وسيتواصل معك.» (`brain.ts` `RENTING_LINE`), then
  silence, as for other non-buyers.
- **One owner.** Before the turn is saved, `routeRentInquiry` calls `routeInquiry` (`api/_lib/units/inquiryRoute.ts`)
  with the chat's client and phone (none for a hidden-number chat), the customer's own words as the notes, and a
  5-second limit.
  - Opened: the hand-over is no longer a Sales task; its note says the enquiry is in Property Management.
  - Refused or failed: the Sales task stays, and its note gives the reason code.
  - A repeat reuses the open enquiry.
- Tests: `api/_lib/appAgent/rentInquiry.test.ts`.

Coordinator decisions, owner may reverse: the Sales task is dropped once Property Management has the renter (the
chat itself stays in Sales); a company without Property Management never asks buy or rent.

## Known follow-ups

- A company with WhatsApp and no Sales: the chats' rows are still filtered by Sales `conversations.view`. The inbox's
  data rule would need to accept `whatsapp.inbox.view` too.
- The panels still ask for the old keys in places (`useHas('sales', 'broadcasts.send')`, the line-order endpoint's
  Technical keys). The moves answer them; rename them as those files are next changed.
- Step 3, in order: lines and health, templates, per-recipient campaign results (done), consent, usage and alerts.
- AGENTS.md (claimed by another session) still says lines are opened in "Settings → WhatsApp"; that address now opens
  the workspace's lines section. Update the two lines when the file is free.

## Inbox rows and the alerts key (migration `20261225300000`, coordinator decisions RV-Q3 and BW-4, owner may reverse)

- `whatsapp.inbox.view` is scoped (own / team / all) and opens chats by itself in the database, exactly as Sales
  `conversations.view` does: policy `app_whatsapp_inbox_read` on `records` (chats with a client only; at «all» every
  client's, otherwise the clients `wa_inbox_client_ids()` lists once per statement, as `sales_scope_client_ids`:
  owner, open follow-up or latest result) and `app_whatsapp_inbox_messages_read` on `chat_messages` (by the chat's
  number, as `app_sales_chat_history`). A chat with no client (a relative, another department's line) never opens
  here. What the conversation reads beside its messages opens with it: policies `<table>_inbox_read` on the line
  list, tags, stops and way back, marketing off, recorded consent and flow runs. The screens no longer also ask for
  Sales `conversations.view`. Open replies and client people stay Sales-only (they are a salesperson's own work).
- Seeding: a twin role, and the workspace's default role (the Sales default's unlinked twin), take their Sales role's
  `conversations.view` scope, and lose the key where it has none, so no one gains a chat they could not open already.
  A role made in the WhatsApp workspace keeps its scope: its people now open chats, which is the point. From then on
  the scope is set in this workspace's Roles, apart from Sales, as every moved key is (coordinator decision, owner may
  reverse). On TEST the WhatsApp «manager» is the Sales manager's twin («all»), so only people who are in it without
  being in Sales manager gain.
- Template news is not sent to system owners for holding every key; they get it when chosen. «إخفاء الكل» marks
  read only up to the newest notice the list showed.
- `whatsapp.alerts.manage` is renamed `whatsapp.alerts.recipients` with every grant; template news also reaches
  template managers (above). A Meta number notice that names no line's phone falls back to the account's only line.
- A flow's skipped marketing step for a stop is counted apart (`stop_skipped`, «طلب الإيقاف N» on the flow card),
  and a late 131050 on any template that is not a broadcast's (a hand-sent one too) records marketing off.

## Linked clients the list cannot load, and line owners (migration `20261228100000`, coordinator, 16 Dec)

- Someone who does not read every client (Sales `clients.view` below «all», or none: the inbox key alone) does not
  have the linked clients or their follow-ups in the browser. The chat list asks `app_whatsapp_chat_clients(ids)` about
  those links only: whether each is a live client and whether its WhatsApp follow-up waits on the customer. It answers
  only for clients a chat links to, within the person's inbox or Sales chat scope, and returns no client data. It takes
  at most 1000 ids and refuses more rather than cutting them; the list sends batches of 1000.
- The list asks again when one of those chats changes (a reply, a send) and on the refresh button, keeping the last
  answer meanwhile, so a customer's reply moves the chat out of «بانتظار الرد» as it does for people who load
  follow-ups.
- So «بانتظار الرد» counts for them too, and a chat whose client was deleted shows «العميل محذوف» under «أخرى» for
  everyone (for someone who reads every client, a link to a record that is not loaded is a deleted client). A chat
  whose phone matches a live client stays with that client.
- Until access and the first answer are in, the list shows it is loading and the tabs, filters, pager and search
  result carry no figures, so no count moves. After 8 seconds without an answer, or on a failed read (tried once more),
  every asked client counts as live and not waiting: a chat is never called deleted on a guess. A link that appears
  later counts as live while it is asked.
- The line owner picker reads `app_whatsapp_line_owner_choices()`: the active Sales members a line may belong to,
  behind Sales `lines.assign`, the key its save already needs. It no longer reads the Sales workspace configuration,
  which needs workspace settings access (403 for the WhatsApp manager, RV 15 Dec). Nothing else is granted. The cards
  that open together share one read; a failed read says so with a retry and keeps the stored owner shown as set, and an
  empty Sales workspace says where salespeople are added.
- Polish (16 Dec): while sorting, tabs and filters keep an empty pill in place of each count, so nothing widens when
  the figures land. After a chat changes the list asks at once and once more 4 seconds later, because the follow-up
  moves after the chat is saved. The owner picker names a stored owner who is no longer active in Sales, shows which
  lines a salesperson already owns, and gives the full Settings path to add salespeople.
- «الكل» lists every chat while access and the answer load; only the tabs that sort chats by client wait. Its counts
  and a deleted client's chip appear once known.
- The conversation view, for a chat linked to a client the browser does not hold, asks `app_whatsapp_chat_client(id)`
  (migration 20261228200000): the client's name, and nothing else, for a live client a chat links to within the
  person's inbox or Sales chat scope. The header shows that name, and once it is confirmed the actions say «مرتبط بعميل لا تملك
  صلاحية فتح ملفه» instead of offering to add the customer as a client, contact or project officer (nothing shows
  there while it is asked; a failed read is tried once more). The client's page,
  details, follow-ups and edits still follow Sales `clients.*` (coordinator decision, 16 Dec; the owner may reverse).
  While it loads or if it fails, the chat stays treated as linked. `app_whatsapp_chat_clients` and this function stay
  off the read replica list.
