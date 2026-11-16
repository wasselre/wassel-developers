# Hatif (Voxa) call provider: specification for the Wassel for Developers adapter

Compiled 2026-11-11 for the coder who will build the Hatif call adapter in Wassel for Developers.
This is documentation only. Nothing in this worktree talks to Hatif today: `git grep -il "hatif\|voxa"` finds no adapter code.

**Names.** Hatif (هاتف) is the product. Its dashboard is `app.hatif.io`, and `app.voxa.sa` redirects there with a 301, checked 2026-11-11. Its API host is `api.voxa.sa`, and the API keeps the old name: the `VoxaAPI` scope and the `X-Voxa-Signature` header.

## Evidence labels

- **PUBLISHED**: Hatif's public API reference at <https://docs.hatif.io> (index: <https://docs.hatif.io/llms.txt>) or its product site <https://hatif.io/features/integrations>. All fetched 2026-11-11.
- **REPO-LIVE**: production code in the Marketers repo, `wassell-claude-code`, shown as `M:<path>:<line>`. That code has handled the company's live Hatif traffic since April 2026, and its comments record what it saw. Paths are relative to `/Users/rayyanabanumay/Coding/Projects/Wassel/wassell-claude-code`.
- **NOT VERIFIED**: neither the published reference nor production code shows it.

Where the published reference and live behaviour disagree, both are given. Live behaviour wins for parsing; the published reference wins for what to send.

## Built to the published spec, not observed live

Wassel for Developers has never received a Hatif call. These points are unchecked:

1. That a Developers workspace's credentials work with `POST https://api.voxa.sa/connect/token` and scope `VoxaAPI`, and how long the token really lasts.
2. That the Developers webhook URL receives the "Call Completed" event from a Developers workspace, in the shape described below. Marketers saw the shape change without notice in July 2026 (`M:api/webhook/hatif-call.ts:146-152`).
3. That `X-Voxa-Signature` matches with the channel signing key Developers holds. No delivery has been signed against that key yet.
4. Whether the webhook's `userId` equals `userId` or `id` in `GET /v1/workspaces/users`. Agent email depends on that join.
5. Status codes 8 and 9 on a Developers workspace, and any code above 9.
6. How long `recordingUrl` stays reachable, and whether it needs authentication.
7. How often transcripts carry `role` on words, and which `speaker` id scheme a Developers workspace gets.
8. Every Partner API call (registration, workspace keys, number assignment). None has been made from either repo.
9. That the workspace-level webhook URL works. Marketers has used only per-channel URLs.
10. That outbound IVR still accepts the fields Marketers sends. The reference has since changed: see the outbound IVR section.

## What the owner must provide to test it live

1. **A Hatif workspace for Developers**: a trial or partner-registered workspace with at least one phone channel. Do not use the Marketers workspace, because the projects are kept separate.
2. **Workspace API credentials** (client ID and secret) from Settings → API Connect → API Credentials. Hand them over server-side only, never in chat. A person with API-access permission must create them, and the secret is shown once.
3. **A channel signing key**, made with «إنشاء مفتاح» in Settings → API Connect, with the exact value set as the Developers webhook secret before deliveries start.
4. **The webhook URL saved on the channel**: the post-call webhook field on each channel, and optionally the workspace-level URL.
5. **Real test calls to and from an owner-approved number**: one answered inbound, one missed inbound, one inbound that hangs up during the greeting (to see code 9), one answered outbound and one unanswered outbound. Never use a customer's number.
6. **The raw bodies and headers of those deliveries**, captured by the Developers endpoint. Redact phone numbers and names before they are shared or saved as fixtures.
7. **The workspace user list** (`GET /v1/workspaces/users`) for the same workspace, so `userId` can be compared with the webhook.
8. **For partner provisioning only**: a partner key from `partners.hatif.io` (API keys page) and the partner agreement in force. Without the agreement, completing a registration returns 409.

---

## 1. Base origin

| Fact | Label |
|---|---|
| One origin for every workspace: `https://api.voxa.sa` ("Prod"). It is not per account; the credentials decide which workspace a call reaches. | PUBLISHED <https://docs.hatif.io/service-login-23264597e0.md> |
| Marketers hard-codes `https://api.voxa.sa`. | REPO-LIVE `M:api/_lib/hatif.ts:21` |
| The partner portal is `partners.hatif.io` and the dashboard is `app.hatif.io`; the API stays on `voxa.sa`. | PUBLISHED <https://docs.hatif.io/1-create-registration-46775300e0.md> |

## 2. Authentication

