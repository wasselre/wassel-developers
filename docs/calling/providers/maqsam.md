# Maqsam call provider: specification for the Wassel for Developers adapter

Compiled 2026-11-11 for the coder who will build the Maqsam call adapter in Wassel for Developers.
This is documentation only.

## Evidence labels

- **PUBLISHED**: Maqsam's public API reference, fetched 2026-11-11. The index is <https://maqsam.com/apis>; the pages are under `https://portal.maqsam.com/docs/...`.
- **REPO-LIVE**: production code that runs, shown as `file:line`. `D:` is this worktree (`/Users/rayyanabanumay/Coding/Projects/Wassel/app-worktrees/calling-e957236d`). `M:` is the Marketers repo (`/Users/rayyanabanumay/Coding/Projects/Wassel/wassell-claude-code`).
- **NOT VERIFIED**: neither of the above shows it.

**Important: almost nothing about Maqsam is REPO-LIVE.** Every Maqsam capability in Developers is switched off on `origin/main` (checked 2026-11-11): `config/maqsam.json`, `config/maqsam-auto-import.json`, `config/maqsam-incoming.json` and `config/maqsam-voice.json` all say `"enabled": false`. The capability table in `D:AGENTS.md:65-66` says "On in config" for incoming and auto-import; that is out of date. In Marketers, Maqsam is "Shelved" (`M:docs/prd/calling.md:3`), and its code was written before the account existed (`M:api/_lib/maqsam.ts:20-23`).

So facts from that code are labelled **NOT VERIFIED (code, off)**, with the file and line. Two kinds of evidence stand apart:

- The external dialer link, which is deployed (`D:docs/maqsam-integration.md:52-54`).
- A read-only probe recorded in `D:docs/maqsam-integration.md:9`: on 2026-10-06, agents, the call list and one MP3 returned HTTP 200. That is a recorded check, not production code.

## Built to the published spec, not observed live

1. No Maqsam call has ever been imported by running code in either repo. The call object's field types, the 100-row pages, `timestamp` in epoch seconds and `summary` as an `{en, ar}` object are known from the reference and synthetic tests only.
2. **No call webhook has ever been received.** No Notify or Webhook-Step body has been observed: not its encoding (the reference says form-urlencoded), not how `agents` and `inputs` are encoded in a form, not when it fires, not whether it fires more than once per call. Developers replaced the guessed Marketers webhook with a disabled response (`D:docs/maqsam-integration.md:48`).
3. Whether a Webhook Step can send a custom `Authorization` header. Developers' incoming-alert design depends on it (`D:supabase/functions/maqsam-incoming-alerts/handler.ts:43-44,63-66`).
4. The states `initiated` and `ringing`. They are used by Developers code (`D:supabase/functions/maqsam-auto-import/provider.ts:22`, `D:api/_lib/maqsam.ts:115`) but are not in the published state list.
5. How the published states `blocked` and `failed` behave, and every state's meaning beyond its name.
6. The lifetime of a `return_url` recording link.
7. Rate limits (none are published).
8. Whether `agents[].email` is always present on calls handled by people.
9. Whether `state` on an agent is a string or `{state: …}`. Developers code accepts both (`D:supabase/functions/maqsam-incoming-alerts/voice.ts:23`).
10. Autologin inside an iframe on iPhone. It **failed** on the owner's iPhone home-screen app on 2026-10-10 with Maqsam's cookie-blocked message (`D:docs/maqsam-voice.md:40-46`).

## What the owner must provide to test it live

