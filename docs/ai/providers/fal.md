# Provider reference: fal.ai (queue API, Wizper, Bria Expand)

- Provider: fal.ai, queue base URL `https://queue.fal.run`
- API version(s): no version header or versioned path documented — **NOT FOUND IN DOCS**
- Date read: 2026-11-11
- Rule: JSON blocks marked **[verbatim]** are copied from the docs and may be used as contract-test
  fixtures. Anything absent from the docs is marked **NOT FOUND IN DOCS**. Several fal pages were only
  available to the reader in condensed form; those sections give field lists, not fixtures.

## 1. Queue API
Source: https://fal.ai/docs/model-apis/model-endpoints/queue (and `.md` variant; `https://docs.fal.ai/model-apis/model-endpoints/queue` 308-redirects here)
Also: https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=fal-ai/wizper (official per-endpoint OpenAPI)

### Auth
Header **[verbatim]**: `-H "Authorization: Key $FAL_KEY"`. Keep the key server-side only (model pages say
not to expose it in client code).

### Endpoints
| Op | Method + URL |
|---|---|
| Submit | `POST https://queue.fal.run/{model_id}` (JSON body = model input) |
| Status | `GET https://queue.fal.run/{owner}/{app}/requests/{request_id}/status` (optional `logs` query param; OpenAPI types it as number, e.g. `logs=1`) |
| Result | `GET https://queue.fal.run/{owner}/{app}/requests/{request_id}` (after `COMPLETED`) |
| Cancel | `PUT https://queue.fal.run/{owner}/{app}/requests/{request_id}/cancel` |

**Subpath rule:** status/result/cancel URLs use only owner + app, not the full model id. For
`fal-ai/bria/expand` use `fal-ai/bria/requests/...`. Using the full path returns **405**. Prefer the
`status_url` / `response_url` / `cancel_url` returned by submit. (Wizper has no subpath: `fal-ai/wizper/requests/...`.)

Submit example **[verbatim]**:
```bash
curl -X POST https://queue.fal.run/fal-ai/flux/schnell \
  -H "Authorization: Key $FAL_KEY" \
  -H "Content-Type: application/json" \
  -d '{"prompt": "a sunset over mountains"}'
```
Submit response **[verbatim]**:
```json
{
  "request_id": "764cabcf-b745-4b3e-ae38-1200304cf45b",
  "response_url": "https://queue.fal.run/fal-ai/flux/requests/764cabcf...",
  "status_url": "https://queue.fal.run/fal-ai/flux/requests/764cabcf.../status",
  "cancel_url": "https://queue.fal.run/fal-ai/flux/requests/764cabcf.../cancel",
  "queue_position": 0
}
```

### Status values and bodies
`status` ∈ `IN_QUEUE` (has `queue_position`), `IN_PROGRESS`, `COMPLETED` (has `metrics.inference_time`).
Failed requests are reported as `COMPLETED` that "also include `error` and `error_type`" — example body with
those fields: **NOT FOUND IN DOCS**. Logs are returned only to the app owner; others get empty arrays.
**[verbatim]**:
```json
{
  "status": "IN_QUEUE",
  "request_id": "764cabcf-...",
  "queue_position": 2,
  "response_url": "https://queue.fal.run/fal-ai/flux/requests/764cabcf-..."
}
```
```json
{
  "status": "IN_PROGRESS",
  "request_id": "764cabcf-...",
  "response_url": "https://queue.fal.run/fal-ai/flux/requests/764cabcf-...",
  "logs": []
}
```
```json
{
  "status": "COMPLETED",
  "request_id": "764cabcf-...",
  "response_url": "https://queue.fal.run/fal-ai/flux/requests/764cabcf-...",
  "logs": [],
  "metrics": {"inference_time": 3.42}
}
```
OpenAPI `QueueStatus`: required `status`, `request_id`; optional `response_url`, `status_url`, `cancel_url`,
`logs` (object), `metrics` (object), `queue_position` (integer).

