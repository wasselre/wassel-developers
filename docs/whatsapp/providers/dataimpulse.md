# DataImpulse proxies and Reseller API

- Provider: DataImpulse (residential, mobile, datacenter proxies)
- API version: none stated; Reseller API base `https://api.dataimpulse.com/reseller/`
- Read 2026-11-11 (docs only; no account, token or API call used)
- Sources:
  - https://docs.dataimpulse.com (index: https://docs.dataimpulse.com/llms.txt)
  - https://docs.dataimpulse.com/resellers.md
  - Reseller API (Postman): https://documenter.getpostman.com/view/6095389/2s9YC7UC2x (content read via its collection JSON, https://documenter.gw.postman.com/api/collections/6095389/2s9YC7UC2x)
  - https://docs.dataimpulse.com/proxies/types-of-connections.md
  - https://docs.dataimpulse.com/proxies/connection-hosts.md
  - https://docs.dataimpulse.com/proxies/parameters/country.md
  - https://docs.dataimpulse.com/proxies/parameters/session-id.md
  - https://docs.dataimpulse.com/proxies/parameters/session-interval.md
  - https://docs.dataimpulse.com/authentication-methods/user-pass-authentication.md
  - https://docs.dataimpulse.com/traffic-limit.md
  - https://docs.dataimpulse.com/errors.md
  - https://docs.dataimpulse.com/resellers/target-filters-for-sub-users.md
  - https://dataimpulse.com/ (pricing, locations)

## Answer: per-sub-user traffic per day

**Yes.** `GET sub-user/usage-stat/get?subuser_id=..&period=week|month|3months|6months` returns a `usage` array of **daily** entries `{traffic, request, d_usage}` where `d_usage` is the date (e.g. `"2023-09-15"`). `sub-user/usage-stat/detail` also offers `datetime_aggregate=minute|hour|day` per target host (period `week`|`month` only). Caveat: the **unit of `traffic` in usage stats is not documented** (example value `0.02782154083251953` — looks like GB but unconfirmed). Day boundary/timezone: not documented.

## Proxy usage (gateway)

| Item | Documented value |
|---|---|
| Host | `gw.dataimpulse.com` (recommended DNS); IP host `74.81.81.81` |
| Rotating | HTTP/HTTPS port `823`, SOCKS5 port `824`; new IP per request |
| Sticky (port-based) | ports `10000`–`20000`; IP bound to port for 1–120 min (avg 30); default 30 min when unset or 0 |
| Session id (alternative to sticky) | username param `sessid.<any>` on 823/824; same IP ~30 min; replaced if IP goes offline |
| Rotation interval | username param `sessttl.<minutes>` (examples 1, 60; min/max not stated on that page; sub-user `rotation_interval` 1–120) |
| Param syntax | `login__<param>.<value>;<param>.<value>:password@gw.dataimpulse.com:<port>` |
| Country | `cr.<code>`, lowercase two-letter (examples `de`, `au`; multiple `cr.de,au`). Standard not named; matches ISO 3166-1 alpha-2 |
| Saudi Arabia | Listed on dataimpulse.com Locations (~1,085,739 IPs). The code `sa` is not shown on any page read; confirm via `common/locations` |
| Example | `curl -x "http://login__cr.fr;sessttl.60:password@gw.dataimpulse.com:10000" https://api.ipify.org/` |
| Protocols | http, socks5 (sub-user `supported_protocols`); UDP page exists (not read) |
| Auth methods | user:pass (generated per plan, reset in dashboard "Proxy Access") or IP whitelist |

Composite example for Saudi sticky (derived from documented syntax, `sa` unverified): `login__cr.sa;sessttl.60:password@gw.dataimpulse.com:10000`.

Target filters for sub-users: country, state, city, ASN, ZIP; non-country filters need a country and are billed at double rate (no extra charge on Premium Residential).

## Reseller API

- Auth: `POST user/token/get` (form-data `login`, `password` = dashboard credentials) -> `{"token": "<JWT>"}`, TTL 24 hours. Then `Authorization: Bearer <token>` on each request.
- Rate limit: not documented; example responses carry `X-RateLimit-Limit: 200` and `X-RateLimit-Remaining` (window not stated).
- Reseller activation: KYC (iDenfy), signed Reseller Agreement, deposit >= $50.
- Errors: example `400` `{"message": "Bind is already exists for other subuser.", "status_code": 400}`; no general error table.