1. **API access switched on** for the company's Maqsam account. Only support@maqsam.com can do this.
2. **The account's `base_url`** and an **access key ID and secret**, from Account Settings → API Credentials, provisioned server-side only, never in chat or the repository. Use credentials issued for this purpose; do not reuse another application's.
3. **One or more active agents** with the right permissions (`outgoingEnabled`/`incomingEnabled`), and the explicit app-user ↔ agent-email mapping.
4. **A Notify (or IVR Webhook Step) configured in the IVR builder**, pointing at the Developers endpoint, with whatever header or secret Maqsam allows. Then **one captured raw delivery** (headers and body) per call type: inbound answered, inbound abandoned, out-of-hours, outbound answered, outbound no-answer. Redact phone numbers and names before sharing.
5. **Owner-approved test calls** to and from a number the owner controls. Never a customer's number.
6. **A sample `GET /v3/calls/id/{id}` response** for one of those test calls (redacted), to pin down field types and the extra states.
7. **One recording fetched both ways**, as MP3 bytes and with `return_url=true`, with the link checked again later to measure how long it lasts.
8. If rate limits matter, **Maqsam support's written limit**.

---

## 1. Base origin

| Fact | Label |
|---|---|
| The API origin is **per account**: `https://api.{base_url}`. The portal is `https://portal.{base_url}`. `base_url` is shown in Account Settings → API Credentials. | PUBLISHED <https://portal.maqsam.com/docs/v3/calls>, <https://portal.maqsam.com/docs/v2/autologin> |
| The account Developers was set up against uses `base_url = mq.maqsam.com`, so `https://api.mq.maqsam.com` and `https://portal.mq.maqsam.com`. The code refuses any other origin and refuses redirects. | NOT VERIFIED (code, off) `D:config/maqsam.json:3-5`, `D:supabase/functions/maqsam-auto-import/provider.ts:37,40`, `D:api/_lib/maqsam.ts:24-26,37` |
| Marketers defaults to `https://api.maqsam.com`, which would be wrong for an account with its own `base_url`. | NOT VERIFIED (code, shelved) `M:api/_lib/maqsam.ts:26,34-36` |
| The deployed external link: `https://portal.{base_url}/phone/dialer#autodial=<digits without +>`. It needs no API and no token; the user must already be signed in to Maqsam. | REPO-LIVE `D:src/lib/maqsam/external.ts:4-11` (deployed per `D:docs/maqsam-integration.md:52-54`); PUBLISHED <https://portal.maqsam.com/docs/v1/auto-dial> |
| Because the origin is per account, store `base_url` per company in settings or the environment, not in shared `config/` (rule in `D:AGENTS.md:26`). | Project rule |

## 2. Authentication

| Fact | Label |
|---|---|
| **HTTP Basic** on every API request: `Authorization: Basic base64(access_key_id:access_secret)`. There is **no token exchange** for server calls. | PUBLISHED <https://portal.maqsam.com/docs/v3/calls> |
| API access must be switched on by support first; until then requests get `403` "API access is not enabled…". `403` also covers a suspended account and used-up trial minutes. | PUBLISHED (same page) |
| `401` "Unauthorized" means bad credentials. | PUBLISHED |
| The only token is the **agent autologin token**: `POST https://api.{base_url}/v2/token` (Basic auth; form or JSON) with `UserEmail=<agent email>`. It returns `{"result":{"token":"…"}}`, **valid for one minute**. `400` "Unknown User Email" means the email is not on the account. | PUBLISHED <https://portal.maqsam.com/docs/v2/autologin> |
| Use the token as `GET https://portal.{base_url}/autologin?auth_token=<token>&continue_path=<portal path>`, which answers `302` to `continue_path` or the dashboard. For a dialer that calls straight away, use `continue_path=/phone/dialer#autodial=<digits>`. | PUBLISHED (same page); NOT VERIFIED (code, off) `D:api/_lib/maqsam.ts:80-89` |
| Developers rate-limits token issuance to once per 20 s per user, and keeps login URLs in memory only. | NOT VERIFIED (code, off) `D:docs/maqsam-voice.md:26-31`, `D:supabase/functions/maqsam-incoming-alerts/handler.ts:54` |

## 3. Endpoints

The response envelope (PUBLISHED, calls, agents and recordings pages):

