# DuoPlus cloud-phone OpenAPI

- Provider: DuoPlus (cloud phones)
- API version: `v1` (in paths `/api/v1/...`); no separate API version number documented
- Read 2026-11-11 (docs only; no account, key or API call used)
- Sources:
  - https://help.duoplus.net/docs/Introduction
  - https://help.duoplus.net/docs/api (sidebar index)
  - https://help.duoplus.net/docs/Buy-Cloud-Phone
  - https://help.duoplus.net/docs/Renew-Cloud-Phone
  - https://help.duoplus.net/docs/Subscription-Startup
  - https://help.duoplus.net/docs/Subscription-Startup-List
  - https://help.duoplus.net/docs/Switch-the-Startup-Mode
  - https://help.duoplus.net/docs/batch-power-on
  - https://help.duoplus.net/docs/batch-power-off
  - https://help.duoplus.net/docs/cloud-phone-status
  - https://help.duoplus.net/docs/cloud-phone-list
  - https://help.duoplus.net/docs/Details
  - https://help.duoplus.net/docs/execute-the-adb-command
  - https://help.duoplus.net/docs/Batch-Install-App
  - https://help.duoplus.net/docs/proxy-init
  - https://help.duoplus.net/docs/Batch-Add-Proxies
  - https://help.duoplus.net/docs/Check-Proxy
  - https://help.duoplus.net/docs/os-region-list
  - https://help.duoplus.net/docs/balance-inquiry
  - https://help.duoplus.net/docs/cost
  - https://help.duoplus.net/docs/what-is-temporary-startup-and-subscription-startup
  - https://www.duoplus.net/pricing/

## Common conventions (Introduction page)

| Item | Documented value |
|---|---|
| Base URL | `https://openapi.duoplus.net` |
| Auth | Header `DuoPlus-API-Key: <key>`; key from console "Automation" -> "API" (my.duoplus.net/api) |
| Method | All endpoints `POST` |
| Content-Type | `application/json` |
| Language | Header `Lang`: `zh`, `zh-TW`, `en`, `ru` |
| Rate limit | "The QPS limit for each interface is set to 1." (1 QPS per endpoint) |
| Pagination | `page` (default 1), `pagesize` (default 10); list endpoints cap at 100 per page |
| Envelope | `{ "code": int, "data": object, "message": string }` |
| Codes | `200` = normal; `401` = must log in again. No other error-code table is documented. |
| List data | `data.list`, `data.page`, `data.pagesize`, `data.total`, `data.total_page` |

Note: endpoint pages give only the path; full URL = base URL + path. Endpoint pages document no per-endpoint error codes, and none restates the rate limit. Batch endpoints report partial failure inside `data` (e.g. `success`/`fail` arrays) while `code` stays 200.

## Endpoints

### Buy cloud phone — `POST https://openapi.duoplus.net/api/v1/cloudPhone/purchase`

| Field | Type | Req | Notes |
|---|---|---|---|
| `quantity` | int | yes | number of phones |
| `duration` | string | no | days: `7`,`30`,`90`,`180`,`360`; default 30 |
| `os` | string | no | `10`, `11`, `12A` (Android 12 Region A), `12B` (Android 12 Region B), `15`, `15pro` |
| `coupon_code` | string | no | |
| `renewal_status` | int | no | auto-renew 0/1; default 1 |

Request example (docs): `{"duration": "90", "quantity": 1, "os": "12A", "coupon_code": "xxxx", "renewal_status": 1}`

Response example (docs):
```json
{ "code": 200, "data": { "order_id": "xxxx", "product_ids": ["Wxx6", "xxxP"] }, "message": "Success" }
```
`order_id` = order number; `product_ids` = cloud phone IDs. Price, currency and how the charge is taken: not documented on this page (see Payment below).

### Renew cloud phone — `POST /api/v1/cloudPhone/renewal`

| Field | Type | Req | Notes |
|---|---|---|---|
| `image_ids` | array | yes | phone IDs from list |
| `duration` | string | yes | `7`,`30`,`90`,`180`,`360`; default 30 |
| `coupon_code` | string | no | |

