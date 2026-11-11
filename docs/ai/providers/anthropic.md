# Provider reference: Anthropic (Claude API)

- Provider: Anthropic, Claude API, base URL `https://api.anthropic.com`
- API version header: `anthropic-version: 2026-10-21` (current; prior `2023-06-01`)
- Beta headers used here: `server-side-fallback-2026-07-01`
- Date read: 2026-11-11
- Rule: JSON blocks marked **[verbatim]** are copied from the docs and may be used as
  contract-test fixtures. Anything absent from the docs is marked **NOT FOUND IN DOCS**.

## 1. Errors
Source: https://platform.claude.com/docs/en/api/errors (fetched as `.md`)

| Status | `error.type` | Notes from docs |
|---|---|---|
| 400 | `invalid_request_error` | Also used for other unlisted 4XX. Also returned when an org/workspace **spend limit you set** is reached (see 2.3). |
| 401 | `authentication_error` | Bad/revoked/expired key. A message starting `CORS requests are not allowed for this Organization` means a browser `Origin` header was sent. |
| 402 | `billing_error` | Billing/payment problem. |
| 403 | `permission_error` | Key lacks permission for the resource. |
| 404 | `not_found_error` | Resource not found. |
| 409 | `conflict_error` | Conflicts with current resource state. |
| 413 | `request_too_large` | Messages API max 128 MB; Batch 256 MB; Files 500 MB. Returned by Cloudflare before the API. |
| 429 | `rate_limit_error` | Rate limit, OR the usage tier's monthly spend cap (see 2.2), OR Claude Code workspace spend limit. |
| 500 | `api_error` | Internal error; retry with backoff. |
| 504 | `timeout_error` | Also returned with other statuses (e.g. 500). |
| 529 | `overloaded_error` | API temporarily overloaded. |

Error body **[verbatim]**:
```json
{
  "type": "error",
  "error": {
    "type": "not_found_error",
    "message": "The requested resource could not be found."
  },
  "request_id": "req_011CSHoEeqs5C35K2UUqR7Fy"
}
```
- "values within these objects may expand, and it is possible that the `type` values will grow over time."
- Request ID: every response has a `request-id` header (e.g. `req_018EeWyXxfu5pfWkrYcMdjWG`); the
  same value appears as `request_id` in error bodies. Other response headers named: `anthropic-organization-id`,
  `anthropic-workspace-id` (ID of the workspace the key resolved to, incl. Default Workspace).
- SDK retries transient failures twice by default, honoring `retry-after` when present.

## 2. Rate limits and spend limits
Source: https://platform.claude.com/docs/en/api/rate-limits (fetched as `.md`)

### 2.1 Tiers and monthly spend caps
| Usage tier | Monthly spend cap |
|---|---|
| Start | $500 USD |
| Build | $1,000 USD |
| Scale | $200,000 USD |
Custom tier: no monthly spend cap. New orgs may start in an **Evaluation** tier with lower limits.

### 2.2 Reaching the tier spend cap (org-level) — FOUND
"Once you reach your tier's spend cap, API usage pauses until 00:00 UTC on the first day of the next
month, unless you request a higher limit sooner." Requests return **HTTP 429** **[verbatim]**:
```json
{
  "type": "error",
  "error": {
    "type": "rate_limit_error",
    "message": "You have reached your API usage limits: your organization has crossed its monthly API usage threshold, set based on your organization's API tier. You will regain access on 2026-09-01 at 00:00 UTC.",
    "details": { "error_code": "enforced_spend_limit_reached" }
  },
  "request_id": "req_018EeWyXxfu5pfWkrYcMdjWG"
}
```
- "the response has no `retry-after` header. Retrying, including the SDK's automatic retries, fails until access resumes."
- "On the Messages API, `error.details.error_code` is `enforced_spend_limit_reached`. Use it to tell this response apart from a rate limit."
- Moving to a higher tier restores access.

### 2.3 Spend limit you set (org or workspace) — "API usage limits"
- Status **400**, type `invalid_request_error`. Message starts with
  `You have reached your specified API usage limits`, or for a workspace limit
  `You have reached your specified workspace API usage limits`, "and states when access resumes".