- Success: `{"result":"success","message": <object or array>}`.
- Error: `{"error": true, "message": "<text>"}`.
- **Exception:** Create Call returns `{"message":"success","call":{"referenceId":…}}`, with the keys the other way round.

### 3.1 Listing calls

`GET /v3/calls` (also `/v3/calls/page/{n}` and `/v3/calls?page={n}`)

| Fact | Label |
|---|---|
| Up to **100 calls a page**. `page` is a positive integer, default 1. Read pages until one has fewer than 100. | PUBLISHED <https://portal.maqsam.com/docs/v3/calls>; NOT VERIFIED (code, off) `D:supabase/functions/maqsam-auto-import/handler.ts:27-35` |
| Optional filters: `phone` (E.164 **digits without `+`**, for example `962789012345`; matches the caller on inbound, the callee on outbound and campaign), `email` (the agent), `start_time` and `end_time` (**UNIX seconds**, inclusive, on creation time). | PUBLISHED |
| `400` for an invalid page, phone, start or end. `404` "Not Found" when no agent has the given `email`. | PUBLISHED |
| How the list is ordered is not stated. Developers pages through a fixed time window with a one-hour overlap. | NOT VERIFIED; code, off: `D:docs/maqsam-auto-sync.md:37-39` |

### 3.2 Getting one call

`GET /v3/calls/id/{id}` or `GET /v3/calls/reference_id/{reference_id}`. Returns `{"result":"success","message":<call>}`, or `404` for a wrong id. PUBLISHED <https://portal.maqsam.com/docs/v3/calls>.

Developers treats the API as the authority: a webhook only says "re-read this id", and its states, phones and recipients are ignored (`D:supabase/functions/maqsam-incoming-alerts/handler.ts:67`, `D:docs/maqsam-incoming-alerts.md:41-44`). NOT VERIFIED (code, off).

### 3.3 Creating a call (click-to-call)

`POST /v3/calls`, form-urlencoded, with `email*` (agent), `phone*` and `caller` (the number to call from). **The agent must be signed in with the dialer open.** Returns `call.referenceId`.

`400` reasons include: agent not found, inactive, not online, busy, in after-call work (ACW), or outgoing disabled; invalid phone or caller; destination disabled; number not on the account; do-not-call registry, restricted country or premium-rate blocks; and the per-number throttle ("You need to wait X before you can call this number again"). PUBLISHED <https://portal.maqsam.com/docs/v3/calls>.

Developers does not use this; it uses the autodial dialer instead (`D:docs/maqsam-integration.md:20-24`).

### 3.4 Recordings

| Fact | Label |
|---|---|
| `GET /v3/recording/id/{id}` or `GET /v3/recording/reference_id/{reference_id}`. By default the body is **`audio/mpeg` (MP3) bytes**. | PUBLISHED <https://portal.maqsam.com/docs/v3/recordings> |
| With `?return_url=true`: `{"result":"success","message":{"url":"…"}}`. The reference warns that anyone holding the URL can download the recording, and **does not say how long it lasts**. | PUBLISHED; lifetime NOT VERIFIED |
| A recording is available "a few seconds after a call ends". Before that, and when there is no recording, the answer is `404`; retry after 10–20 s. A `404` does not prove that no recording will come. | PUBLISHED; NOT VERIFIED (code, off) `D:docs/maqsam-auto-sync.md:40-42` |
| The legacy `GET /v1/recording/{id}` returns `400` "Call ID Not Found" and `404` "Recording Not Found" (retry after 5–10 s). Prefer v3. Marketers' shelved code still uses v1. | PUBLISHED <https://portal.maqsam.com/docs/v1/recordings>; `M:api/_lib/maqsam.ts:164-173` |
| Developers' design: download the bytes server-side (MP3 only, at most 25 MiB, no redirects), keep them in private storage, record size and SHA-256, and **never store a provider URL**. Playback uses a 5-minute signed URL. | NOT VERIFIED (code, off) `D:api/_lib/maqsam.ts:90-111`, `D:api/_lib/maqsamAssets.ts:5-32`, `D:config/maqsam.json:14-16` |