**Token request** (PUBLISHED <https://docs.hatif.io/service-login-23264597e0.md>; REPO-LIVE `M:api/_lib/hatif.ts:55-91`):

```
POST https://api.voxa.sa/connect/token
Content-Type: application/x-www-form-urlencoded

client_id=<workspace key id>&client_secret=<workspace key secret>&grant_type=client_credentials&scope=VoxaAPI
```

Response `200`: `{ "access_token": "eyJh…", "token_type": "Bearer", "expires_in": 1295999 }`

| Fact | Label |
|---|---|
| `scope=VoxaAPI` with a workspace key. `scope=PartnerAPI` with a partner key from the partner portal. | PUBLISHED (service login page) |
| The partner endpoint pages also say "the token must carry the `VoxaAPI` scope". This contradicts the partner overview's `PartnerAPI`. Try `PartnerAPI` first. | PUBLISHED <https://docs.hatif.io/1-create-registration-46775300e0.md>; which one is right is NOT VERIFIED |
| `expires_in` is in seconds. The published example is `1295999` (about 15 days). | PUBLISHED |
| Marketers caches the token for `expires_in` minus 60 s, uses 3600 s when `expires_in` is missing, and on a 401 drops the cache and retries once. | REPO-LIVE `M:api/_lib/hatif.ts:83-89`, `:103-107` |
| Every API call sends `Authorization: Bearer <access_token>`. A dashboard login token authenticates but gets `403` (`MissingVoxaApiScope`). | PUBLISHED (every endpoint page); Bearer use REPO-LIVE `M:api/_lib/hatif.ts:97-99` |
| Calling `/connect/token` from browser JavaScript returns `500`. Call it from the server only. | PUBLISHED (service login page) |
| Endpoint pages also say "mint one with `POST /v1/api-credentials`". That endpoint has no page of its own. | NOT VERIFIED |
| Credentials are made in Settings → API Connect → API Credentials by a member with API-access permission. The secret is shown once; when it is lost, you make new credentials. | PUBLISHED <https://hatif.io/features/integrations> |

## 3. Endpoints

All of these live under `https://api.voxa.sa` and need a `VoxaAPI` bearer token.

### 3.1 Calls: no list and no get-one API

| Fact | Label |
|---|---|
| No published endpoint lists calls or returns one call. The only one, `GET /v1/partner-api/workspace/calls`, is marked "Not available yet", returns `501` and has the status "designing". | PUBLISHED <https://docs.hatif.io/not-available-yet-list-calls-46775319e0.md> |
| So the post-call webhook is the only source of call data. A call is lost if every retry fails, and there is nothing to backfill or reconcile from. Marketers treats the REST API as a debug fallback only. | REPO-LIVE `M:api/_lib/hatif.ts:14-18` |
| `GET /v2/conversations/service-account/{conversationId}/timeline?contentFilter=5` returns call rows (`status`, `durationOrSize`, `ringingDuration`, `sourceType`, `sourceId`, `playbackAttachment`) but no `callId`, `recordingUrl` or transcript. It cannot rebuild a call. | PUBLISHED <https://docs.hatif.io/get-conversation-timeline-31050009e0.md> |

### 3.2 Recordings

| Fact | Label |
|---|---|
| No recordings endpoint is published. The only way to reach a recording is the `recordingUrl` field in the webhook. | PUBLISHED (no such page in <https://docs.hatif.io/llms.txt>) |
| Marketers stores `recordingUrl` exactly as received and plays it from that URL; it never re-hosts it. | REPO-LIVE `M:api/webhook/hatif-call.ts:280`, `:506` |
| Whether the URL expires, needs authentication, or can be fetched server-side. | NOT VERIFIED |

### 3.3 Channels (numbers)

`GET /v1/channels/service-account?SkipCount=0&MaxResultCount=100[&type=PhoneNumber|Whatsapp|PhoneNumberAndWhatsapp]`

| Fact | Label |
|---|---|
| Returns `{ totalCount, items: Channel[] }`, paged by offset (`MaxResultCount` defaults to 100). | PUBLISHED <https://docs.hatif.io/get-channels-22655014e0.md> |
| A Channel has `id`, `workspaceId`, `name`, `type` (integer), `phoneNumberType`, `isBringYourOwnNumber`, `phoneNumber{ id, number, phoneNumberStatus, type, region, provider, isInboundOnly, … }`, `workingHours`, `inboundAgentConfiguration`, `smartReconnectConfiguration`, `evaluationTemplateId`, `whatsAppInfo`, `isConversationPrivacyEnabled` and timestamps. | PUBLISHED |
| `postCallWebhookUrl` and `webhookSecret` are not in the published response. | PUBLISHED (absent) |
| Marketers reads `type` as 1 = Phone, 2 = WhatsApp, 3 = Phone+WhatsApp. It also reads `phoneNumber` as a string and `postCallWebhookUrl` as a field, which contradicts the published object shape. Parse `phoneNumber` both ways. | REPO-LIVE `M:api/_lib/hatif.ts:119-135` (written for v1; the type codes are NOT VERIFIED against the reference) |
| The partner endpoint `GET /v1/channels` ("list the workspace's channels") has no published response schema. | PUBLISHED <https://docs.hatif.io/list-the-workspaces-channels-46775314e0.md> |

### 3.4 Users (agents)

`GET /v1/workspaces/users`

| Fact | Label |
|---|---|
| Returns a plain array with no paging. Each item has `id` (workspace user record), `workspaceId`, `userId` (identity user, or the AI agent id), `email` (null for AI agents), `name` (localised by `Accept-Language`), `logoUrl`, `role` (1 = Owner, 2 = Member), `isAiAgent`, `phoneNumber` and `creationTime`. Pending and Suspended members are left out. | PUBLISHED <https://docs.hatif.io/get-workspace-users-27985900e0.md> |
| Marketers never calls this endpoint. It maps agents through a hand-seeded `users.hatif_user_id`, matched against the webhook's `userId`. | REPO-LIVE `M:api/webhook/hatif-call.ts:395-420` |
| Teams: `List Teams`, `Get Team`, `Add Team Members` and related pages exist. Not needed for calls. | PUBLISHED (index) |

### 3.5 Contacts (read and write)

| Endpoint | Behaviour | Label |
|---|---|---|
| `GET /v1/contacts?SkipCount=&MaxResultCount=&name=&phoneNumber=` | Partial matches. `MaxResultCount` defaults to 10. **The page comes back wrapped under a top-level `id` key**: `{ "id": { "totalCount", "items" } }`. | PUBLISHED <https://docs.hatif.io/get-contacts-23264630e0.md>; REPO-LIVE `M:api/_lib/hatif.ts:158-181` (pages of 1,000) |
| `POST /v1/contacts/search` with body `{ phoneNumber, name, customPropertyFilters, skipCount, maxResultCount, sorting }` | Not wrapped: `{ totalCount, items }`. `phoneNumber` is a **partial** match, so narrow the hits to the exact number yourself. | PUBLISHED <https://docs.hatif.io/search-contacts-24015162e0.md>; REPO-LIVE `M:api/_lib/hatif.ts:183-197` |
| `POST /v1/contacts` with body `{ name*, phoneNumber*, email, company, position, note, customFields }` | **Upserts by the exact phone number**: never a 409, never a duplicate. It sets `isAnonymous=false`. The server normalises `966…` to `+966…`. The response is `{ "id": <full contact object> }`. | PUBLISHED <https://docs.hatif.io/create-contact-23264628e0.md>; REPO-LIVE `M:api/_lib/hatif.ts:199-228` |
| `PUT /v1/contacts/{contactId}` | `name`, `email`, `company` and `position` change only when non-empty. `phoneNumber` is ignored. The response is wrapped under `id`. | PUBLISHED <https://docs.hatif.io/update-contact-38205663e0.md> |
| `GET /v1/contacts/{contactId}` | Not wrapped. Returns `404` for another workspace's contact. | PUBLISHED <https://docs.hatif.io/get-contact-by-id-38225768e0.md> |
| `PUT /v1/contacts/{contactId}/properties/{propertyId}` | Sets one custom property value. | PUBLISHED (index) |
| `GET /v1/contacts/{contactId}/history` | The contact's field-change audit trail, not calls. | PUBLISHED <https://docs.hatif.io/contacts-history-38233736e0.md> |

The reference writes the path parameter as the bare word `contactId` (no braces). Substitute the GUID.

A number Hatif rejects comes back as `400` `Voxa:InvalidMobileNumberFormat` (a digit too many or too few). Retrying the same number fails the same way. REPO-LIVE `M:api/cron/hatif-contact-sync.ts:331-338`.

### 3.6 Webhooks, keys and workspaces

| Question | Answer | Label |
|---|---|---|
| Is there an API to register a call webhook? | **No.** `PUT /v1/partner-api/workspace/webhooks` is "Not available yet" (`501`, "designing"). It is planned to carry payment-received, contract-signed and call-started/ended events. | PUBLISHED <https://docs.hatif.io/not-available-yet-set-events-webhook-46775320e0.md> |
| Where is the call webhook set? | In the dashboard, Settings → API Connect: one post-call webhook URL per channel, plus a workspace-level URL. HTTPS only. An admin can do it without the Hatif team. | PUBLISHED <https://hatif.io/features/integrations>, <https://docs.hatif.io/call-webhook-27942274e0.md>; REPO-LIVE `M:docs/prd/calling.md:41` (a comment at `M:api/webhook/hatif-call.ts:4-6` still says the Hatif team sets it, which is out of date) |
| Each new channel needs the URL set by hand. | | REPO-LIVE `M:docs/prd/calling.md:122` |
| Is there an API to create signing keys? | No. Signing keys are made per channel in the dashboard. | PUBLISHED (integrations page) |
| Is there a partner API? | **Yes.** Registration: `POST /v1/partner-api/registrations` → verify the mobile code → send and verify the email code → `POST /v1/partner-api/registrations/{registrationId}/complete`, which returns `{ workspaceId, userId, apiCredential{ clientId, clientSecret (shown once), description, createdAt } }`. Another key: `POST /v1/partner-api/customers/{workspaceId}/api-credentials`. There are also plans and quote payment links, wallet balance, available and assigned numbers, an activation link, and an AI-agent SIP connect and disconnect. | PUBLISHED <https://docs.hatif.io/1-create-registration-46775300e0.md>, <https://docs.hatif.io/5-complete-registration-workspace-workspace-key-46775306e0.md>, <https://docs.hatif.io/issue-another-workspace-key-46775307e0.md> |
| Partner errors | `complete`: `400` (code not verified), `404` (not your registration), `409` (no partner agreement in force). `registrations`: `404` (the mobile is mid-registration with another partner), `429` (too many codes in a minute). Calling `complete` again returns the same workspace with a new key. | PUBLISHED (same pages) |
| Partner API used anywhere? | Not by either repo. | NOT VERIFIED |

### 3.7 Outbound IVR (only if the adapter needs it)

| Fact | Label |
|---|---|
| `POST /v1/outbound-ivr` takes `channelId*`, `destinationNumber*` (E.164, **`+966…` per the reference**), `webhookUrl*` (absolute, called at a terminal status), `externalId` (an **idempotency key**, unique per workspace) and `flowId`, or else `audioFileUrl` (WAV) with `options[]` (≤12 items of `{ digit, description (1–500), responseMessageFileUrl }`). Optional: `welcome/success/failedMessageFileUrl`, `maxAudioRetries`, `inputTimeoutMs`, `digitTimeoutMs`. | PUBLISHED <https://docs.hatif.io/create-outbound-ivr-41809375e0.md> |
| **The reference now says TTS is no longer accepted** (`ttsText` and `ttsVoice` are legacy and always null). Marketers still sends `ttsText`/`ttsVoice` and strips the `+` ("payloads with '+' get 400'd"). Build to the reference, then confirm live. | REPO-LIVE `M:api/_lib/hatif.ts:257-319` versus PUBLISHED; current behaviour NOT VERIFIED |
| The IVR webhook body (`OutboundIvrWebhookPayload`) has `id`, `flowId`, `externalId`, `workspaceId`, `channelId`, `destinationNumber`, `status` (0 Pending, 1 Initiated, 2 Ringing, 3 InProgress, 4 Completed, 5 NoAnswer, 6 Busy, 7 Failed; 4–7 terminal), `result` (0 None … 9 PartiallyAnswered), `pressedDigit`, `answers[]`, timing fields, `callDurationSeconds`, `callId`, `errorMessage` and `hangupCause`. There is no answering-machine detection: voicemail arrives as status 4 with result 2. | PUBLISHED <https://docs.hatif.io/outboundivrwebhookpayload-17061485d0.md> |
| `POST /v1/support/upload-audio` (multipart; up to 10 MB; Hatif converts to WAV 8 kHz mono). It returns JSON or a plain-text URL. The current index lists "Upload Audio File" but its path was not checked. | REPO-LIVE `M:api/_lib/hatif.ts:328-343`, `M:docs/prd/calling.md:117` |

---

## 4. The post-call webhook ("Call Completed")

### 4.1 Delivery

| Fact | Label |
|---|---|
| `POST`, JSON body. The only documented event is "Call Completed". | PUBLISHED <https://docs.hatif.io/call-webhook-27942274e0.md> |
| A `200` is success. Failed deliveries are retried up to 5 times, after 2, 4, 8, 16 and 32 minutes. | PUBLISHED; REPO-LIVE `M:docs/prd/calling.md:52` |
| **Hatif turns the whole integration off after 3 non-2xx responses in a row.** This happened on 2026-09-02 and stopped all call logging until someone switched it back on. Always return 2xx once the request is authenticated, including for payloads you don't understand, and log them loudly instead. | REPO-LIVE `M:api/webhook/hatif-call.ts:162-192` (not in the reference) |
| The same URL also receives non-call lifecycle events with no call fields, such as `eventType: "LastEventUpdated"` and `"AssignmentChanged"`. Acknowledge them with 200 and ignore them. | REPO-LIVE `M:api/webhook/hatif-call.ts:153-160`, `:541` |
| No event arrives while a call rings. Of about 1,500 calls in 120 days, none arrived before hang-up; a missed inbound call arrives about 1 s after it ends. Hatif cannot drive a live "incoming call" screen. | REPO-LIVE `M:docs/prd/calling.md:120` |
| A handler error should still be acknowledged. Marketers logs it and returns 200, because a 500 only spends retries on a payload that will fail the same way. | REPO-LIVE `M:api/webhook/hatif-call.ts:198-207` |

### 4.2 Signature

| Fact | Label |
|---|---|
| Header `X-Voxa-Signature` carries **lowercase hex** HMAC-SHA256 of the **raw request body bytes** (UTF-8), keyed with the channel's signing key (`webhookSecret`). Compare in constant time. | PUBLISHED <https://docs.hatif.io/call-webhook-27942274e0.md>; REPO-LIVE `M:api/_lib/hatif.ts:436-468` |
| The header is sent **only when the channel has a signing key**. If the key is deleted, Hatif keeps delivering, unsigned. Each channel has its own key; to rotate, delete the key and create a new one. | PUBLISHED <https://hatif.io/features/integrations> |
| Read the raw body once and verify before parsing JSON. | REPO-LIVE `M:api/webhook/hatif-call.ts:94-96` |
| Marketers also accepts `?secret=<shared secret>` in the URL, and falls back to it when the signature fails. The reason: an admin can make a new signing key in the dashboard at any time, and a signature-only check would then reject every call. Developers should decide on purpose whether to keep this fallback. A secret in the URL ends up in logs. | REPO-LIVE `M:api/webhook/hatif-call.ts:97-135` |
| Nothing signs a timestamp, so replay protection is only idempotency on `callId`. | PUBLISHED (absent) |

### 4.3 Payload fields

The published schema (<https://docs.hatif.io/call-webhook-27942274e0.md>, with object detail at <https://docs.hatif.io/call-webhook-11042112d0.md>) is flat. Marketers saw the shape change in July 2026: every event was rejected until it was rewritten to unwrap envelopes (`data`, `payload`, `event`, `call`, `callData`, `result`, `body`, and `data.call`/`payload.call`) and to accept snake_case and alias names (`M:api/webhook/hatif-call.ts:146-152`, `:586-684`). Parse tolerantly and store the raw body.

| Field | Type | Meaning | Label |
|---|---|---|---|
| `callId` | uuid, required | The call's id. **Use it as the idempotency key.** The object-schema page leaves it out; the webhook page includes it. Marketers also accepts `call_id`, `callID` and `id`. | PUBLISHED; REPO-LIVE `M:api/webhook/hatif-call.ts:291`, `:630` |
| `workspaceId` | uuid, required | The workspace. | PUBLISHED |
| `channelId` | uuid, required | The channel (number) the call used. Marketers will not ingest an event without it. | PUBLISHED; REPO-LIVE `M:api/webhook/hatif-call.ts:631-632` |
| `status` | integer, required | Call status (§5). It **can be missing in practice**, so never default it to 0. | PUBLISHED; REPO-LIVE `M:api/webhook/hatif-call.ts:656-657` |
| `type` | integer, required | Direction: 1 Inbound, 2 Outbound. Marketers treats anything that isn't 1 as outbound. | PUBLISHED; REPO-LIVE `M:api/_lib/hatif.ts:378-380` |
| `creationTime` | date-time, required | When the record was created; use it as the call time. **Until September 2026 it came without a zone** (for example `2026-07-23T13:09:30.858173`). It is UTC: add `Z` when the zone is missing. | PUBLISHED; REPO-LIVE `M:api/webhook/hatif-call.ts:562-572` |
| `callerNumber` | string or null | The caller's number. | PUBLISHED |
| `calleeNumber` | string or null | The callee's number. | PUBLISHED |
| `contactNumber` | string or null | The contact's number (the customer side). Marketers prefers it, then caller for inbound and callee for outbound. | PUBLISHED; REPO-LIVE `M:api/webhook/hatif-call.ts:236-243` |
| `contactId` | uuid or null | The Hatif contact. | PUBLISHED |
| `pickupTime` | date-time or null | When the call was answered. Same zone quirk as `creationTime`. | PUBLISHED; REPO-LIVE `M:api/webhook/hatif-call.ts:661` |
| `hangupTime` | date-time or null | When the call ended. Same zone quirk. | PUBLISHED; REPO-LIVE `M:api/webhook/hatif-call.ts:662` |
| `callLength` | string or null | `"HH:MM:SS"`, for example `"00:05:32"`. Marketers also parses `MM:SS` and plain seconds. | PUBLISHED; REPO-LIVE `M:api/_lib/hatif.ts:394-411` |
| `userId` | uuid or null | The user who handled the call. **The only stable agent identity in the payload.** | PUBLISHED; REPO-LIVE `M:api/webhook/hatif-call.ts:395-407` |
| `userName` | string or null | The agent's display name. Live, it is often a **first name only**, so it rarely matches a full-name roster. | PUBLISHED; REPO-LIVE `M:api/webhook/hatif-call.ts:397-399` |
| (agent email) | absent | **No email field of any spelling** appeared in the last 200 live payloads. Get it by joining `userId` to `GET /v1/workspaces/users` (join not verified), or by an explicit mapping. | REPO-LIVE `M:api/webhook/hatif-call.ts:54-57`, `:395-399` |
| `aiAgentId` | uuid or null | The AI agent that handled the call; null for human calls. | PUBLISHED |
| `recordingUrl` | string or null | Link to the audio. | PUBLISHED |
| `transcription` | object or null | `{ text: string \| null, words: Word[] \| null }` | PUBLISHED |
| `transcription.words[]` | object | `text` (string), `start` and `end` (seconds), `type` (`"word"` or `"punctuation"`), `speaker` (string; the reference says "agent or user"), and sometimes `role` (`"Agent"` or `"Customer"`). | PUBLISHED (no `role` in the reference); REPO-LIVE `M:src/types/index.ts:2352-2364` |
| `summary` | string or null | AI summary, as markdown-like text: `### heading` lines and `∙ item` lines. | PUBLISHED; REPO-LIVE `M:src/lib/hatif/transcript.ts:5-7` |
| `sentiment` | integer or null | 1 Positive, 2 Neutral, 3 Negative, 4 Mixed, 5 Unknown. | PUBLISHED; REPO-LIVE `M:api/_lib/hatif.ts:382-392` |
| `evaluationCriteriaResult` | array or null | Items with `id`, `dataType` (for example `"String"` or `"Boolean"`), `description`, `value` and `rationale`. | PUBLISHED; REPO-LIVE `M:src/types/index.ts:2366-2372` |
| `selectedDigit`, `digit`, `selectedOption{digit,label}`, `optionDigit`, `optionLabel` | string | IVR result fields. Marketers accepts all of these spellings; none is in the reference. | REPO-LIVE `M:api/webhook/hatif-call.ts:70-77`, `:250-262`; names NOT VERIFIED |
| `eventType` | string | Present on the lifecycle events in §4.1 (also read as `event_type`, `event` or `type` when it is a string). | REPO-LIVE `M:api/webhook/hatif-call.ts:543-548` |

### 4.4 Example payload

Shape taken from the Marketers handler and tests (`M:api/webhook/hatif-call.ts:40-78`, `M:api/_lib/geoPreference/__tests__/hatifDialogue.test.ts:11-48`, `M:src/types/index.ts:2352-2372`). Every id, number, name and URL below is fake.

```json
{
  "callId": "00000000-0000-4000-8000-0000000000c1",
  "workspaceId": "00000000-0000-4000-8000-0000000000a1",
  "channelId": "00000000-0000-4000-8000-0000000000b1",
  "creationTime": "2026-10-20T09:15:03.120Z",
  "status": 1,
  "type": 2,
  "callerNumber": "+966500000000",
  "calleeNumber": "+966500000001",
  "contactId": "00000000-0000-4000-8000-0000000000d1",
  "contactNumber": "+966500000001",
  "pickupTime": "2026-10-20T09:15:11.480Z",
  "hangupTime": "2026-10-20T09:16:53.020Z",
  "callLength": "00:01:42",
  "userId": "00000000-0000-4000-8000-0000000000e1",
  "userName": "Test Agent",
  "aiAgentId": null,
  "recordingUrl": "https://recordings.example.invalid/fake-call.mp3",
  "transcription": {
    "text": "ألو. معك وكيل تجريبي من شركة تجريبية.",
    "words": [
      { "text": "ألو", "start": 0.5, "end": 0.8, "type": "word", "speaker": "speaker_1", "role": "Customer" },
      { "text": ".", "start": 0.8, "end": 0.9, "type": "punctuation", "speaker": "speaker_1", "role": "Customer" },
      { "text": "معك", "start": 1.0, "end": 1.3, "type": "word", "speaker": "speaker_0", "role": "Agent" },
      { "text": "وكيل", "start": 1.3, "end": 1.6, "type": "word", "speaker": "speaker_0", "role": "Agent" }
    ]
  },
  "summary": "### الغرض\n∙ متابعة طلب تجريبي\n### النتيجة\n∙ طلب العميل موعدًا",
  "sentiment": 2,
  "evaluationCriteriaResult": [
    { "id": "criterion-1", "dataType": "Boolean", "description": "Agent introduced the company", "value": "true", "rationale": "Fake rationale" }
  ]
}
```

A lifecycle event that must be acknowledged and dropped (REPO-LIVE `M:api/webhook/hatif-call.ts:153-160`). Only `eventType` was observed; the other fields are not known:

```json
{ "eventType": "AssignmentChanged" }
```

## 5. Status codes

| Code | Published name | Marketers stores | Label |
|---|---|---|---|
| 0 | Active | `active` | PUBLISHED, REPO-LIVE |
| 1 | Completed | `completed` | PUBLISHED, REPO-LIVE |
| 2 | Missed | `missed` | PUBLISHED, REPO-LIVE |
| 3 | RejectedByCaller | `rejected_by_caller` | PUBLISHED, REPO-LIVE |
| 4 | RejectedByCallee | `rejected_by_callee` | PUBLISHED, REPO-LIVE |
| 5 | NoAnswer | `no_answer` | PUBLISHED, REPO-LIVE |
| 6 | Cancelled | `cancelled` | PUBLISHED, REPO-LIVE |
| 7 | Failed | `failed` (has never arrived live) | PUBLISHED, REPO-LIVE `M:docs/prd/calling.md:28` |
| 8 | Ringing | `ringing`. It is on the webhook page but not on the object-schema page. Live, the 73 `ringing` rows were final events with no hang-up time. | PUBLISHED <https://docs.hatif.io/call-webhook-27942274e0.md>; REPO-LIVE `M:docs/prd/calling.md:120` |
| **9** | **not published** | **`missed`**. All 113 seen (April to October 2026) were inbound calls that ended in the line's own greeting, with one speaker and no agent: the caller hung up before reaching anyone. Since August they end 2–4 s in. Stored as `failed`, they missed every call-back path. | REPO-LIVE `M:api/_lib/hatif.ts:361-368`, `M:api/_lib/__tests__/hatifCallStatus.test.ts:16-20`, `M:docs/prd/calling.md:28` |
| any other, or missing | | `unknown`, logged with `console.error`. Never guess. | REPO-LIVE `M:api/_lib/hatif.ts:369-374`, test `:22-29` |

## 6. Rate limits

| Fact | Label |
|---|---|
| **120 requests a minute per workspace**, shared by all credentials (more keys don't raise it), in a fixed 60-second window. Going over returns `429` with `Retry-After` (seconds until the window resets) and `X-RateLimit-Limit`. Support can raise it. | PUBLISHED <https://docs.hatif.io/rate-limiting-2280162m0.md> |
| The window starts at the workspace's first request, so two jobs a minute apart can share one window. At 60 writes a tick, every other tick hit 429; Marketers caps a tick at 45 writes, 3 at a time. Outbound IVR draws on the same budget. | REPO-LIVE `M:api/cron/hatif-contact-sync.ts:18-21`, `:62-69` |
| On 429, stop the batch and resume next window. On 401/403, stop loudly (credentials). On 400, park the item, since a retry fails the same way. | REPO-LIVE `M:api/cron/hatif-contact-sync.ts:24-28`, `:323-338` |
| Partner `POST /v1/partner-api/registrations` has its own `429` for "too many codes in one minute". | PUBLISHED <https://docs.hatif.io/1-create-registration-46775300e0.md> |

## 7. Known quirks

1. **Duplicate deliveries.** The retries in §4.1 mean the same `callId` can arrive more than once. Upsert on `callId` (Hatif sends a UUID, so it can be the row id). Marketers writes last-writer-wins (`M:api/webhook/hatif-call.ts:15-16`, `:291`, `:514-527`). A late retry of an older delivery could overwrite a newer one; Marketers has no guard. Consider not letting a final status regress to `ringing`/`active` (NOT VERIFIED that this happens).
2. **Non-call events on the call URL** (`LastEventUpdated`, `AssignmentChanged`): acknowledge and drop them (§4.1).
3. **Three non-2xx responses in a row turn the integration off** (§4.1).
4. **Missing agent email** (§4.3). Map agents by `userId`. A name match fails because `userName` is often a first name. Include inactive app users when matching: the two busiest Marketers callers had left the company and were never matched (`M:api/webhook/hatif-call.ts:361-366`).
5. **Role labels in transcripts.** The reference only promises `speaker` ("agent or user"). Live, 100% of transcribed calls are diarized, but `speaker` is `speaker_0`/`speaker_1` or `ch_0`/`ch_1`, and only **3.6%** carry `role` (`Agent`/`Customer`), which first appeared in July 2026 (`M:worker/src/runCallAnalysisJob.ts:28-34`, `M:api/_lib/geoPreference/__tests__/hatifDialogue.test.ts:4-9`). When `role` is present, use it; otherwise infer (`M:api/_lib/geoPreference/__tests__/hatifDialogue.test.ts:40-68`). A newer Marketers comment says "Hatif tags every transcribed word with `role`" (`M:src/lib/hatif/transcript.ts:5`). The two comments disagree; treat `role` as optional.
6. **Zone-less timestamps** before September 2026 (§4.3).
7. **Recording link lifetime** is unknown (§3.2). Developers keeps call audio in private storage elsewhere (see `docs/maqsam-integration.md`). Copy the audio when it first arrives, then verify the copy.
8. **No pre-answer event and no call API.** The webhook is everything; there is nothing to backfill, so a delivery lost after 5 retries is gone (§3.1).
9. **Response wrapped under `id`** on list, create and update contact (§3.5). Search and get-by-id are not wrapped.
10. **Phone formats.** The server stores `+966…`. Contact search matches part of a number, so check the exact number after searching. Normalise every number Hatif sends to E.164; Marketers also strips a Saudi trunk `0` written after `966` (`M:api/_lib/hatif.ts:413-434`).
11. **The outbound IVR reference changed** (TTS dropped, `+` now in the examples) since the Marketers code was written (§3.7).
12. **Unsigned deliveries** follow if a channel's signing key is deleted (§4.2).
13. **A missing `status`** must be stored as `unknown`, never as 0 (`active`) (§4.3).

## 8. Rules the adapter must follow

- Get the token server-side with `scope=VoxaAPI`, cache it until `expires_in` minus a margin, and re-fetch once on 401.
- Verify `X-Voxa-Signature` (lowercase hex HMAC-SHA256 of the raw body) in constant time before parsing.
- Acknowledge every authenticated delivery with 2xx; log what you don't understand instead of rejecting it.
- Idempotency key: `callId`.
- Map status 0–8 as published, **9 → missed**, and anything else or missing → `unknown`, logged.
- Stay under 120 requests a minute per workspace, and respect `Retry-After`.
- Store the raw body for forensics, with personal data handled under the project's rules.

## 9. Partner API: automatic onboarding (S6)

Read 2026-11-16 from the public reference (index <https://docs.hatif.io/llms.txt>, section "Partner API"). The pages are OpenAPI 3.0.1 on server `https://api.voxa.sa`. Wassel holds **no partner key**, so none of this has been called. Everything below is **built to the published spec, not observed live**. Lines marked **ASSUMED — confirm with Hatif** are our reading where the reference is silent or contradicts itself; they are repeated as code comments in `api/_lib/telephony/hatifPartner.ts`.

### 9.1 Tokens

| Fact | Label |
|---|---|
| Partner key from `partners.hatif.io` → API keys (`client_id`, `client_secret`, secret shown once). Exchange at `POST /connect/token`, `grant_type=client_credentials`, `scope=PartnerAPI`, then `Authorization: Bearer`. | PUBLISHED <https://docs.hatif.io/1-create-registration-46775300e0.md> |
| The same page's security scheme says the token "must carry the `VoxaAPI` scope". We send `PartnerAPI` for the partner key. | **ASSUMED — confirm with Hatif** |
| Registration calls (§9.2) use the **partner** token. | PUBLISHED (registration overview) |
| `balance`, `quotes/balance`, `activation-link` and `phone-number` say "call with the **workspace token**": the workspace key from §9.2 step 5, `scope=VoxaAPI`. | PUBLISHED |
| `workspace/catalog`, `workspace/quotes`, `workspace/quotes/{id}` and `workspace/available-numbers` do not say which token. We use the workspace token, as the `/workspace/` path suggests. | **ASSUMED — confirm with Hatif** |

### 9.2 Register the customer

| Step | Call | Request | Success | Errors | Label |
|---|---|---|---|---|---|
| 1 | `POST /v1/partner-api/registrations` | `CreateRegistration`: `companyNameAr` (≤256), `companyNameEn` (≤256), `crNumber` (≤32, nullable), `businessSize` (1=2–5, 2=6–9, 3=10–50, 4=50+, 5=Solo), `industry` (integer; only "7=Food & beverage" is published), `name` (≤100), `email`, `mobileNumber` (`+966500000001`), `agreedToTermsOfService` (true only after the customer accepted Hatif's terms) | `200 {registrationId, expiresAt}`; sends a code to the mobile (WhatsApp/SMS). Same mobile again resumes and replaces details | 400 invalid mobile / terms / missing field; 404 mobile mid-registration with another partner; 429 too many codes this minute | PUBLISHED |
| — | `PUT /v1/partner-api/registrations/{id}` | `RegistrationDetails` | 204 | 404 not your registration | PUBLISHED |
| — | `POST /v1/partner-api/registrations/{id}/mobile-otp` | — | 200 (a still-valid code is not replaced) | 404, 429 | PUBLISHED |
| 2 | `POST /v1/partner-api/registrations/{id}/verify-mobile` | `{otpCode}` (exactly 4 characters) | `200 {success, hasExistingUser}` | 400 wrong or expired code; 404 | PUBLISHED |
| 3 | `POST /v1/partner-api/registrations/{id}/email-otp` | — | `200 {success, requiresEmailVerification}`; false means the email already belongs to this mobile's account: skip step 4 | 400 a detail refused (CR number or email in use: fix with `PUT`, call again); 404 also "mobile not verified yet"; 429 | PUBLISHED |
| 4 | `POST /v1/partner-api/registrations/{id}/verify-email` | `{otpCode}` | 200 | 400 wrong or expired; 404 | PUBLISHED |
| 5 | `POST /v1/partner-api/registrations/{id}/complete` | `{apiKeyDescription}` (≤200) | `200 {workspaceId, userId, apiCredential{clientId, clientSecret (once), description, createdAt}}`; calling again returns the same workspace with a **new** key | 400 a code not verified; 404; 409 no partner agreement in force | PUBLISHED |
| — | `POST /v1/partner-api/customers/{workspaceId}/api-credentials` | `{description}` | `200 ApiCredential`; old keys keep working | 403 not registered by you / customer removed you; 404 | PUBLISHED (not used in S6) |
| — | Industry code for real estate | — | — | — | **ASSUMED — confirm with Hatif**: `config/telephony.json` `partnerOnboarding.industryCode` is `null`, and the live adapter refuses to register until it is set |

### 9.3 Plan, payment and number

| Call | Request | Success | Errors | Label |
|---|---|---|---|---|
| `GET /v1/partner-api/workspace/catalog` | — | `{isTrial, currentPlanId, subscriptionEndDate, maxDiscountRate, plans[{id, nameEn, nameAr, price, setupFee, billingCycleType, includedNumberChoices[]}]}`; prices in **milli-SAR** | — | PUBLISHED |
| `GET /v1/partner-api/workspace/available-numbers?type=&region=` | `type` ∈ `FixedNumber` (default, needs `region`), `MobileNumber`, `UnifiedNumber`, `TollFreeNumber`; `region` ∈ `Riyadh`, `Western`, `Eastern`, `Northern`, `Qassim`, `Southern` | `[{id, number, type, region}]` ("a few") | — | PUBLISHED |
| `POST /v1/partner-api/workspace/quotes` | `planId` (required), `phoneNumberId` (optional, reserved until the quote expires), `discountPercentage` (0–100, ≤ `maxDiscountRate`), `expirationDays` (1–30), `includedNumberType` (trial upgrade) | `Quote {id, status, amount (before VAT, milli-SAR), vatAmount, totalAmount, paymentUrl, expiresAt}`. Nothing is charged until the customer pays | 400 plan not eligible or discount above maximum | PUBLISHED |
| `GET /v1/partner-api/workspace/quotes/{quoteId}` | — | `Quote` (poll for payment) | 404 | PUBLISHED |
| Quote `status` values | — | Not enumerated (`string`; the balance quote says `integer`). We treat a case-insensitive `paid`, `completed` or `succeeded` as paid, an expired unpaid quote as expired, and anything else as waiting | — | **ASSUMED — confirm with Hatif** |
| Payment-received event | — | `PUT /v1/partner-api/workspace/webhooks` is "not available yet" (§3.6), so Wassel polls the quote | — | PUBLISHED |
| `POST /v1/partner-api/workspace/phone-number` | `{phoneNumberId, channelId}` | `{channelId, number}`; not needed when the number was in the quote | 400 `Voxa:Channel:TrialCannotAssignNumber` …; 403 partner access; 409 `Voxa:PhoneNumber:NotAvailable` | PUBLISHED (not used in S6: the number goes into the quote) |

Wassel never sees or takes card details: the customer pays on Hatif's own `paymentUrl`, opened in a new tab.

### 9.4 Contract and number status

| Fact | Label |
|---|---|
| `POST /v1/partner-api/workspace/activation-link` (workspace token) → `{url}` such as `https://app.hatif.io/ar/activate/{token}`; the same link until it expires; only after payment and once the customer has granted the partner access | PUBLISHED <https://docs.hatif.io/get-activation-link-46871478e0.md> |
| Errors: 401; 403 `Voxa:Partners:NotActive`, `Voxa:Partners:AccessNotGranted`, `Voxa:ApiKeyNotAllowed`; 409 `Voxa:TrialWorkspaceHasNoActivationLink`, `Voxa:ActivationLinkRevoked` (only the owner can issue a new one) | PUBLISHED |
| The older `GET …/contract/signing-link` and `GET …/contract` return 501 and are replaced | PUBLISHED |
| Number status is `channel.phoneNumber.phoneNumberStatus` from `GET /v1/channels/service-account`: **5** waiting for the contract, **6** signed and waiting for Hatif's review and outbound test, **2** active | PUBLISHED |
| How the customer "grants the partner access" (a step in Hatif's app, or automatic for a partner registration) | **ASSUMED — confirm with Hatif**: we show "waiting for Hatif" on `AccessNotGranted` |
| Error bodies carry the `Voxa:…` code as text somewhere in the body; we search the body text for it | **ASSUMED — confirm with Hatif** |

### 9.5 What stays manual

- The post-call webhook URL and each channel's signing key (§3.6): no API yet. After the contract, the existing Settings → Calling wizard guides the person through it.
- Users and agents: no API.

### 9.6 Questions for Hatif before activation (S6 review round 1)

None of these is answered by the published reference. Until each is answered, the code keeps the ASSUMED behaviour above.

1. **Existing Hatif customers.** `verify-mobile` returns `hasExistingUser`. Does `complete` then attach a new workspace to that person's account, or the existing workspace, and can a partner register on behalf of an existing customer at all? Meanwhile an existing customer connects through the manual wizard ("I already have Hatif").
2. **Quotes.** Can a partner void or cancel an unpaid quote? Is a `phoneNumberId` reserved by one quote released when another quote is made? What happens if the customer pays two quotes (double payment, refund)? Wassel keeps earlier unpaid links and counts a payment on any of them.
3. **Registration expiry.** What `expiresAt` on a registration means: do codes stop, does the registration vanish (404), and does `POST /registrations` with the same mobile restart it? Wassel restarts from the saved details.
4. **Terms of service.** May a partner set `agreedToTermsOfService` for the owner, on the owner's tick in Wassel? The real terms URL and version, and what proof of acceptance Hatif wants kept.
5. **Owner sign-in.** How the owner first signs in to the Hatif dashboard after a partner registration (WhatsApp code, "forgot password"), and whether Wassel should say so on screen.
6. **Number status.** The full `phoneNumberStatus` list, including rejection, and from when a channel id exists for a number bought through a quote.
7. **Refunds and invoices.** Refund if the contract is never signed or the number is rejected; who issues the tax invoice; whether Hatif needs the customer's VAT number.
8. **Sandbox.** A test mode or sandbox partner key, so the flow can be proven without real spend.
9. **Limits and tokens.** Rate limits per partner and per workspace, partner token lifetime, and the exact `403` codes on every partner call (for the plain-words mapping).

### 9.7 Owner decisions (not for Hatif)

- The discount rate to offer (`discountPercentage`, up to `maxDiscountRate`); Wassel sends none today.
- The revenue share Wassel accepts.
- Consent: Wassel sends the owner's name, email and mobile (and the company's CR number) to Hatif. Decide the wording the client agrees to and where it is recorded.