- Full verbatim body for this case: **NOT FOUND IN DOCS** (only the message prefixes above).
- Whether `error.details.error_code` is present on this 400: **NOT FOUND IN DOCS**.
- Claude Code workspace limits are checked separately and "can instead receive a 429 that carries a `retry-after` header".
- Spend limits cannot be set on the Default Workspace. Workspace limits are set per limiter type; org limits always apply.

### 2.4 Rate-limit 429s
Exceeding RPM/ITPM/OTPM returns 429 "describing which rate limit was exceeded"; "When the response has a
`retry-after` header, wait that many seconds". Exact body for a rate-limit 429: **NOT FOUND IN DOCS**.
ITPM counts `input_tokens` + `cache_creation_input_tokens`; `cache_read_input_tokens` do NOT count.
`total_input_tokens = cache_read_input_tokens + cache_creation_input_tokens + input_tokens`.
Start-tier limits for the 5.5 models (Opus/Sonnet/Haiku 5.5): 4,000 RPM, 2,000,000 ITPM, 400,000 OTPM each.

### 2.5 Response headers
| Header | Meaning |
|---|---|
| `retry-after` | Seconds to wait. "the spend-cap 429 never does" carry it. |
| `anthropic-ratelimit-requests-limit` / `-remaining` / `-reset` | Requests; reset in RFC 3339 |
| `anthropic-ratelimit-tokens-limit` / `-remaining` / `-reset` | Most restrictive token limit in effect (remaining rounded to nearest thousand) |
| `anthropic-ratelimit-input-tokens-limit` / `-remaining` / `-reset` | Input tokens |
| `anthropic-ratelimit-output-tokens-limit` / `-remaining` / `-reset` | Output tokens |
| `anthropic-priority-input-tokens-*`, `anthropic-priority-output-tokens-*` | Priority Tier only |

## 3. Messages API streaming (SSE)
Source: https://platform.claude.com/docs/en/build-with-claude/streaming (fetched as `.md`)

Set `"stream": true`. Flow: `message_start` (Message with empty `content`) → per block
`content_block_start`, `content_block_delta`*, `content_block_stop` → one or more `message_delta`
→ `message_stop`. Any number of `ping` events may appear. New event types may be added; handle unknown
types gracefully. "The token counts shown in the `usage` field of the `message_delta` event are *cumulative*."

Delta types: `text_delta` (`text`), `input_json_delta` (`partial_json`), `thinking_delta` (`thinking`),
`signature_delta` (`signature`).

Mid-stream error (arrives after HTTP 200) **[verbatim]**:
```sse
event: error
data: {"type": "error", "error": {"type": "overloaded_error", "message": "Overloaded"}}
```

Basic stream **[verbatim]**:
```sse
event: message_start
data: {"type": "message_start", "message": {"id": "msg_1nZdL29xx5MUA1yADyHTEsnR8uuvGzszyY", "type": "message", "role": "assistant", "content": [], "model": "claude-opus-5-5", "stop_reason": null, "stop_sequence": null, "usage": {"input_tokens": 25, "output_tokens": 1}}}

event: content_block_start
data: {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}

event: ping
data: {"type": "ping"}

event: content_block_delta
data: {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Hello"}}

event: content_block_delta
data: {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "!"}}

event: content_block_stop
data: {"type": "content_block_stop", "index": 0}

event: message_delta
data: {"type": "message_delta", "delta": {"stop_reason": "end_turn", "stop_sequence":null}, "usage": {"output_tokens": 15}}

event: message_stop
data: {"type": "message_stop"}
```
Cache usage fields in a stream (web-search example) **[verbatim lines]**:
```sse
event: message_start
data: {"type":"message_start","message":{"id":"msg_01G...","type":"message","role":"assistant","model":"claude-opus-5-5","content":[],"stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":2679,"cache_creation_input_tokens":0,"cache_read_input_tokens":0,"output_tokens":3}}}

event: message_delta
data: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"input_tokens":10682,"cache_creation_input_tokens":0,"cache_read_input_tokens":0,"output_tokens":510,"server_tool_use":{"web_search_requests":1}}}
```
Interrupted-stream recovery (Claude 4.6+): resend with a **user** message containing the partial response
and an instruction to continue (assistant prefill is rejected with 400 on 4.6+). Tool-use and thinking
blocks cannot be partially recovered.

## 4. Refusals and server-side fallback (beta)
Source: https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback (fetched as `.md`)