### 3.5 Numbers and channels

There is **no published numbers or channels endpoint**. The `caller` parameter on Create Call and the `callerNumber`/`calleeNumber` fields are the only number data. Marketers used a made-up fixed `channel_id`, because "Maqsam has no channel concept" (`M:api/_lib/maqsam.ts:222-223`). Developers does the same (`D:api/_lib/maqsam.ts:132`). PUBLISHED (absent from <https://maqsam.com/apis>).

### 3.6 Agents (users)

| Fact | Label |
|---|---|
| `GET /v1/agents` and `GET /v1/agents/page/{n}`: up to 100 a page. `0` and `1` are both the first page. Active and inactive agents are both included. | PUBLISHED <https://portal.maqsam.com/docs/v1/agents> |
| Fields: `identifier`, `name`, `email`, `active` (bool), `groups`, `outgoingEnabled`, `incomingEnabled` and `whatsappEnabled` (bool), `state` (`Available`, `Busy`, `Absent` or a user-defined state), `createdAt` (epoch). | PUBLISHED |
| No create or update endpoint for agents. | PUBLISHED (absent) |
| Agents **have an email**, and the email is how Maqsam identifies an agent everywhere (Create Call, `/v2/token`, the `email` filter). Map app users to agents explicitly by email; never take the email from the browser. | PUBLISHED; NOT VERIFIED (code, off) `D:docs/maqsam-voice.md:18-24` |

### 3.7 Contacts (read and write)

`https://api.{base_url}/v2/contacts`, Basic auth. PUBLISHED <https://portal.maqsam.com/docs/v2/contacts>.

| Operation | Request |
|---|---|
| List | `GET /v2/contacts` or `/v2/contacts/page/{n}`; `include_pagination=true` adds `pagination{current_page,total_pages,total_count,per_page}`; 100 a page |
| Get | `GET /v2/contacts/{identifier}` |
| Create | `POST /v2/contacts` with `name*`, `phone*`, `high_priority`, `custom_fields` |
| Update | `PATCH /v2/contacts/{identifier}`; fields merge, and at least one is required |
| Delete | `DELETE /v2/contacts/{identifier}` → "Contact will be deleted shortly" |
| Search | `GET /v2/contacts/search` with `name`, `phone`, `high_priority`, `page` (at least one filter) |

Contact fields: `identifier`, `name`, `phone`, `high_priority`, `custom_fields` (keys are labels by default; `custom_fields_format=ids` gives UUIDs). Lists return a `contact` array; a single contact comes back as a `contact` object.

Errors: `400` ("Invalid Phone Number", "Number Already Used", "Unknown custom field: …"), `404`, and `422` with an `errors` object (for example a duplicate phone). **Unlike Hatif, create does not upsert**: a duplicate number is refused.

Neither repo uses contacts. The custom-field definitions API is separate: <https://portal.maqsam.com/docs/v2/contact_field_definitions>.

### 3.8 Webhooks, keys, workspaces, partner

| Question | Answer | Label |
|---|---|---|
| Is there an API to register webhooks? | **No.** Call notifications are set up by hand in the IVR builder: a **Notify** step, or an **IVR Webhook Step** with URL and method (and, per the support article, headers). | PUBLISHED <https://portal.maqsam.com/docs/v1/ivr>; <https://support.maqsam.com/portal/en/kb/articles/ivr-webhook-step> (blocked to fetch, HTTP 405; summary from search and `D:docs/maqsam-incoming-alerts.md:52-55`) |
| Is there an API to create keys? | No. Keys are made in the portal (Account Settings → API Credentials) once support has switched API access on. | PUBLISHED |
| Is there an API to create workspaces or accounts, or a partner/reseller API? | **No.** None in the 12 listed APIs. | PUBLISHED <https://maqsam.com/apis> |
| Other published APIs (not needed for calls) | Dynamic IVR (DynamicPhone, DynamicAgent, DynamicPlay, DynamicTTS), Audience, Conferencing, Inquiries (sends to a callback URL), WhatsApp (`portal.mq.maqsam.com/docs/v2/whatsapp`). | PUBLISHED <https://maqsam.com/apis> |

---

## 4. The call object (Calls API v3)

PUBLISHED <https://portal.maqsam.com/docs/v3/calls>. The reference describes fields but gives no data types; the types below are inferred.

| Field | Type | Meaning |
|---|---|---|
| `id` | integer (or string) | The call id. **Idempotency key.** |
| `referenceId` | string | The call's reference id (returned by Create Call). |
| `caller` | string | The caller's number, **or the contact's name if saved**. |
| `callee` | string | The callee's number, or the contact's name if saved. |
| `callerNumber` | string | The caller's number. Use this one, not `caller`. |
| `calleeNumber` | string | The callee's number. Use this one, not `callee`. |
| `state` | string enum | See §6. |
| `flags` | unspecified | Call flags; no values are listed. |
| `type` | string enum | `inbound`, `outbound`, `internal` or `campaign`. |
| `timestamp` | integer | When the call started, in **UNIX seconds**. |
| `duration` | number | Call length in seconds. |
| `agents` | array | `[{ identifier, email, name }]`. |
| `ringingTime` | number | Seconds from start to answer. |
| `holdTime` | number | Seconds on hold. |
| `waitingTime` | number | Seconds in the queue before answer. |
| `handlingTime` | number | Seconds an agent handled it. |
| `tags` | array | Tags. |
| `autoTags` | array | Automatic tags. |
| `sentiment` | string | `positive`, `negative` or `neutral` (Marketers and Developers also accept `mixed`). |
| `summary` | object | AI summary **keyed by language**: `{ "en": "…", "ar": "…" }`. |
| `transcription` | string | The full transcript. |
| `segments` | array | `[{ speaker, start_time, end_time, content }]`, where `speaker` is `agent`, `bot`, `customer` or `external`, and times are seconds from the start. |

Customer side: the caller for `inbound`; the callee for `outbound` and `campaign`. Skip `internal` calls. NOT VERIFIED (code, off) `D:supabase/functions/maqsam-auto-import/provider.ts:24`, `D:api/_lib/maqsamIngest.ts:28,31`.

Developers keeps a missing timing missing, and never turns it into 0 (`D:supabase/functions/maqsam-auto-import/provider.ts:11,29-31`). Nor does a later empty response wipe a summary or transcript already received (`:32-33`). NOT VERIFIED (code, off).

### 4.1 Example call object

Shape from the reference and the Developers fixtures (`D:api/_lib/maqsam.test.ts:5`, `D:supabase/functions/maqsam-auto-import/handler.test.ts:4`). All values are fake.

```json
{
  "result": "success",
  "message": {
    "id": 42,
    "referenceId": "ref-fake-0042",
    "caller": "966500000001",
    "callee": "966500000000",
    "callerNumber": "966500000001",
    "calleeNumber": "966500000000",
    "state": "serviced",
    "flags": [],
    "type": "inbound",
    "timestamp": 1791360000,
    "duration": 34,
    "agents": [{ "identifier": "agent-fake-1", "email": "agent@example.test", "name": "Test Agent" }],
    "ringingTime": 4,
    "holdTime": 0,
    "waitingTime": 0,
    "handlingTime": 30,
    "tags": [],
    "autoTags": [],
    "sentiment": "neutral",
    "summary": { "ar": "ملخص تجريبي", "en": "Synthetic summary" },
    "transcription": "agent: Hello. customer: Synthetic words.",
    "segments": [
      { "speaker": "agent", "start_time": 0, "end_time": 1, "content": "Hello" },
      { "speaker": "customer", "start_time": 1.2, "end_time": 2.4, "content": "Synthetic words" }
    ]
  }
}
```

## 5. The webhook payload (Notify)

There is **no signed JSON call webhook**. The closest thing is the IVR **Notify** API. PUBLISHED <https://portal.maqsam.com/docs/v1/ivr>:

- Configuration: `URL` and `Method` (`POST` or `GET`).
- `GET` puts the fields in the query string. **`POST` sends them `application/x-www-form-urlencoded`, not JSON.**
- When it fires: "full details on the call", at the IVR point where the step sits. Call start or end is not specified.
- No response format, timeout, retries or signature are documented.

| Field | Type (inferred) | Meaning |
|---|---|---|
| `id` | integer | The call id, as in the portal's call log. Re-read the call with `GET /v3/calls/id/{id}`. |
| `caller` | string | The number that called into Maqsam. |
| `callee` | string | The customer number that was called. |
| `callerNumber` | string | The caller's phone number. |
| `calleeNumber` | string | The callee's phone number. |
| `inputs` | array | The caller's IVR inputs. Encoding in a form is NOT VERIFIED. |
| `state` | string | The call state **when the notification was sent** (not necessarily final). |
| `flags` | unspecified | Flags set during the IVR, for example serviced, abandoned, out_of_hours. |
| `direction` | string | `inbound` or `outbound`. Note it is `direction`, not `type` as in the Calls API. |
| `timestamp` | integer | When the call was created, in epoch seconds. |
| `duration` | number | Seconds (Notify only). |
| `handlingTime` | number | Customer–agent time; "will have value only in inbound" (Notify only). |
| `agents` | array | `[{ identifier, email, name }]`. Encoding in a form is NOT VERIFIED. |

Example Notify body. The field names are published; **the encoding of `agents` and `inputs` is a guess** and must be replaced by a captured delivery. All values are fake.

```
POST /<developers endpoint> HTTP/1.1
Content-Type: application/x-www-form-urlencoded

id=42&caller=966500000001&callee=966500000000&callerNumber=966500000001&calleeNumber=966500000000&inputs=%5B%221%22%5D&state=serviced&flags=serviced&direction=inbound&timestamp=1791360000&duration=34&handlingTime=30&agents=%5B%7B%22identifier%22%3A%22agent-fake-1%22%2C%22email%22%3A%22agent%40example.test%22%2C%22name%22%3A%22Test+Agent%22%7D%5D
```

What each repo does with a delivery:

- **Marketers' shelved handler** parses only JSON (`M:api/webhook/maqsam-call.ts:52-58`), so it would answer `400` to the published form encoding. Do not copy it.
- **Developers' incoming-alert handler** also parses JSON only (`D:supabase/functions/maqsam-incoming-alerts/handler.ts:42`). It accepts either its own contract, `{"action":"incoming","call_id":"<id>"}`, or a native body when a server-set path to the id is configured (`MAQSAM_INCOMING_CALL_ID_PATH`, `:22-29,63-66`). NOT VERIFIED (code, off).

**Build the endpoint to accept both form-urlencoded and JSON**, take only `id` from it, and re-read the call from the API.

## 6. Signature header and algorithm

| Fact | Label |
|---|---|
| **None published.** Notify and the Webhook Step have no signing header and no algorithm. | PUBLISHED (absent) <https://portal.maqsam.com/docs/v1/ivr> |
| The support article says the Webhook Step takes "headers". Developers' design puts a random secret of at least 32 characters in `Authorization: Bearer …` and checks it exactly. | NOT VERIFIED; code, off: `D:supabase/functions/maqsam-incoming-alerts/handler.ts:43-44,63-64`, `D:docs/maqsam-incoming-alerts.md:33-36` |
| Never use the Maqsam API key as webhook authentication. | Code, off: `D:supabase/functions/maqsam-incoming-alerts/index.ts:18` |
| Marketers' fallback was `?secret=` in the URL. A secret in the URL ends up in logs; Developers says not to put secrets in query strings. | `M:api/webhook/maqsam-call.ts:43-50`; `D:docs/maqsam-integration.md:46` |
| With no signature, treat the webhook as a **hint only** and re-read the call through the authenticated API. | Design rule from the above |

## 7. Status (state) mapping, and "code 9"

Maqsam has **no numeric status codes, so there is no code 9**. Hatif's undocumented code 9 (an inbound call that hangs up in the greeting) is closest to Maqsam's `abandoned` (inbound, hung up before an answer): see `M:api/_lib/hatif.ts:361-368`, which refers to Maqsam's `abandoned`. Both must reach the missed-call path.

Published states (<https://portal.maqsam.com/docs/v3/calls>): `serviced`, `out_of_hours`, `dropped`, `abandoned`, `blocked`, `no_answer`, `failed`, `busy`, `timedout`, `completed`, `in_progress`, `rejected`, `canceled`. The reference does not define what each one means.

The three existing implementations **disagree**:

| State | `D:api/_lib/maqsam.ts:112-123` | `D:supabase/functions/maqsam-auto-import/provider.ts:22` | `M:api/_lib/maqsam.ts:182-196` | Recommended |
|---|---|---|---|---|
| `serviced`, `completed` | completed | completed | completed | completed |
| `in_progress` | active | active | active | active |
| `initiated` (unpublished) | ringing | — | unknown | ringing (NOT VERIFIED) |
| `ringing` (unpublished) | failed (default) | ringing | unknown | ringing (NOT VERIFIED) |
| `abandoned` | missed | **no_answer** | missed | **missed** |
| `out_of_hours` | missed | **no_answer** | unknown | **missed** |
| `dropped` | no_answer | no_answer | no_answer | no_answer |
| `no_answer`, `timedout`, `busy` | no_answer | no_answer | unknown | no_answer |
| `canceled` | cancelled | no_answer | unknown | cancelled |
| `rejected` | rejected_by_callee | no_answer | unknown | rejected_by_callee |
| `failed` | failed (default) | no_answer | failed | failed |
| `blocked` | **failed (default)** | no_answer | unknown | unknown, logged (meaning NOT VERIFIED) |
| anything else | **failed** | **no_answer** | unknown, logged | **unknown, logged; never guess** |

Use one mapping in one place. The auto-import mapping turns `abandoned` and `out_of_hours` into `no_answer`, which would hide missed inbound calls. The default in `D:api/_lib/maqsam.ts` stores unknown states as `failed`, the same mistake Marketers fixed for Hatif code 9. All of these are code that is switched off: NOT VERIFIED.

Direction: `inbound` → inbound; `outbound` and `campaign` → outbound (keep the raw type); skip `internal`. NOT VERIFIED (code, off) `D:api/_lib/maqsam.ts:124-126`, `D:docs/maqsam-auto-sync.md:11-14`.

## 8. Rate limits

| Fact | Label |
|---|---|
| **No rate limit is published** on any page (calls, recordings, agents, contacts, autologin, the APIs index). The contacts page says to ask support@maqsam.com. | PUBLISHED (absent) |
| The only published throttle: Create Call per destination ("You need to wait X before you can call this number again"), answered with `400`. | PUBLISHED <https://portal.maqsam.com/docs/v3/calls> |
| Developers' own limits: 12–15 s per request, a 45 s budget per sync run, at most 10 pages per run (3 for a phone-scoped sync), a 20 s agent-lookup budget, and one login token per user per 20 s. | NOT VERIFIED (code, off) `D:supabase/functions/maqsam-auto-import/provider.ts:40`, `D:supabase/functions/maqsam-auto-import/handler.ts:22,27`, `D:api/_lib/maqsamSync.ts:7,43`, `D:supabase/functions/maqsam-incoming-alerts/voice.ts:15` |

## 9. Known quirks

1. **Duplicate deliveries and re-reads.** The same call is seen by the minute poll (with its one-hour overlap), by retry passes and by any Notify step; Notify can sit at several IVR points and reports the state *at that point*. Key every write on the Maqsam `id`. Both repos derive a deterministic UUID v5 from `maqsam-call:<id>` (`D:api/_lib/maqsam.ts:131-143`; `M:api/_lib/maqsam.ts:212-248`). The two namespaces differ, which is fine because the apps are separate, but **never change the Developers namespace**, or every call imports again. Do not let a final state go back to `active`/`ringing` (`D:docs/maqsam-integration.md:24`). NOT VERIFIED (code, off).
2. **Agent email.** Unlike Hatif, agents carry `email` in calls, in the agents list and in Notify. The agents list also includes inactive agents. A call with no agent (abandoned, out of hours) has an empty `agents` list. Never guess an agent from a name. PUBLISHED; NOT VERIFIED (code, off) `D:api/_lib/maqsamIngest.ts:35-41`, `D:docs/maqsam-auto-sync.md:18-20`.
3. **Role labels in transcripts.** `segments[].speaker` is published as `agent`, `bot`, `customer` or `external`. Developers flattens segments to `speaker: content` lines when `transcription` is empty (`D:api/_lib/maqsamIngest.ts:13-17`). Keep `bot` and `external` apart from `agent`.
4. **Recording link lifetime** is not published (§3.4). Recordings are ready a few seconds after hang-up, and a `404` before that is normal.
5. **`caller`/`callee` may hold a contact name.** Read `callerNumber`/`calleeNumber`, and reject anything that is not digits (`D:api/_lib/maqsamIngest.ts:18-24`).
6. **Numbers come without `+`** (`966…`, `962…`). Do not assume Saudi numbers: `962…` is Jordan. Developers turns them into `+<digits>` and adds `+966` only to a local `05…` number (`D:api/_lib/maqsam.test.ts:10-15`).
7. **`summary` is a language map**, not a string. Developers prefers `ar`, then `en` (`D:api/_lib/maqsamIngest.ts:7-12`). Marketers typed it as a string (`M:api/_lib/maqsam.ts:88`), which is wrong.
8. **The Create Call envelope is the other way round** from List/Show (§3).
9. **Timestamps are epoch seconds** (`timestamp`, `start_time`, `end_time`). Marketers' shelved code wrongly treated the format as unknown and accepted strings (`M:api/_lib/maqsam.ts:90-96`).
10. **Webhook encoding** is form-urlencoded, not JSON (§5). Webhook field `direction` stands for API field `type`.
11. **Autologin tokens last 60 s.** Embedding the dialer on an iPhone home-screen app fails because of cookie blocking; open a separate browser window instead (`D:docs/maqsam-voice.md:40-57`).
12. **Create Call needs an agent signed in with the dialer open**; otherwise you get `400` "Agent is not online".

## 10. Rules the adapter must follow

- **Origin:** `https://api.{base_url}` for each company, from settings. Refuse redirects.
- **Auth:** HTTP Basic with `access_key_id:access_secret`, server-side only. The only token is `POST /v2/token` with `UserEmail`, valid for 60 s, for autologin.
- **Polling is the source of truth:** `GET /v3/calls?start_time&end_time&page` (100 a page, epoch seconds, overlapping windows), then `GET /v3/calls/id/{id}` to refresh.
- **Recordings:** `GET /v3/recording/id/{id}` returns MP3 bytes; retry on `404`; archive privately.
- **Webhook:** a hint only. Accept form-urlencoded and JSON, take `id`, re-read the call from the API, and authenticate with a header secret if the Webhook Step allows one. Nothing is signed.
- **Idempotency key:** the Maqsam `id` (as a deterministic UUID).
- **Status mapping:** as recommended in §7, with `abandoned`/`out_of_hours` → missed and unknown → `unknown`, logged.
- **Rate limit:** none published; keep a per-run budget and ask Maqsam support.
