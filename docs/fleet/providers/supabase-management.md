# Supabase Management API v1 and CLI: contract for fleet code

- API: Supabase Management API v1, base URL `https://api.supabase.com`. OpenAPI `info.version` is `1.0.0` (title "Supabase API (v1)").
- CLI: Supabase CLI docs spec `version: 3.1.0`.
- Read on: 2026-11-11
- Sources (official):
  - https://supabase.com/docs/reference/api/introduction (auth, rate limits)
  - https://api.supabase.com/api/v1-json (OpenAPI spec; every schema below is taken from it)
  - https://supabase.com/docs/reference/api/v1-bulk-update-functions (version note)
  - https://supabase.com/docs/reference/cli/supabase-functions-deploy and its source spec https://github.com/supabase/supabase/blob/master/apps/docs/spec/cli_v1_commands.yaml
  - https://supabase.com/docs/guides/functions/deploy (CI usage)

## Authentication

- `Authorization: Bearer <token>`, HTTPS only.
- Token types: personal access token (PAT; custom expiry; *scoped* PATs limited to chosen organizations/projects/permissions; *classic* PATs have the user's full privileges) or OAuth2 access token (short-lived, scoped). OAuth scopes per endpoint are listed below.
- Project `ref` path parameter: string, exactly 20 chars, pattern `^[a-z]+$` (e.g. `abcdefghijklmnopqrst`).

## Rate limits

- Standard: **120 requests per minute, per user, per project or organization, per endpoint.** Scope is the project, the organization, or the user (for calls with no project/org, such as `GET /v1/projects`).
- Over the limit: HTTP **429** for the rest of that minute.
- Headers: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` (seconds until reset). Backoff: after a 429, wait `X-RateLimit-Reset` seconds.
- Stricter limits (not used here): 30/min on `GET /v1/projects/:ref/analytics/endpoints/logs.all`, `usage.api-counts`, `usage.api-requests-count`; 10/min on `GET /v1/projects/:ref/database/context` (plus 1/s burst) and custom hostname / vanity subdomain endpoints; 120 per 3 minutes on `POST /v1/projects/:ref/database/migrations`.

## Errors and pagination

- Status codes documented per endpoint: 401 Unauthorized, 403 Forbidden action, 429 Rate limit exceeded, 500 (endpoint-specific text). No error **body** schema is documented.
- None of the endpoints below is paginated (they return complete arrays/objects).

---

## GET /v1/projects

List all projects the token can see. OAuth scope `projects:read`. No parameters.
Responses: 200, 401, 403, 429.

200 body: array of `V1ProjectWithDatabaseResponse`:

| Field | Type | Notes |
|---|---|---|
| `ref` | string (20, `^[a-z]+$`) | Project ref. **Use this.** |
| `id` | string | **Deprecated**: use `ref`. |
| `organization_slug` | string | |
| `organization_id` | string | **Deprecated**: use `organization_slug`. |
| `name` | string | |
| `region` | string | e.g. `ap-south-1` |
| `created_at` | string | Creation timestamp. |
| `status` | enum | see below |
| `database` | object | `host`, `version`, `postgres_engine`, `release_channel` (all strings, required) |

All fields above are required in the schema.

`status` enum (complete): `INACTIVE`, `ACTIVE_HEALTHY`, `ACTIVE_UNHEALTHY`, `COMING_UP`, `UNKNOWN`, `GOING_DOWN`, `INIT_FAILED`, `REMOVED`, `RESTORING`, `UPGRADING`, `PAUSING`, `RESTORE_FAILED`, `RESTARTING`, `PAUSE_FAILED`, `RESIZING`, `PROMOTING`.

## GET /v1/projects/{ref}

Same object as one list item. OAuth scope `projects:read`. Responses: 200, 401, 403, 429, 500 ("Failed to retrieve project"). Use `status === 'ACTIVE_HEALTHY'` as healthy.

## GET /v1/projects/{ref}/functions

List the project's Edge Functions. OAuth scope `edge_functions:read`.
Responses: 200, 401, 403, 429, 500.

200 body: array of `FunctionResponse`:

| Field | Type | Required |
|---|---|---|
| `id` | string | yes |
| `slug` | string | yes |
| `name` | string | yes |
| `status` | enum `ACTIVE`, `REMOVED`, `THROTTLED` | yes |
| `version` | integer | yes |
| `created_at` | integer (int64) | yes |
| `updated_at` | integer (int64) | yes |
| `verify_jwt` | boolean | no |
| `import_map` | boolean | no |
| `entrypoint_path` | string | no |
| `import_map_path` | string | no |
| `ezbr_sha256` | string | no |

Note `created_at` / `updated_at` are **integers** here (epoch; unit not stated, see uncertain list), unlike projects where `created_at` is a string.

## GET /v1/projects/{ref}/functions/{function_slug}

`function_slug`: string, pattern `^[A-Za-z0-9_-]+$`. OAuth scope `edge_functions:read`.
200 body: one object with exactly the fields above (`FunctionSlugResponse`). Responses: 200, 401, 403, 429, 500.

### `version` and the content hash

- `version` is an integer **per function** (it sits on each function object). The docs do not say whether it is a per-project counter, whether it is strictly incremented on each deploy, or where it starts. The bulk update docs (`PUT /v1/projects/{ref}/functions`) say: "The operation is idempotent. NOTE: You will need to manually bump the version." So `version` is not guaranteed to change on every content change. **Do not use `version` as a change detector.**
- `ezbr_sha256` (string, optional) is the only hash-like field. The API docs do not define it; its name suggests a SHA-256 of the deployed bundle (EZBR is the bundle format). It is optional, so code must handle its absence. There is no other documented content hash.

## POST /v1/projects/{ref}/database/query

Run SQL. Marked **Beta / experimental** ("subject to change or removal"). OAuth scope `database:write`.

Request body (`application/json`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `query` | string, min length 1 | yes | |
| `parameters` | array (any) | no | Positional parameters. |
| `read_only` | boolean | no | Run read-only. |

Documented example: `{ "query": "select * from pg_stat_activity limit 1;", "read_only": true }`

Responses: **201** (success; **no response schema documented**), 401, 403, 429, 500 ("Failed to run sql query").

Read-only sibling: `POST /v1/projects/{ref}/database/query/read-only`, body `query` (required), `parameters` (array); runs as `supabase_read_only_user`; "All entity references must be schema qualified"; OAuth `database:read`; same status codes.

The repo already calls this endpoint with `{query, read_only}` (`scripts/fleet/lib/supabase.mjs`, `scripts/*/release.mjs`) and treats the result as JSON rows. That row shape is observed, not documented.

## GET /v1/projects/{ref}/api-keys

OAuth scope `secrets:read`. Query `reveal`: boolean string (truthy `true|1|yes|on|y|enabled`, falsy `false|0|no|off|n|disabled`). Responses: 200, 401, 403, 429.

200 body: array of `ApiKeyResponse`:

| Field | Type |
|---|---|
| `name` | string (only required field) |
| `api_key` | string, nullable |
| `id` | string, nullable |
| `type` | enum `legacy`, `publishable`, `secret`, or null |
| `prefix` | string, nullable |
| `description` | string, nullable |
| `hash` | string, nullable |
| `secret_jwt_template` | object, nullable |
| `inserted_at`, `updated_at` | date-time string, nullable |

Legacy keys are named `anon` and `service_role` in practice; the schema does not enumerate names. Never log `api_key`.

## Billing add-ons (point-in-time recovery, compute, ...)

### GET /v1/projects/{ref}/billing/addons

Returns add-ons currently applied (including the compute size) and every add-on option with prices. Responses: 200, 401, 403, 429, 500. No OAuth scope listed (FGA permission `infra_add_ons_read`).

```jsonc
{
  "selected_addons": [
    { "type": "pitr",
      "variant": { "id": "pitr_7", "name": "string",
                   "price": { "description": "string", "type": "fixed|usage", "interval": "monthly|hourly", "amount": 0 },
                   "meta": {} } }
  ],
  "available_addons": [
    { "type": "pitr", "name": "string",
      "variants": [ { "id": "pitr_7", "name": "string", "price": { ... }, "meta": {} } ] }
  ]
}
```

(Shape transcribed from the schema; no example JSON is published.) Required: `selected_addons`, `available_addons`; per item `type` + `variant` (selected) or `type` + `name` + `variants` (available); variant `id`, `name`, `price`; price `description`, `type`, `interval`, `amount` (number).

Add-on `type` enum: `custom_domain`, `compute_instance`, `pitr`, `ipv4`, `auth_mfa_phone`, `auth_mfa_web_authn`, `log_drain`, `etl_pipeline`.

Variant ids:
- compute: `ci_micro`, `ci_small`, `ci_medium`, `ci_large`, `ci_xlarge`, `ci_2xlarge`, `ci_4xlarge`, `ci_8xlarge`, `ci_12xlarge`, `ci_16xlarge`, `ci_24xlarge`, `ci_24xlarge_optimized_cpu`, `ci_24xlarge_optimized_memory`, `ci_24xlarge_high_memory`, `ci_48xlarge`, `ci_48xlarge_optimized_cpu`, `ci_48xlarge_optimized_memory`, `ci_48xlarge_high_memory`
- custom domain: `cd_default`
- **PITR: `pitr_7`, `pitr_14`, `pitr_28`** (days of retention)
- `ipv4_default`, `auth_mfa_phone_default`, `auth_mfa_web_authn_default`, `log_drain_default`, `etl_pipeline_default`

PITR is on when `selected_addons` contains an item with `type === "pitr"`.

### PATCH /v1/projects/{ref}/billing/addons

Apply or change one add-on variant (changes billing). FGA permission `infra_add_ons_write`.
Body (both required): `{ "addon_type": "pitr", "addon_variant": "pitr_7" }` (the documented example).
`addon_variant` accepts only compute, `cd_default`, `pitr_*`, `ipv4_default` in this body.
Responses: 200 (no body documented), 401, 403, 429, 500 ("Failed to apply project addon").

### DELETE /v1/projects/{ref}/billing/addons/{addon_variant}

Removes the add-on variant (for compute, rolls back to the previous size). Responses: 200, 401, 403, 429, 500. Document only; fleet code should not call it without an explicit owner decision.

---

## CLI: `supabase functions deploy`

```bash
SUPABASE_ACCESS_TOKEN=<pat> supabase functions deploy <name> --remote=<ref> [--use-api] [--no-verify-jwt] [--import-map <path>] [-j <n>] [--prune] [--yes] [--workdir <dir>] [--debug]
```

Usage: `supabase functions deploy [Function name] ... [flags]`. Without a name it deploys all local functions.

| Flag | Default | Meaning |
|---|---|---|
| `--remote[=<ref\|branch>]` | linked project | Target project ref (or a branch of the linked project). A value of exactly 20 lowercase letters is always a ref. |
| `--project-ref <ref>` | | **Deprecated in CLI v3, removed in v4.** Still works in v3. Use `--remote`. |
| `--use-api` | false | Bundle server-side, without Docker. |
| `--no-verify-jwt` | false | Disable JWT verification for the function. |
| `--import-map <string>` | `''` | Path to import map file. |
| `-j, --jobs <int>` | 1 | Max parallel jobs. |
| `--prune` | false | **Delete** remote functions that do not exist locally. Never pass it in fleet code. |

Global flags: `--workdir <dir>` (folder containing `supabase/`; or `SUPABASE_WORKDIR`), `-o, --output env|pretty|json|toml|yaml`, `--output-format text|json|stream-json`, `--debug`, `--profile`, `--yes` (or `SUPABASE_YES` in the shell, not `supabase/.env`).

Auth: `supabase login` stores the PAT in the OS keyring (fallback file `<SUPABASE_HOME or ~/.supabase>/access-token`). In CI, skip login and set **`SUPABASE_ACCESS_TOKEN`** in the environment of each command. The CLI's Management API client retries failures up to 5 times by default (`SUPABASE_API_MAX_RETRIES`).

Docs CI example (GitHub Actions): `supabase functions deploy --remote=$PROJECT_ID --yes` with `SUPABASE_ACCESS_TOKEN` from secrets.

## Not documented / uncertain

- `version` semantics: per function, but whether it auto-increments on every deploy, and whether it is ever per project, is not stated. The bulk-update docs say you must bump it manually there.
- `ezbr_sha256`: present in the schema (optional) and in examples, never defined. Treat as an opaque bundle hash that may be missing.
- Unit of the functions' integer `created_at` / `updated_at` (seconds or milliseconds) is not stated.
- `POST /database/query` success body (201) has no documented schema; it is Beta and may change.
- No error body format is documented for the Management API.
- No example JSON exists for billing add-ons; the shape above comes from the schema only. Price `amount` currency is not stated.
- The brief's `--project-ref` flag is deprecated; the current flag is `--remote`. Which CLI version is installed on the machine was not checked (no CLI was run).

## Database connections for pg_dump (read 2026-11-12)

Source: https://supabase.com/docs/guides/database/connecting-to-postgres (read 12 November 2026).

| Connection | String | Notes |
|---|---|---|
| Direct | `postgresql://postgres:[PASSWORD]@db.[PROJECT-REF].supabase.co:5432/postgres` | Recommended by Supabase for `pg_dump`, backup and restore ("single sessions and Postgres native commands"). IPv6, or IPv4 only with the project's IPv4 add-on. |
| Shared pooler, session mode | `postgresql://postgres.[PROJECT-REF]:[PASSWORD]@[POOLER-HOST]:5432/postgres` | The alternative to a direct connection from an IPv4-only network (GitHub-hosted runners). Supports session state, cursors and exported snapshots. |
| Shared pooler, transaction mode | same user and host, port `6543` | For short-lived serverless connections. No prepared statements; session state (`SET`, advisory locks, `LISTEN`, temporary tables) is lost between transactions. Not for `pg_dump`. |

`[POOLER-HOST]` is `aws-[INDEX]-[REGION].pooler.supabase.com`; the index is a pooler cluster index, not part of the region, so the host is copied from the project's Connect dialog rather than composed. The fleet stores it per company (`poolerHost`) and only falls back to `aws-0-<region>`.
## Role of `POST /v1/projects/{ref}/database/query`

The reference does not say which database role this endpoint runs as. In practice it runs as the database owner with no `SET ROLE`, so `current_setting('role')` is `none`. Fleet tools never depend on this: a statement that needs `service_role` starts with `SET LOCAL ROLE service_role;` in the same request. The request runs as one transaction, so the role does not outlive it. Not observed live.
