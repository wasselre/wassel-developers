# Provider reference: Fly.io (fly.toml autostop/autostart, Machines API)

- Provider: Fly.io
- API version(s): Machines REST API `v1` (path prefix `/v1`); no version header documented
- Date read: 2026-11-11
- Note: `https://fly.io/docs/...` URLs 301-redirect to `https://docs.fly.io/...`; the latter were read.
- Rule: blocks marked **[verbatim]** are copied from the docs. Several Fly pages reached the reader only in
  condensed form; those sections list fields and are not fixtures. Anything absent is **NOT FOUND IN DOCS**.

## 1. Autostop / autostart
Source: https://docs.fly.io/launch/autostop-autostart (from https://fly.io/docs/launch/autostop-autostart/)

Scale-to-zero example **[verbatim]**:
```toml
[http_service]
  internal_port = 8080
  force_https = true
  auto_stop_machines = "stop"
  auto_start_machines = true
  min_machines_running = 0
```
- `auto_stop_machines`: `"off"` (same as `false`), `"stop"` (same as `true`), or `"suspend"`. With `"off"`
  Fly Proxy never stops Machines; with `"stop"`/`"suspend"` it stops/suspends them when the app has excess capacity.
- `auto_start_machines`: whether Fly Proxy starts Machines in response to requests and capacity.
- `min_machines_running`: minimum Machines kept running. Applies **only to the primary region**, and does
  nothing unless `auto_stop_machines` is `"stop"` or `"suspend"`.
- Defaults: `fly launch` writes the block above. Apps with no autostop/autostart settings get automatic
  starting of stopped Machines but no automatic stopping/suspending.
- **Start on request:** when a request arrives and no Machine is running, Fly Proxy starts a stopped Machine
  and routes the request to it. Cold start ~2 s or more for common apps; resuming a suspended Machine takes a
  few hundred milliseconds.
- **Stop decision:** based on each Machine's concurrency `soft_limit` in a region with excess capacity. The loop
  runs every few minutes and stops at most one Machine per region per pass.
- **Apps that exit on their own when idle:** set `auto_start_machines = true` and `auto_stop_machines = "off"`;
  Fly Proxy then restarts the Machines the app stopped.
- Recommendation: enable both or disable both, otherwise Machines may never start or never stop.

### Process exit stops the Machine
Sources: https://docs.fly.io/machines/machine-states ; https://docs.fly.io/machines/guides-examples/machine-restart-policy
- State `stopped` is described as "Exited, either on its own or explicitly stopped."
- Restart policy decides whether an exited process is restarted:
  - `no`: never restart when the main process exits (any exit code).
  - `always`: restart even on a clean exit (code 0).
  - `on-fail` (`on-failure` in the API / Machine config): restart only on non-zero exit, up to `max_retries`
    (default 10) within 5 minutes. A clean exit (0) is not restarted, which lets Machines "effectively scale
    down by exiting cleanly".
  - Default for `fly launch` / `fly deploy` Machines without explicit policy: `on-fail`. `on-fail` is
    recommended for Machines with services, "since Fly Proxy can wake them on request".
  - fly.toml key: `[[restart]]` (app or process-group default). Exact fly.toml key names inside `[[restart]]`:
    **NOT FOUND IN DOCS** (not on pages read).
- So: a worker that exits 0 when idle → Machine goes `stopped` (with `on-fail`/`no`) and the proxy starts it
  on the next request if `auto_start_machines = true`. A Machine with no `[http_service]`/services is not
  woken by the proxy — waking a service-less Machine via proxy: **NOT FOUND IN DOCS**; use the Machines API start.

Machine states — persistent: `created`, `started`, `stopped`, `suspended`, `archived`, `failed`; transient:
`creating`, `starting`, `stopping`, `restarting`, `suspending`, `destroying`, `launch_failed`, `updating`, `replacing`.

## 2. fly.toml reference keys
Source: https://docs.fly.io/reference/configuration (from https://fly.io/docs/reference/configuration/)

`[http_service]`:
| Key | Meaning / default |
|---|---|
| `internal_port` | port the app listens on; default 8080 |
| `force_https` | boolean, HTTP→HTTPS redirect |
| `auto_stop_machines` | `"off"` \| `"stop"` \| `"suspend"`; default `"off"` |
| `auto_start_machines` | boolean; default `true` |
| `min_machines_running` | default `0`; primary region only |
| `processes` | list of process groups |
| `[http_service.concurrency]` `type` | `"connections"` (default) or `"requests"` (recommended for web) |
| `[http_service.concurrency]` `soft_limit` | default 20; used for load balancing and autostop/autostart |
| `[http_service.concurrency]` `hard_limit` | no new traffic at/above; unset = no limit |