- Refusal = HTTP **200**, `stop_reason: "refusal"`, not an error. Applies to Fable 5.x, Opus 5.5, Opus 5,
  Sonnet 5.5, Haiku 5.5. `stop_details` is `null` for every other stop reason.
- Refusal **[verbatim]**:
```json
{
  "id": "msg_01XFUDYJgAACzvnptvVoYEL",
  "type": "message",
  "role": "assistant",
  "model": "claude-fable-5",
  "content": [],
  "stop_reason": "refusal",
  "stop_details": {
    "type": "refusal",
    "category": "cyber",
    "explanation": "This request was declined because it could enable cyber harm."
  },
  "usage": {
    "input_tokens": 412,
    "output_tokens": 0
  }
}
```
- `stop_details.category`: `"cyber"`, `"bio"`, `"frontier_llm"`, `"reasoning_extraction"`, `"general_harms"`,
  or `null` (with `explanation` also `null`). `explanation` text is not stable: display, do not parse.
  `recommended_model`: present only when the request set `fallbacks`; `null` unless the fallback attempt was skipped.
- Billing: pre-output refusals are billed only for `bio`, `frontier_llm`, `reasoning_extraction`; mid-stream
  refusals bill input + streamed output. All refusals count against rate limits.
- Request: header `anthropic-beta: server-side-fallback-2026-07-01` and either
  `"fallbacks": "default"` (server-chosen model per category) or
  `"fallbacks": [{"model": "claude-opus-4-8"}]` (up to 3 entries, tried in order, distinct, each must be in the
  model's `allowed_fallback_models`; each entry may override `max_tokens`, `thinking`, `output_config`, `speed`).
  Header must be exactly `2026-07-01` (both forms) or `2026-06-01` (list form only); any other value → 400.
- **Claude Haiku 5.5 has no server-side fallback**: with `"default"` the refusal stands; a list returns **400**.
- Not supported on Message Batches (item comes back errored). Only a classifier decline triggers fallback;
  rate limit/overload/server errors are returned as-is. If the fallback model is rate limited/overloaded, the
  original refusal is returned with `stop_details.recommended_model` set.
- `fallback` content block: `{"type": "fallback", "from": {"model": ...}, "to": {"model": ...}, "trigger": {"type": "refusal", "category": ...}}`.
- Fallback response **[verbatim]**:
```json
{
  "id": "msg_01XFUDYJgAACzvnptvVoYEL",
  "type": "message",
  "role": "assistant",
  "model": "claude-opus-4-8",
  "content": [
    {
      "type": "fallback",
      "from": { "model": "claude-fable-5" },
      "to": { "model": "claude-opus-4-8" },
      "trigger": { "type": "refusal", "category": "cyber" }
    },
    { "type": "text", "text": "Hi! How can I help you today?" }
  ],
  "stop_reason": "end_turn",
  "stop_details": null,
  "usage": {
    "input_tokens": 412,
    "output_tokens": 264,
    "cache_read_input_tokens": 0,
    "cache_creation_input_tokens": 0,
    "iterations": [
      {
        "type": "message",
        "model": "claude-fable-5",
        "input_tokens": 535,
        "output_tokens": 0,
        "cache_read_input_tokens": 0,
        "cache_creation_input_tokens": 0
      },
      {
        "type": "fallback_message",
        "model": "claude-opus-4-8",
        "input_tokens": 412,
        "output_tokens": 264,
        "cache_read_input_tokens": 0,
        "cache_creation_input_tokens": 0
      }
    ]
  }
}
```
- `usage.iterations` is the per-attempt billing record; top-level `usage` covers only the attempt that produced
  the returned message ("Tokens from different models are never summed into one field").
- Streaming: decline before output → `message_start` names the fallback model and `fallback` is block 0.
  Decline mid-output → open block closes, `fallback` block arrives as `content_block_start`/`content_block_stop`
  with no deltas; serving model is in `to.model` and the final `message_delta`'s `usage.iterations`.
- Sticky routing (~1 hour, org-scoped, best-effort): later turns may go straight to the fallback model with no
  `fallback` block; detect via `fallback_message` entry and top-level `model`.
- Next turn: keep the `fallback` block in place; drop `thinking`/`redacted_thinking`/client `tool_use` before the final `fallback` block.

## 5. Admin API
Sources: https://platform.claude.com/docs/en/manage-claude/admin-api ,
https://platform.claude.com/docs/en/api/organization/workspaces/{list,create,update} ,
https://platform.claude.com/docs/en/api/organization/api_keys/{list,retrieve,update} ,
https://platform.claude.com/docs/en/manage-claude/workspaces , https://platform.claude.com/docs/en/api/versioning

Auth: Admin API key (`sk-ant-admin...`) in `x-api-key`, or `org:admin` OAuth bearer, or an un-scoped personal/
service-account key. Workspace API keys do not work for Admin/usage/cost endpoints.

**Keys cannot be created by API** — FAQ "Can the Admin API create API keys?" **[verbatim]**:
"No. You create API keys in the Claude Console. The Admin API can only read, rename, and change the status of existing keys."

### Workspaces
| Op | Method + path |
|---|---|
| List | `GET /v1/organizations/workspaces` — query `after_id`, `before_id`, `ids[]` (≤100), `include_archived` (default false), `include_default` (default false), `limit` (default 20, 1–1000) |
| Create | `POST /v1/organizations/workspaces` — body `name` (1–255, required), `data_residency`, `display_color` (`^#[0-9A-Fa-f]{6}$`), `external_key_id`, `tags`, `user_profile_id` |
| Retrieve | `GET /v1/organizations/workspaces/{workspace_id}` |
| Update | `POST /v1/organizations/workspaces/{workspace_id}` — `name`, `display_color`, `data_residency`, `tags`, `external_key_id`, `user_profile_id` |
| Archive | `POST /v1/organizations/workspaces/{workspace_id}/archive` |
List envelope: `data[]`, `first_id`, `has_more`, `last_id`. Workspace object **[verbatim]**:
```json
{
  "id": "wrkspc_01JwQvzr7rXLA5AGx3HKfFUJ",
  "archived_at": "2024-11-01T23:59:27.427722Z",
  "compartment_id": "f8a7b6c5-4d3e-4f1a-8b9c-0d1e2f3a4b5c",
  "created_at": "2024-10-30T23:58:27.427722Z",
  "data_residency": {
    "allowed_inference_geos": "unrestricted",
    "default_inference_geo": "global",
    "workspace_geo": "us"
  },
  "display_color": "#6C5BB9",
  "external_key_id": "ekey_01SDCCSbTxrXDpWc1phhtcfK",
  "name": "Workspace Name",
  "tags": {
    "env": "prod",
    "team": "platform"
  },
  "type": "workspace",
  "user_profile_id": "uprof_01SDCCSbTxrXDpWc1phhtcfK"
}
```
Archiving "archives every API key created for that workspace within seconds" and "cannot be undone". Default
Workspace cannot be renamed/archived/deleted; max 100 workspaces per org by default (archived excluded).
Archive endpoint's exact response body: returns the Workspace (SDK reads `archived_at`); separate reference page not read.

### API keys
| Op | Method + path |
|---|---|
| List | `GET /v1/organizations/api_keys` — query `after_id`, `before_id`, `created_by_user_id`, `limit` (default 20, 1–1000), `status`, `workspace_id` |
| Retrieve | `GET /v1/organizations/api_keys/{api_key_id}` (never returns the secret) |
| Update | `POST /v1/organizations/api_keys/{api_key_id}` — body `name` (1–500), `status` ∈ `active`/`archived`/`inactive` |
Object `status` values: `active`, `archived`, `expired`, `inactive`. `partial_key_hint`: string or null,
"Partially redacted hint". `scope`: `{"type":"workspace","workspace_id":"wrkspc_..."}` (real ID even for Default
Workspace) or `{"type":"organization"}`. **api-version 2026-10-21**: "API keys no longer return `workspace_id`. Use
`scope.workspace_id` instead". Filtering by `workspace_id` never returns organization-scoped keys.
Key object **[verbatim]**:
```json
{
  "id": "apikey_01Rj2N8SVvo6BePZj99NhmiT",
  "created_at": "2024-10-30T23:58:27.427722Z",
  "created_by": {
    "id": "user_01WxYzAbCdEfGhJkMnPqRsTu",
    "type": "user"
  },
  "expires_at": "2024-10-30T23:58:27.427722Z",
  "name": "Developer Key",
  "partial_key_hint": "sk-ant-api03-R2D...igAA",
  "principal": {
    "type": "user_actor",
    "user_id": "user_01WxYzAbCdEfGhJkMnPqRsTu"
  },
  "scope": {
    "type": "workspace",
    "workspace_id": "wrkspc_01JwQvzr7rXLA5AGx3HKfFUJ"
  },
  "status": "active",
  "type": "api_key"
}
```

### Cost report and usage report (legacy, still supported)
Sources: https://platform.claude.com/docs/en/manage-claude/usage-cost-api ,
https://platform.claude.com/docs/en/api/beta/organization/cost_report/retrieve ,
https://platform.claude.com/docs/en/api/beta/organization/usage_report/retrieve_messages
(Docs recommend `GET /v1/organizations/analytics/cost` / `/analytics/usage` for new integrations; not covered here.)

`GET /v1/organizations/cost_report` — query `starting_at` (RFC 3339, required), `ending_at`, `bucket_width`
(`1d` only), `group_by[]` ∈ `workspace_id`, `description`, `limit` (default 7, max 31), `page`.
`amount` is a decimal string in **cents** ("`"123.45"` in `"USD"` represents `$1.23`"). Default workspace →
`workspace_id: null`. Priority Tier costs excluded. Data appears within ~5 minutes; poll ≤ 1/min sustained.
Response **[verbatim]**:
```json
{
  "data": [
    {
      "ending_at": "2025-08-02T00:00:00Z",
      "results": [
        {
          "amount": "123.78912",
          "context_window": "0-200k",
          "cost_type": "tokens",
          "currency": "USD",
          "description": "Claude Opus 5.5 Usage - Input Tokens",
          "inference_geo": "global",
          "model": "claude-opus-5-5",
          "service_tier": "standard",
          "speed": "standard",
          "token_type": "cache_creation.ephemeral_1h_input_tokens",
          "workspace_id": "wrkspc_01JwQvzr7rXLA5AGx3HKfFUJ"
        }
      ],
      "starting_at": "2025-08-01T00:00:00Z"
    }
  ],
  "has_more": true,
  "next_page": "page_MjAyNS0wNS0xNFQwMDowMDowMFo="
}
```
`GET /v1/organizations/usage_report/messages` — `bucket_width` `1m|1h|1d`; `group_by[]` ∈ `account_id`, `api_key_id`,
`context_window`, `inference_geo`, `model`, `service_account_id`, `service_tier`, `speed`, `workspace_id`; filters
`api_key_ids[]`, `workspace_ids[]`, `models[]`, `service_tiers[]`, etc. Result fields: `uncached_input_tokens`,
`cache_creation.ephemeral_1h_input_tokens`, `cache_creation.ephemeral_5m_input_tokens`, `cache_read_input_tokens`,
`output_tokens`, `server_tool_use.web_search_requests`, plus the group-by fields (null when not grouped). Same
`data`/`has_more`/`next_page` envelope.

## 6. Pricing (USD per million tokens)
Source: https://platform.claude.com/docs/en/about-claude/pricing (fetched as `.md`)

| Model | Base input | 5m cache write | 1h cache write | Cache hit/refresh | Output |
|---|---|---|---|---|---|
| Claude Opus 5.5 | $4 | $5 | $8 | $0.20 | $20 |
| Claude Sonnet 5.5 | $2 | $2.50 | $4 | **$0.10** (confirmed) | $10 |
| Claude Haiku 5.5 (prompts ≤ 100,000 tokens) | $0.10 | $0.125 | $0.20 | $0.01 | $0.50 |
| Claude Haiku 5.5 (prompts > 100,000 tokens) | $0.50 | $0.625 | $1 | $0.05 | $2.50 |
- Opus 5.5 / Sonnet 5.5 cache hits are 0.05x base input. Haiku 5.5 band: "A request's prompt length counts all of its
  input tokens, including cache reads and cache writes"; each request priced on its own. Other 4.6+ models: 1M
  context at standard pricing. Batch: 50% (Opus 5.5 $2/$10, Sonnet 5.5 $1/$5, Haiku 5.5 $0.05/$0.25 and $0.25/$1.25).
  `inference_geo: "us"` → 1.1x on all categories.