| Method | Path (prefix `https://api.dataimpulse.com/reseller/`) | Params | Returns |
|---|---|---|---|
| POST | `user/token/get` | `login`, `password` | `token` |
| GET | `user/balance` | — | `{"balance": 105}` (unit not stated) |
| GET | `sub-user/list` | `limit` (default 100, max 1000), `offset` | `subusers[]` |
| GET | `sub-user/get` | `subuser_id` | sub-user object |
| POST | `sub-user/create` | `label`, `sticky_range{start,end}` (10000–30000), `threads` (max 2000), `allowed_ips[]` (max 5), `default_pool_parameters{countries[] \| exclude_countries[], exclude_asn[], anonymous_filter, rotation_interval 1–120}`, `pool_type` (`datacenter`\|`residential`\|`mobile`; permanent) | sub-user object |
| POST | `sub-user/update` | `subuser_id`, `label`, `sticky_range`, `threads` | sub-user object |
| POST | `sub-user/reset-password` | `subuser_id` | object with new `password` |
| POST | `sub-user/set-blocked` | `subuser_id`, `blocked` (bool) | sub-user object |
| POST | `sub-user/set-blocked-hosts` | `subuser_id`, `blocked_hosts[]` | sub-user object |
| POST | `sub-user/set-default-pool-parameters` | `subuser_id`, `default_pool_parameters` | sub-user object |
| POST | `sub-user/delete` | `subuser_id` | `{"success": true, "message": "Success."}` |
| GET | `sub-user/balance/get` | `subuser_id` | see below |
| POST | `sub-user/balance/add` | `subuser_id`, `traffic` (int; unit not stated; example `2`) | success |
| POST | `sub-user/balance/drop` | `subuser_id` | returns remaining traffic to main balance |
| GET | `sub-user/balance/addition-history` | `subuser_id` | `history[]{balance_charged, traffic_added, datetime}` |
| GET | `sub-user/usage-stat/get` | `subuser_id`, `period` (`week`\|`month`\|`3months`\|`6months`) | `usage[]{traffic, request, d_usage}` daily |
| GET | `sub-user/usage-stat/detail` | `subuser_id`, `period` (`week`\|`month`), `limit` (100), `offset`, `datetime_aggregate` (`minute` default\|`hour`\|`day`) | `usage[]{host, datetime, requests, traffic, status, message}`, `total_count` |
| GET | `sub-user/usage-stat/errors` | same as detail | `errors[]{datetime, error, host, port, count}`, `total_count` |
| POST | `sub-user/allowed-ips/add` / `remove` | `subuser_id`, `ip` | `allowed_ips[]` |
| GET/POST | `sub-user/supported-protocols/get` / `set` | `subuser_id`, `supported_protocols[]` (`http`,`socks5`; `null` = default) | `supported_protocols[]` |
| GET | `common/locations` | `pool_type` (`residental` [sic]\|`mobile`\|`datacenter`) | `[{country_code, country_name}]` |
| GET | `common/pool_stats` | `pool_type` | `[{country_code, country_name, count}]` |

Sub-user object fields (examples): `id`, `label`, `login`, `password`, `balance`, `balance_format`, `threads`, `sticky_range{start,end}`, `allowed_ips`, `blocked`, `default_pool_parameters`, and in some examples `blocked_hosts`, `pool_type` (`"residental"`).

`sub-user/balance/get` example: `balance` 12900079458 (bytes, shown `"12.01 GB"`), `balance_total` 214748364800 (`"200 GB"`), `balance_used` 201848285342 (`"187.99 GB"`), `threads_used` 320. So balances are **bytes** with a formatted GB string (1 GB = 2^30 bytes per the example: 200 GB = 214748364800).

## Pricing (dataimpulse.com, "$", currency code not named)

| Pool | Intro/Basic | Advanced (1 TB) |
|---|---|---|
| Residential | $1/GB | $0.8/GB |
| Mobile | $2/GB | $1.6/GB |
| Datacenter | $0.5/GB | $0.45/GB |
| Premium residential | $5/GB | — |

"Traffic never expires." Payment methods / auto-recharge pages exist (not read).

## Plan traffic limit (dashboard feature, not API)

Per plan: period 1 h / 24 h / 7 d / 30 d rolling window, limit in whole GB, action email / suspend / both. Suspended requests get `USER_RATE_LIMIT_EXCEEDED`. Not documented as configurable per sub-user via API.

## Proxy errors (docs/errors)

`400` malformed CONNECT; `403 PORT_BLOCKED`, `SITE_PERMANENTLY_BLOCKED`, `HOST_BLOCKED`; `407 NO_USER`, `TRAFFIC_EXHAUSTED`, `THREADS_EXHAUSTED`, `PORT_NOT_ALLOWED`, `USER_BLOCKED`; `USER_RATE_LIMIT_EXCEEDED`; `500 INTERNAL_SERVER_ERROR`; `502 NO_HOST_CONNECTION`; `503 NO_RAY` (no proxies match targeting). SOCKS5: auth denied on NO_USER/REQUESTS_EXHAUSTED/TRAFFIC_EXHAUSTED/THREADS_EXHAUSTED; connection reset on PORT_BLOCKED/NO_RAY/NO_HOST_CONNECTION; `UDP_BIND_FAILED`.

## Open questions (docs silent)

1. Unit of `traffic` in `usage-stat/*` and in `balance/add` (GB? bytes?); unit of `user/balance` (money or traffic?).
2. Timezone/day boundary of `d_usage` daily buckets.
3. Rate-limit window behind `X-RateLimit-Limit: 200`.
4. Saudi Arabia country code `sa` and its availability in the **mobile** pool (confirm via `common/locations?pool_type=mobile` and `pool_stats`).
5. Sticky range: gateway docs say ports 10000–20000, sub-user `sticky_range` says 10000–30000.
6. Whether a sub-user can have a traffic limit/alert other than its balance.
7. Token refresh behaviour before 24 h TTL; whether a non-dashboard API key exists.
8. Whether sub-user `login` must be prefixed into the proxy username exactly like the main login.
</content>
</invoke>