`[[vm]]`:
| Key | Meaning |
|---|---|
| `size` | preset, e.g. `shared-cpu-2x` (`fly platform vm-sizes` lists all); lower precedence than other keys |
| `memory` | string with units (`"2GB"`, `"512mb"`) or integer MB |
| `cpus` | 1, 2, 4, 8 or 16 depending on `cpu_kind` |
| `cpu_kind` | `"shared"` or `"performance"` |
| `processes` | process groups this block applies to |
| also | `kernel_args`, `host_dedication_id`, `persist_rootfs` |
`memory_mb` and `gpus` under `[[vm]]`: **NOT FOUND IN DOCS** (not documented on the page read).
Verbatim `[[vm]]` example from the docs: **NOT CAPTURED** (condensed read). Illustrative only, not a fixture:
```toml
[[vm]]
  size = "shared-cpu-1x"
  memory = "512mb"
```

## 3. Machines API
Sources: https://docs.fly.io/machines/api (from https://fly.io/docs/machines/api/) ;
https://docs.fly.io/machines/api/working-with-machines-api.md ; https://docs.fly.io/machines/api/machines-resource.md ;
OpenAPI: https://docs.fly.io/api/machines/openapi.json

- Base URLs: public `https://api.machines.dev`; internal (WireGuard / inside Fly) `http://_api.internal:4280`.
- Auth header **[verbatim]**: `Authorization: Bearer <fly_api_token>`.
- Token for local dev **[verbatim]**: `export FLY_API_TOKEN=$(fly tokens deploy)` (app-scoped deploy token);
  other token types: `fly tokens create --help`. Host var **[verbatim]**: `export FLY_API_HOSTNAME="https://api.machines.dev"`.
- Rate limits: 1 req/s per action per Machine/App (burst 3 req/s); Get Machine 5 req/s (burst 10);
  app deletions 100/min.
- Errors: only a status table is documented (e.g. 400 "Bad request. Check that the parameters were correct.",
  401 "The API key used was missing or invalid."). Error **body** format: **NOT FOUND IN DOCS**.

| Op | Method + path | Notes |
|---|---|---|
| List | `GET /v1/apps/{app_name}/machines` | query `include_deleted` (bool), `region`, `metadata.{key}`; 200 → array of Machine (`id`, `name`, `state`, `region`, `image_ref`, `instance_id`, `private_ip`, `created_at`, `updated_at`, `config`, `events`) |
| Get | `GET /v1/apps/{app_name}/machines/{machine_id}` | 200 → Machine |
| Start | `POST /v1/apps/{app_name}/machines/{machine_id}/start` | 200 → `previous_state` (e.g. `"stopped"`), `migrated` (`false`), `new_host` (`""`). Suspended Machines try to resume from snapshot, else cold boot |
| Stop | `POST /v1/apps/{app_name}/machines/{machine_id}/stop` | body `signal` (default SIGINT), `timeout` (string, seconds before SIGKILL); 200 → `{"ok": true}` |
| Suspend | `POST /v1/apps/{app_name}/machines/{machine_id}/suspend` | 200 → `{"ok": true}` |
| Wait | `GET /v1/apps/{app_name}/machines/{machine_id}/wait` | query `state` (`started`\|`stopped`\|`suspended`\|`destroyed`, default `started`), `timeout` (int s, default 60), `instance_id` (required for `stopped`); 200 → `{"ok": true}` |
Example request shape (from machines-resource page, condensed):
`curl -i -X GET -H "Authorization: Bearer ${FLY_API_TOKEN}" "${FLY_API_HOSTNAME}/v1/apps/my-app-name/machines?region=yyz"`
Full verbatim Machine JSON fixture: **NOT CAPTURED** (condensed read).

### Secrets (OpenAPI only; no guide page in the Machines API index)
| Op | Method + path |
|---|---|
| List app secrets | `GET /v1/apps/{app_name}/secrets` (query `show_secrets`, `min_version`) |
| Set/unset app secrets | `POST /v1/apps/{app_name}/secrets` body `AppSecretsUpdateRequest` |
| Get one secret | `GET /v1/apps/{app_name}/secrets/{secret_name}` |
| Secret *keys* (crypto keys: sign/verify/encrypt/decrypt/generate) | `/v1/apps/{app_name}/secretkeys[...]` — different feature, not app env secrets |
- `AppSecretsUpdateRequest.values`: object name→string; "A string value sets the secret; null deletes it."
  Unlisted secrets unchanged.
- `AppSecretsUpdateResp`: `version` (integer; pass as `min_secrets_version` when creating/updating Machines),
  `Version` (deprecated duplicate), `secrets` (array of `AppSecret`).
- `AppSecret`: `name`, `value` (only with `show_secrets=true` and when setting), `digest` (fingerprint),
  `created_at`, `updated_at` (when reading).
- Whether setting secrets via API restarts/redeploys Machines: **NOT FOUND IN DOCS**.
- `securitySchemes.FlyBearerAuth` definition text: **NOT CAPTURED** (bearer per guide above).