Response: same shape as purchase (`data.order_id`, `data.product_ids`). Payment/balance behaviour: not documented.

### Enable/disable auto-renewal — `/docs/Enable-Disable-AutoRenewal` (page not read; listed in sidebar).

### Subscription startup purchase — `POST /api/v1/subscriptionStartup/purchase`

| Field | Type | Req | Notes |
|---|---|---|---|
| `duration` | string | yes | `7`,`30`,`90`,`180`,`360`; default 30 |
| `quantity` | int | yes | |
| `coupon_code` | string | no | |
| `renewal_status` | int | no | 0/1; default 1 |

Response: `{"code":200,"data":{"order_id":"xxxx","product_ids":["Wxx6","xxxP"]},"message":"Success"}` (`product_ids` = subscription startup IDs).

### Subscription startup list — `POST /api/v1/subscriptionStartup/list`
Request: `id`, `name`, `remark` (string), `renewal_status` (int 0/1), `free_status` (int 0/1, **required**, "availability"), `sort_by` (`name`|`created_at`|`expired_at`), `order` (`asc`|`desc`), `page`, `pagesize` (max 100).
Item fields: `id`, `name`, `remark`, `cpu`, `ram`, `rom`, `renewal_status`, `free_status`, `expired_at`, `created_at` (numeric strings in example), `need_renewal` (bool, about to expire).

### Switch startup mode — `POST /api/v1/cloudPhone/setStartPhoneMode`
`image_ids` (array, req), `phone_type` (int, req): `1` prioritize subscription startup, `2` subscription startup, `3` temporary startup.
Response: `{"code":200,"data":{"message":"success"},"message":"success"}`

### Batch power on — `POST /api/v1/cloudPhone/powerOn`
`image_ids` (array, req). Max 100 phones per call. Asynchronous — confirm via status endpoint. Docs warn: billing for temporary startup starts on power-on; call power-off to stop billing.
```json
{ "code": 200, "data": { "success": ["xx"], "fail": ["xx"] }, "message": "Success" }
```

### Batch power off — `POST /api/v1/cloudPhone/powerOff`
`image_ids` (array, req). Max **20** phones per call. Response same `success`/`fail` shape.

### Cloud phone status — `POST /api/v1/cloudPhone/status`
`image_ids` (array, req). Response `data.list[]` of `{id, name, status}`.

| status | meaning |
|---|---|
| 0 | Not configured |
| 1 | Powered on |
| 2 | Powered off |
| 3 | Expired |
| 4 | Renewal needed / renewal overdue |
| 10 | Powering on |
| 11 | Configuring |
| 12 | Configuration failed |

### Cloud phone list — `POST /api/v1/cloudPhone/list`
Filters (all optional): `image_id` (array), `name`, `group_id`, `remark`, `ips` (array), `link_status` (array, status codes above), `proxy_id`, `share_status` (array: 0/1 shared/2 not shared), `start_phone_type` (array: 1/2/3 as switch-mode), `adb_status` (array 0/1), `renewal_status` (array 0/1), `sort_by` (`name`|`created_at`|`expired_at`|`os`), `order`, `user_ids`, `tag_ids`, `region_id` (array, "OS IDs" from resource list), `page`, `pagesize` (max 100).
Item fields: `id`, `name`, `status` (int), `adb_status`, `adb` (ADB address, e.g. `127.0.0.1:20100`), `adb_password`, `remark`, `os` (e.g. `Android 12`), `size`, `group[]` (`id`,`name`), `area`, `ip`, `http_status` ("1"/"0"), `region`, `created_at`, `expired_at`, `convert_version_times`, `free_new_mock_times`, `paid_new_mock_times`, `new_mock_times`, `android_version_configured` (bool).