### Cancel responses
- `200` with `{"status": "OK"}` — removed before it ran.
- `202` `CANCELLATION_REQUESTED` — already running; may still finish.
- `400` `ALREADY_COMPLETED`.
- `404` `NOT_FOUND` — unknown request or another account's.
Exact bodies for 202/400/404: **NOT FOUND IN DOCS** (only the codes/labels). The OpenAPI cancel schema
returns a `success` boolean — this differs from the guide's `{"status": "OK"}`; treat both as possible.

### Webhooks
Pass `fal_webhook=<url>` as a query parameter on submit. fal POSTs on completion; may retry, so dedupe on
`request_id`. Payload **[verbatim]**:
```json
{
  "request_id": "abc123",
  "gateway_request_id": "abc123",
  "status": "OK",
  "payload": {
    "images": [
      {"url": "https://fal.media/files/...", "width": 1024, "height": 1024}
    ]
  }
}
```
`status` is `OK` or `ERROR`. ERROR payload shape and webhook signature verification: **NOT FOUND IN DOCS**
(not on the pages read).

### Request headers
- `X-Fal-Request-Start-Timeout` — deadline before processing starts; server returns **504** if exceeded.
- `X-Fal-Runner-Hint` — session affinity.
- `X-Fal-Queue-Priority` — `normal` (default) or `low`.
- `X-Fal-No-Retry` — `1`/`true`/`yes` disables retries.
- `X-Fal-Store-IO`, `X-Fal-Object-Lifecycle-Preference` — payload storage / media expiration.

Retries: on runner 503/504/connection errors fal re-queues and retries up to 10 times. App
`request_timeout` default 3600 s. Request-record retention period: **NOT FOUND IN DOCS**.

## 2. Errors
Source: https://fal.ai/docs/model-apis/errors (and `.md` variant)

Request-level (infrastructure) error **[verbatim]**:
```json
{
  "detail": "Request timed out",
  "error_type": "request_timeout"
}
```
Response header `X-Fal-Error-Type` carries the same value as `error_type`.

Model-level (validation/content) error: `detail` is an array of objects with required `loc`
(e.g. `["body", "field_name"]`), `msg`, `type`, `url`, optional `ctx`, `input`, `categories`
(moderation labels for `content_policy_violation`). Docs note examples show the array at top level while
the text says under `detail` — confirm against real responses. "Client code should not parse and rely on
the msg field." Header `X-Fal-Needs-Retry` informs retry decisions. Verbatim model-level JSON fixture:
**NOT CAPTURED** (page exists, reader received a condensed version — re-read before writing fixtures).

| Status | `error_type` / `type` values |
|---|---|
| 400 | `bad_request` |
| 422 | `missing`, `value_error`, `input_value_error`, `content_policy_violation`, `no_media_generated`, `image_too_large`, `image_too_small`, `image_load_error`, `file_download_error`, `file_too_large`, `audio_duration_too_long`, `audio_duration_too_short`, `unsupported_audio_format`, `unsupported_image_format`, `feature_not_supported`, ... |
| 499 | `client_disconnected`, `client_cancelled` |
| 500 | `internal_server_error`, `downstream_service_error`, `downstream_service_unavailable`, `runner_server_error`, `internal_error` |
| 502 | `runner_incomplete_response` |
| 503 | `runner_scheduling_failure`, `runner_connection_timeout`, `runner_disconnected`, `runner_connection_refused`, `runner_connection_error` |
| 504 | `generation_timeout`, `request_timeout`, `startup_timeout` |
Retry guidance: runner/timeout errors usually transient; client errors and validation/content errors are not
retryable; any unlisted 422 type is non-retryable.
401 (bad key), 403, 404 (on submit), 429 (rate limit) status and body: **NOT FOUND IN DOCS**. Balance
exhausted / payment-required error: **NOT FOUND IN DOCS**.

## 3. Wizper (`fal-ai/wizper`) — speech to text (Whisper v3 large)
Sources: https://fal.ai/models/fal-ai/wizper/api ; https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=fal-ai/wizper ;
pricing: https://fal.ai/models/fal-ai/wizper and https://fal.ai/models/fal-ai/wizper/llms.txt

