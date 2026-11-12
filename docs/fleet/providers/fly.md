# Fly.io flyctl and Machines API: contract for fleet code

- APIs: flyctl (current docs; no version number printed on the pages) and the Machines REST API `v1` (paths start `/v1/`).
- Read on: 2026-11-11
- Sources (official; fly.io/docs/* now redirects to docs.fly.io/*):
  - https://docs.fly.io/flyctl/apps-create
  - https://docs.fly.io/flyctl/secrets-import
  - https://docs.fly.io/flyctl/secrets-unset (read 2026-11-12)
  - https://docs.fly.io/flyctl/deploy
  - https://docs.fly.io/flyctl/apps-list
  - https://docs.fly.io/flyctl/apps-destroy
  - https://docs.fly.io/flyctl/image-show
  - https://docs.fly.io/launch/autostop-autostart
  - https://docs.fly.io/reference/configuration
  - https://docs.fly.io/machines/api/working-with-machines-api
  - https://docs.fly.io/machines/api/machines-resource
  - https://docs.fly.io/security/tokens

## Authentication: `FLY_API_TOKEN`

- flyctl reads the token from the `FLY_API_TOKEN` environment variable, or the global flag `-t, --access-token <string>`. Prefer the env var so the token is not in the process list.
- Machines API: `Authorization: Bearer <fly_api_token>`, `Content-Type: application/json`.
- Token types (`fly tokens create ...`):
  - app-scoped deploy token: `fly tokens create deploy --name <name> --expiry <duration>` (manages one app);
  - org-scoped: `fly tokens create org ...`; read-only org: `fly tokens create readonly ...`;
  - also `ssh` and `machine-exec` app tokens.
  - The auth token from `fly auth login` is short-lived and all-powerful; docs say not to use it as a general API token.
- Default expiry is 20 years (`175200h0m0s`); docs recommend the shortest `--expiry` that works.
- An app-scoped deploy token cannot create a new app (it is scoped to an existing app). Creating apps needs an org token. (This follows from the scopes above; it is not written as a sentence in the docs.)

Global flags on every command: `-t, --access-token`, `--debug`, `--verbose`.

---

## flyctl commands

### `fly apps create`

```bash
fly apps create <app name> [-o <org>] [--network <name>] [--generate-name] [-j|--json] [--save] [-y|--yes]
```

- `--name <string>`: app name (alternative to the positional).
- `-o, --org <string>`: target organization.
- `--network <string>`: custom private network (created if missing).
- `-j, --json`: JSON output (shape not documented).
- `--save`: save the app name to the config file. The command does not create `fly.toml` (fetch one with `fly config save -a <app>`).
- Errors: an app name already taken is a 422 in the API docs; flyctl exits non-zero.

### `fly secrets import`

```bash
printf 'NAME=VALUE\nOTHER=VALUE\n' | fly secrets import -a <app> [--stage] [--detach]
```

- Reads secrets from **stdin** as `NAME=VALUE` pairs and stores them encrypted.
- `-a, --app`: app name. `-c, --config`: path to config file.
- `--stage`: set the secrets but **skip deployment** (for Machine apps). Use this before the first `fly deploy`, so no restart is triggered.
- `--detach`: return immediately instead of monitoring the deployment.
- `--dns-checks`: DNS checks during deployment (default on).
- Never pass secret values as arguments; stdin only.

### `fly deploy`

```bash
fly deploy -a <app> --image <ref> --config <file> --strategy immediate [--detach] [--ha=false] [--yes] [--wait-timeout 5m0s]
```

- Deploys from source or an image.
- `-a, --app`: app name. `-c, --config`: path to `fly.toml`.
- `-i, --image <ref>`: the Docker image to deploy (no build).
- `--strategy`: `canary`, `rolling` (default), `bluegreen`, `immediate`.
- `--ha`: create spare machines (default **true**). Pass `--ha=false` for one machine.
- `--detach`: return without monitoring.
- `--yes` (also `--auto-confirm`): accept all confirmations. `--now`: deploy without confirmation.
- `--wait-timeout`: per-machine wait for state/health (default `5m0s`).
- `--env NAME=VALUE`: repeatable (not for secrets).
- `--dockerfile <path>`: "Path to a Dockerfile. Defaults to the Dockerfile in the working directory." (read 2026-11-12). How a relative path resolves is not documented, so fleet code passes an absolute path and runs from the repository root, which is the build context.
- `--image-label`: registry tag (default `deployment-{timestamp}`); `--build-only`; `--remote-only` (default) / `--local-only`; `--update-only` (do not create machines for new process groups).

### `fly secrets unset` (read 2026-11-12)

```bash
fly secrets unset -a <app> [--stage] NAME [NAME ...]
```

- `-a, --app`: app name. `--stage`: change the secrets but skip deployment (Machine apps), as for `import`.

### `fly apps list --json`

```bash
fly apps list -j [-o <org>] [-q]
```

- `-j, --json`: JSON output. **No schema documented.** The table view shows name, owning org, status, latest deploy time (and the network when it is not default).
- `-o, --org`: filter by org. `-q, --quiet`: names only (one per line). Prefer `-q` when only names are needed.

### `fly apps destroy` (fleet code calls it only on an explicit owner decision)

```bash
fly apps destroy <app name(s)> [-y|--yes]
```

Deletes one or more apps. `-y` skips the confirmation. API limit: 100 app deletions per minute.

The owner decision is recorded each time:
- `scripts/fleet/ai-worker.mjs --destroy --apply` needs `--confirm wd-<slug>-ai`, typed by the operator;
- offboarding needs `--approve <hash>` of its removal list.
Both also need `FLEET_ALLOW_PROVIDER_WRITES=1`.

### `fly image show`

```bash
fly image show -a <app> [-j|--json]
```

Shows image details for the app. **JSON fields not documented.** For a stable contract, read the image from the Machines API instead (below).

---

## fly.toml `[http_service]`: auto stop/start

```toml
app = "<app>"
primary_region = "bom"

[http_service]
  internal_port = 8080
  force_https = true
  auto_stop_machines = "stop"
  auto_start_machines = true
  min_machines_running = 0
```

| Field | Values | Default | Meaning |
|---|---|---|---|
| `internal_port` | int | 8080 | Port the app listens on. |
| `auto_stop_machines` | `"off"` (= false), `"stop"` (= true), `"suspend"` | `"off"` | Whether Fly Proxy stops/suspends machines when there is excess capacity. |
| `auto_start_machines` | bool | true | Whether Fly Proxy starts machines when a request arrives and there is no spare capacity. |
| `min_machines_running` | int | 0 | Machines kept running **in the primary region only**, and only when auto stop is `"stop"`/`"suspend"`. Other regions are not covered. |
| `concurrency` | `type` (`connections` default / `requests`), `soft_limit` (default 20), `hard_limit` | | Stop decisions compare traffic against `soft_limit` per region. |

Semantics:
- A stopped machine starts **only when a request reaches Fly Proxy** and no running machine can take it. Cold start about 2 s or more.
- The proxy stops machines after the app has been idle several minutes and has excess capacity; the loop runs every few minutes and stops at most one machine per region per pass.
- The proxy never creates or destroys machines.
- Apps whose machines have no services (no `[http_service]`/`[[services]]`), such as background workers, do not pass through the proxy, so they are **never** auto-started or auto-stopped. A worker that must always run needs no auto stop and must be started explicitly.
- Set `auto_start_machines` and `auto_stop_machines` together; a mismatch can leave machines that never stop or never start.
- Apps with no autostop/autostart settings get auto-start only.
- Stopped/suspended machines are not billed for CPU/RAM; volumes are billed at full size.

---

## Reading the deployed image: Machines API

Base URLs: public `https://api.machines.dev`; inside the Fly private network `http://_api.internal:4280`.

`GET /v1/apps/{app_name}/machines`

Query: `include_deleted` (boolean), `region` (string, e.g. `bom`), `metadata.{key}` (string filter, e.g. `metadata.fly_process_group=app`).

Documented example (trimmed; the docs elide `config`):

```json
[
  {
    "id": "a5c5de9ce64ca12",
    "name": "aged-wind-2649",
    "state": "started",
    "region": "ord",
    "image_ref": {
      "registry": "registry-1.docker.io",
      "repository": "rebelthor/sleep",
      "tag": "latest",
      "digest": "sha256:597c3e12f830132be2aa69b4c0deccb0657ea4253e6d59c6f38e41e9f69a0add"
    },
    "instance_id": "1RREBN3T5K95DK9IVP4XHTTPEY2",
    "created_at": "2023-10-31T02:30:10Z",
    "updated_at": "2023-10-31T02:35:26Z",
    "config": {}
  }
]
```

- `config.image` (string, required in the machine config): "the container registry path to the image", e.g. `registry-1.docker.io/library/ubuntu:latest`. This is the image ref that was deployed.
- `image_ref.digest` is the resolved content digest; compare digests, not tags, when checking "is image X deployed".
- `config.metadata` includes `fly_process_group` (e.g. `app`) and `fly_release_version` (e.g. `63`).
- One machine: `GET /v1/apps/{app_name}/machines/{machine_id}` (same object).
- Machine `state` values seen in the docs: `created`, `starting`, `started`, `stopped`, `suspended`, `destroyed` (the full list lives on the Machine states page, not read here).

Status codes: 200, 201, 202, 204 success; 400 bad request, 401 missing/invalid token, 404 not found, 408 timeout, 422 validation failed (e.g. app name taken); 5xx server side. No error body format is documented.

Rate limits: per action, per machine (scoped to a Machine ID or App ID): most actions 1 req/s, burst 3 req/s; **Get Machine 5 req/s, burst 10 req/s**; app deletions 100 per minute.

## Not documented / uncertain

- JSON output shapes of `fly apps list --json`, `fly apps create --json` and `fly image show --json` are not documented. Do not parse them; use `-q` or the Machines API.
- Whether `fly secrets import` accepts multi-line values or quoting is not stated; send one `NAME=VALUE` per line with single-line values.
- The machine `state` list above is partial; the List Machines `state`/`summary` query filters are not documented on the page read.
- Whether Bearer or the `FlyV1` macaroon header is required for newer token types is not covered on the pages read; the Machines API page documents `Authorization: Bearer <token>`.
- The statement that a deploy token cannot run `fly apps create` is inferred from token scopes, not stated directly.
- Pagination of List Machines is not documented (it returns an array).

## fly.toml `[[restart]]`, `[env]` and `auto_stop_machines = "off"` (read 2026-11-12)

Source: https://docs.fly.io/reference/configuration (read 12 November 2026).

- `[[restart]]` keys: `policy` (`always`, `never`, `on-failure`), `retries`, `processes`. `always` restarts whatever the exit code, `on-failure` only on a non-zero exit, and `never` does not restart. **The default is `on-failure`**, so a clean exit (code 0) is not restarted.
- `[env]` holds non-secret string variables. Names are case-sensitive and cannot begin with `FLY_`. Secrets with the same name win.
- `http_service.auto_stop_machines`: `"off"`, `"stop"` or `"suspend"`, default `"off"`. With `"off"`, "Fly Proxy will never stop Machines". `min_machines_running` (default 0) applies with `"stop"` or `"suspend"`.
- The fleet accepts `"off"` only for a worker that stops itself. The template must set `AI_WORKER_IDLE_MS` in `[env]` and must not use `policy = "always"`.