### Phone details — `POST /api/v1/cloudPhone/info`
Param table says `image_ids` (string, req) but the example sends `{"image_id": "xx"}` — docs conflict.
`data` fields: `id`, `name`, `remark`, `os`, `adb_status`, `adb`, `adb_password`; `group[]` (`id`,`name`); `proxy` (`id`,`dns`,`ip`,`country`,`region`,`city`,`zipcode`); `gps` (`longitude`,`latitude`); `locale` (`timezone`,`language`); `sim` (`status`,`country`,`msisdn`,`operator`,`msin`,`iccid`,`mcc`,`mnc`); `bluetooth` (`name`,`address`); `wifi` (`status`,`name`,`mac`,`bssid`); `device` (`manufacturer`,`brand`,`model`,`imei`,`serialno`,`android_id`,`gsf_id`,`gaid`). Example JSON in docs is invalid (missing/trailing commas).

### Cloud phone resource list — `POST /api/v1/cloudPhone/cloudPhone`
No params. `data.list[]`: `name` (region), `region_id` (OS ID), `os` (e.g. `Android 15`), `count`, `used_count`. Relationship to purchase `os` values: not documented.

### Execute ADB command — `POST /api/v1/cloudPhone/command`

| Field | Type | Req | Notes |
|---|---|---|---|
| `image_ids` | array | one of | up to 20 phones |
| `image_id` | string | one of | single phone |
| `command` | string | yes | without `adb shell` prefix |

Limits: commands must finish within **10 seconds**; for long commands append `> /dev/null 2>&1 &`.
Batch response example:
```json
{ "code": 200, "data": { "7Uw0M": { "success": true, "content": "data\ntests\ntmp\ntraces\n", "message": "" } }, "message": "Success" }
```
Single (`image_id`) response: `data` = `{success, content, message}` directly.
ADB must be enabled (Batch Enable ADB `/docs/Batch-Enable-ADB`; page not read).

### Batch install app — `POST /api/v1/app/install`
`image_ids` (array, req, max 20), `app_id` (string, req), `app_version_id` (string, opt; empty = first-ranked version). `app_id` comes from platform/team app lists (`/docs/List-of-Platform-App`, `/docs/List-of-Team-App`; not read). Installing an arbitrary APK by URL: not documented on this page.
Response: `{"code":200,"data":{"message":"Success"},"message":"Success"}`

### Proxy initialization (set proxy on phone) — `POST /api/v1/cloudPhone/initProxy`
Body: `images` (array, req). Each item:

| Field | Type | Req | Notes |
|---|---|---|---|
| `image_id` | string | yes | |
| `os` | string | cond. | required if Android version not configured; same values as purchase |
| `name` | string | no | |
| `ip_scan_channel` | string | yes | `ip2location` or `ipapi` |
| `proxy` | object | yes | `id` (existing proxy) **or** `host` (no IPv6), `port` (int), `user`, `password`, `protocol` (`socks5` default, `http`, `https`) |
| `dpi_name` | string | no | e.g. `720x1600(320dpi)`, `1080x2340(480dpi)` (12 values listed) |
| `network_mode` | int | no | 1 Wi-Fi, 2 mobile; Android 10/11/12B Wi-Fi only |
| `brand`, `model` | string | no | random if omitted |
| `location` | object | no | `longitude` (-180..180), `latitude` (-90..90) |
| `sim` | object | no | `type` 1 by proxy IP (default) / 2 custom region / 3 disabled / 4 custom number / 5 cloud number; `country` ISO alpha-2 (type 2); `phone_number` with `+` (type 4/5, +86 unsupported) |
| `locale` | object | no | `country` ISO alpha-2, `timezone`, `language` |

Response: `{"code":200,"data":{"message":"Success"},"message":"Success"}`. Example in docs is invalid JSON and sends port/lat/long as strings.

### Batch add proxies — `POST /api/v1/proxy/add`
`proxy_list` (array, req, max 20) items: `protocol` (req: socks5/http/https), `host` (req, no IPv6), `port` (int, req), `user`, `password`, `name`; top-level `ip_scan_channel` (`ip2location`|`ipapi`).
```json
{ "code": 200, "data": { "success": [{ "index": 0, "id": "xx" }], "fail": [{ "index": 1, "message": "xx" }] }, "message": "Success" }
```