Input (`WizperInput`, required `audio_url`):
| Field | Type | Default | Notes |
|---|---|---|---|
| `audio_url` | string | — | mp3, mp4, mpeg, mpga, m4a, wav or webm |
| `task` | enum `transcribe` \| `translate` | `transcribe` | translate always outputs English |
| `language` | language-code enum or `null` | `"en"` | `null` = auto-detect (slower). ~100 codes, e.g. `en`, `es`, `zh`; Arabic code presence not individually confirmed by reader |
| `chunk_level` | const `"segment"` | `"segment"` | only one value |
| `max_segment_len` | integer 10–29 | `29` | seconds before split |
| `merge_chunks` | boolean | `true` | merge consecutive chunks within `max_segment_len` |
| `version` | const `"3"` | `"3"` | all Whisper large |

Example input **[verbatim]**:
```json
{
  "audio_url": "https://ihlhivqvotguuqycfcvj.supabase.co/storage/v1/object/public/public-text-to-speech/scratch-testing/earth-history-19mins.mp3",
  "task": "transcribe",
  "language": null,
  "chunk_level": "segment",
  "max_segment_len": 29,
  "merge_chunks": true,
  "version": "3"
}
```
Output (`WizperOutput`, all required): `text` (string), `chunks` (array of `WhisperChunk`),
`languages` (array of language codes; "Defaults to null"). `WhisperChunk`: `text` (string),
`timestamp` (array of exactly 2, each number or null: start, end).
Docs example output **[verbatim]** (placeholder values, not a realistic fixture):
```json
{
  "text": "",
  "chunks": [
    {
      "text": ""
    }
  ]
}
```

**Price:** the page and llms.txt state verbatim "$0 per compute second(s)". A price per **audio minute**:
**NOT FOUND IN DOCS**. fal.ai/pricing does not list Wizper. Do not hard-code a rate; treat cost as
unknown/config-driven until confirmed with fal.

## 4. Bria Expand (`fal-ai/bria/expand`) — image outpainting
Sources: https://fal.ai/models/fal-ai/bria/expand/api ; pricing: https://fal.ai/models/fal-ai/bria/expand/llms.txt

Queue URLs: submit `POST https://queue.fal.run/fal-ai/bria/expand`; status/result/cancel under
`https://queue.fal.run/fal-ai/bria/requests/{request_id}` (subpath rule, section 1).

Input:
| Field | Type | Required | Notes |
|---|---|---|---|
| `image_url` | string | yes | public URL, base64 data URI, or fal storage upload |
| `canvas_size` | list of int `[w, h]` | yes | area must be under 5000x5000 px |
| `aspect_ratio` | enum `1:1, 2:3, 3:2, 3:4, 4:3, 4:5, 5:4, 9:16, 16:9` | no | overrides the two fields below |
| `original_image_size` | list of int | no | ignored if `aspect_ratio` set |
| `original_image_location` | list of int | no | upper-left corner; may be negative (crops) |
| `prompt` | string | no | English only, no special characters; default `""` |
| `seed` | integer | no | |
| `negative_prompt` | string | no | default `""` |
| `sync_mode` | boolean | no | true → data URI output, not saved in request history |

Example input **[verbatim]**:
```json
{
  "image_url": "https://storage.googleapis.com/falserverless/model_tests/orange.png",
  "canvas_size": [1200, 674],
  "original_image_size": [610, 855],
  "original_image_location": [301, -66]
}
```
Output: `image` (required: `url`; optional `content_type`, `file_name`, `file_size`, `width`, `height`),
`seed` (integer, documented as required). Example output **[verbatim]** (note: omits `seed`):
```json
{
  "image": {
    "file_size": 1471342,
    "content_type": "image/png",
    "width": 1200,
    "file_name": "afa402a35ea742cdb5c3e219b2b19bfb.png",
    "url": "https://v3.fal.media/files/koala/8np-spgxxG-I1r3cjthRV_afa402a35ea742cdb5c3e219b2b19bfb.png",
    "height": 674
  }
}
```
Output images are served from `*.fal.media` (e.g. `v3.fal.media`). Media expiry period: **NOT FOUND IN DOCS**.

**Price:** "$0.04 per generation" (model page); llms.txt: "$0.04 per generations".