### Check proxy — `POST /api/v1/proxy/check`
`proxy_id` **or** `host`+`port`; optional `protocol` (default socks5), `user`, `password`, `ip_scan_channel` (default ip2location).
Response `data`: `success` (bool), `ip`, `country` (lowercase, e.g. `us`), `region`, `city`, `timezone`, `longitude`, `latitude`, `tips` (error text), `user`, `password`. A failed check still returns `code: 200` with `data.success: false` and the reason in `tips`, e.g. "Connection test failed! Please ensure the proxy information is correct and the IP is available."

### Balance inquiry — `POST /api/v1/team/balance`
No params. Response:
```json
{ "code": 200, "data": { "balance": { "balance": "$73.00", "recharge_balance": "$70.00", "gift_balance": "$3.00" } }, "message": "Success" }
```
Amounts are strings with a `$` prefix; currency code not named.

## Pricing and payment

| Item | Documented value | Source |
|---|---|---|
| Cloud phone base price | "$2 per month"; more phones = lower unit price | /docs/cost |
| Volume price | $0.085/device/month ("Up to 95.75% off"); quantity tier not stated | /pricing/ |
| Temporary startup (balance) | $0.06 per 10 min per device, capped at $1.20/day/device; repeats within same 10-min cycle not re-charged | /docs/cost, startup guide |
| Temporary startup package | $0.0042/min (pricing page); plan capped at 200 min/day/device | /pricing/, startup guide |
| Subscription startup | $19.90/month per service (guide); $16.91/month shown with "-15%" (pricing page) | startup guide, /pricing/ |
| Annual | 15% discount | both |
| Free trial | 1 phone 30 days + 30 min temporary startup | /pricing/ |
| Day boundary | usage counted per natural day UTC+8, resets 00:00 UTC+8 | startup guide |

- Subscription startup: unlimited starts in validity; one service runs one phone at a time; phones can share a service in turns.
- Temporary startup draws from: free time -> purchased temporary plan -> account balance. If balance is insufficient, temporary startup cannot be used.
- Balance is viewed/topped up in the console "Cost Center". Top-up methods: not documented. Refund policy: linked from pricing page, not read.
- How API purchases (`purchase`, `renewal`, `subscriptionStartup/purchase`) are paid: **not documented**. The balance endpoint exists (with recharge vs gift balance), which implies — but the docs do not state — deduction from team balance.
- Currency: `$` only; "USD" not named.

## Open questions (docs silent)

1. How API purchases/renewals are charged (team balance? which sub-balance first?) and the error returned for insufficient balance.
2. Exact per-endpoint error codes and the response for exceeding 1 QPS.
3. Price per `os` variant / duration via API; no price-quote endpoint found.
4. Whether `cloudPhone/info` takes `image_id` or `image_ids`.
5. Which phone region/data-centre a purchase lands in; how `region_id` relates to `os` values.
6. Whether proxy fields accept string or int for `port`.
7. Installing a custom APK (not in platform/team app list) via API.
8. Whether `power on` charges under subscription startup when one is bound (mode `1` "prioritize subscription").
</content>
</invoke>

## AI-controlled cloud phone (device control) — read 2026-11-16 for Sales V1 S3

Sources (docs only; no account, key or API call used):
- https://help.duoplus.net/docs/AIControlled-Cloud-Phone-API
- https://help.duoplus.net/docs/uiautomator-dump
- https://help.duoplus.net/docs/adb-command-intro
- https://help.duoplus.net/docs/Batch-Start-App
- https://help.duoplus.net/docs/Batch-Enable-ADB

| Item | Documented value |
|---|---|
| Endpoint | `POST https://agent-gateway.duoplus.net/agent-command` |
| Headers | `Authorization: Bearer <API key>`, `Region: <list item region>`, `CloudIP: <list item ip>`, `Content-Type: application/json` |
| Where Region and CloudIP come from | `POST /api/v1/cloudPhone/list`: `data.list[].region` and `data.list[].ip` |
| Operations | `health`, `ready` (ready when `executor == "ready"` or `ready == true`; 503 / NOT_READY = poll again), `submit`, `query` (`command_id`), `stop` (`command_id`, `task_id`, `reason`; only for stuck tasks) |
| Submit shape | top level `operation: "submit"`, unique `command_id`, unique `task_id`, `action: "execute"`, `payload`; `payload.task_type: "ai"`, `payload.task_id` equal to the top-level one, `payload.action_name`, `payload.params` |
| Screen | `get_ui_state` as top-level `action` and `payload.action`, with `lang`; returns the UI element tree and a Base64 screenshot |
| Actions | `CLICK_ELEMENT` / `LONG_ELEMENT` (selectors `text`, `resource_id`, `content_desc`, `class_name`, `element_order`; `wait_after`), `CLICK_COORDINATE` etc. (0–1000 scale), `INPUT_CONTENT` (`content`, `clear_first`; tap the field first), `KEYBOARD_OPERATION` (`enter`, `delete`, `tab`, `escape`, `space`), `SLIDE_PAGE`, `OPEN_APP` (`package_name`, `wait_after`), `GO_TO_HOME`, `PAGE_BACK`, `WAIT_TIME`, `WAIT_FOR_SELECTOR` (default 10 s), `GET_SINGLE_ELEMENT_TEXT`, `SHELL_COMMAND` (about 20 s, `need_screenshot` default true) |
| Answer | `command_id`, `task_id`, `state` (success value `SUCCEEDED`), `success`, `message`, `result_json` (a string: `success`, `message`, `result_text`, `screenshot`, `current_app`) |
| Success rule | HTTP ok, `state == "SUCCEEDED"`, `success == true`, parsed `result_json.success == true`, and a fresh screen read confirming the change; a screenshot alone proves nothing |
| Timing | a synchronous action can run about 300 s (allow about 310 s) |
| Failures | 401 = key or device authentication; after a timeout query the original `command_id`; never repeat a state-changing action with an unknown outcome; retry an approach at most three times |
| Safety | allowlisted shell commands only, never built from input; `need_screenshot` false; pause for a person before CAPTCHAs, payments, account recovery or destructive actions |
| Fallback | `/api/v1/cloudPhone/command` only when the gateway is unavailable or confirmed failed. `DuoPlusDumpUI /sdcard/uidump.xml` (Android 10/11/12/15; `DuoPlusDumpUI2` for 15pro) dumps uiautomator XML and "only supports API calls" |
| Start an app (OpenAPI) | `POST /api/v1/app/start`, `image_ids` (max 20), `pkg` |
| Enable ADB (OpenAPI) | `POST /api/v1/cloudPhone/openAdb`, `image_ids`; answer `success`, `fail`, `fail_reason` |

What the code does with it: `control/whatsapp/lib/duoplusAgent.mjs` (client), `lineService/device.mjs` (screen, tap, type, key, open app), `lineService/runner.mjs` (read, check the control, act, re-read; three tries; unknown screen = needs help), `lineService/automate.mjs` (which company state follows each outcome). The client never sends `SHELL_COMMAND` and never asks for a screenshot.

**ASSUMED — confirm with DuoPlus:**
1. The field that holds `get_ui_state`'s element tree and its element field names (the page shows none). `uiNodes()` accepts uiautomator XML in `result_text`/`ui_tree`/`xml`, or an element array under `elements`/`nodes`/`ui_tree`/`a11y_tree`/`children`.
2. That `INPUT_CONTENT` types Arabic (the business name) as well as digits; the page shows only `"hello world"`.
3. State values other than `SUCCEEDED` (none documented) and the shape of a `query` answer.
4. The gateway's rate limit (none stated; the OpenAPI's 1 QPS per endpoint is not said to apply).
5. Every WhatsApp Business resource id and English label in `lineService/screens.mjs`; the phone's locale is set to English through `initProxy` `locale`.
6. That a phone needs `http_status == "1"` in the list before the gateway reaches it (the page says "HTTP is enabled"; the enabling call is not documented).

Proof still owed: recordings of each setup step from a real DuoPlus phone (get_ui_state answers saved per screen) replacing `lineService/fixtures/scripts.mjs`. That needs a DuoPlus account and balance, which the owner has not created.
