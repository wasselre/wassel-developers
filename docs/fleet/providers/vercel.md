# Vercel REST API and CLI: contract for fleet code

- API: Vercel REST API, base URL `https://api.vercel.com`. Each endpoint carries its own version in the path (see each section; versions differ per endpoint).
- Read on: 2026-11-11
- Sources (official):
  - https://vercel.com/docs/rest-api (endpoint index)
  - https://vercel.com/docs/rest-api/deployments/create-a-new-deployment
  - https://vercel.com/docs/rest-api/deployments/list-deployments
  - https://vercel.com/docs/rest-api/deployments/get-a-deployment-by-id-or-url
  - https://vercel.com/docs/rest-api/projects/point-production-traffic-to-a-given-deployment
  - https://vercel.com/docs/rest-api/projects/point-production-traffic-to-a-previous-production-deployment-by-id
  - https://vercel.com/docs/rest-api/billing/list-focus-billing-charges
  - https://vercel.com/docs/rest-api/errors
  - https://vercel.com/docs/limits (rate limits)
  - https://vercel.com/docs/deploy-hooks
  - https://vercel.com/docs/cli/promote, /docs/cli/rollback, /docs/cli/list, /docs/cli/project, /docs/cli/teams, /docs/cli/global-options
  - Machine-readable spec: https://vercel.com/openapi.json

## Version corrections against the brief

- **List deployments is `GET /v7/deployments`**, not `/v6`. The docs index lists only `/v7`. Code must use `/v7`.
- Rollback has its **own endpoint** (`POST /v1/projects/{projectId}/rollback/{deploymentId}`), separate from promote (`POST /v10/...`).

## Authentication

- HTTP bearer: `Authorization: Bearer <token>`. Token from the account tokens page (CLI docs call it an authorization token; example prefix `vcp_`).
- Team scoping on every endpoint below: query parameter `teamId` (string, team ID) **or** `slug` (string, team slug). Omit both only for a personal account.
- CLI: `--token`/`-t` flag or `VERCEL_TOKEN` env var (flag wins). Docs recommend `VERCEL_TOKEN` in CI so the token is not visible in process lists.

## Error format (all endpoints)

```json
{ "error": { "code": "forbidden", "message": "Not authorized" } }
```

Generic codes documented: `forbidden`, `rate_limited`, `bad_request`, `internal_server_error`, `not_found`, `method_unknown`. Deployment codes: `missing_files`, `no_files`, `env_too_many_keys`, `env_key_invalid_characters`, `env_key_invalid_length`, `env_value_invalid_length`, `env_value_invalid_type*`, `env_secret_forbidden`, `env_secret_missing`.

Rate limited body (quoted):

```json
{
  "error": {
    "code": "rate_limited",
    "message": "The rate limit of 6 exceeded for 'api-www-user-update-username'. Try again in 7 days",
    "limit": { "remaining": 0, "reset": 1571432075, "resetMs": 1571432075563, "total": 6 }
  }
}
```

Rate limits are per endpoint; hitting one does not block other endpoints.

## Rate limits relevant here (from /docs/limits)

| Limit name | Limit | Window (s) | Scope |
|---|---|---|---|
| `api-deployments-get` (retrieval) | 500 | 60 | user |
| `api-deployments-get-enterprise` | 2000 | 60 | user |
| `api-deployments-free-per-day` | 100 | 86400 | owner |
| `api-deployments-paid-per-day` (Pro) | 6000 | 86400 | owner |
| `api-deployments-free-per-hour` | 100 | 3600 | owner |
| `api-deployments-paid-per-hour` (Pro) | 450 | 3600 | owner |
| `api-deployments-flood` (Free) | 60 | 300 | owner |
| `api-deployments-flood-pro` | 120 | 300 | owner |
| `api-deploy-hook-trigger` | 60 | 3600 | owner (docs text: per project, across all hooks) |
| `api-teams-get` | 600 | 60 | user |

Concurrent builds: Hobby 1. No specific limit is listed for promote, rollback, project list or billing charges.

---

## (a) Create a production deployment of a Git commit

`POST /v13/deployments`

Query: `teamId` string, `slug` string, `forceNew` enum `0|1` (set `1` to bypass deduplication), `skipAutoDetectionConfirmation` enum `0|1` (set `1` to suppress the 400 framework-mismatch confirmation in automated pipelines).

Body (`application/json`), fields we use:

| Field | Type | Notes |
|---|---|---|
| `name` | string, **required** | Project name used in the deployment URL. |
| `project` | string | Target project identifier; overrides `name` when given. |
| `target` | string | `production`, `staging`, a custom environment id, or omitted (= preview). |
| `gitSource` | object | Cannot be combined with `files`. See variants. |
| `meta` | object of string to string (each value max 65536 chars) | Arbitrary key/value metadata. |
| `deploymentId` | string | Redeploy an existing deployment (inherits settings). |
| `withLatestCommit` | boolean | With `deploymentId`: drops the old sha so the latest commit is used. |
| `projectSettings` | object | Required only for the first deployment of a project. |

`gitSource` variants for GitHub (from the schema `anyOf`):

```jsonc
// by repo id: required type, ref, repoId; sha optional
{ "type": "github", "repoId": "123456789", "ref": "main", "sha": "<40-hex>" }
// by org/repo: required type, ref, org, repo; sha optional
{ "type": "github", "org": "acme", "repo": "web", "ref": "main", "sha": "<40-hex>" }
```

`type` may also be `github-limited` with the same two shapes; a `vercel` variant needs `type`, `sha`, `repoId` (stable Vercel Git repository id). `ref` is required for the GitHub shapes; to pin an exact commit, send `sha` too.

Documented example request body (trimmed):

```json
{
  "gitSource": { "type": "github", "repoId": "123456789", "sha": "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8s9t0" },
  "name": "my-instant-deployment",
  "project": "my-deployment-project",
  "target": "production"
}
```

Note: the docs example omits `ref`, although the schema marks `ref` required for `type: github`. Always send `ref`.

Response 200: the deployment object. State flow is `QUEUED` → `INITIALIZING` → `BUILDING` → `READY` or `ERROR`; poll `readyState`. Documented example (quoted, trimmed):

```json
{
  "alias": [],
  "aliasAssigned": "false",
  "aliasError": { "code": "string", "message": "string" },
  "errorCode": "string",
  "errorMessage": "string",
  "id": "dpl_89qyp1cskzkLrVicDaZoDbjyHuDJ",
  "readyState": "READY",
  "target": "null"
}
```

Full (owner) response required fields include: `id`, `url`, `name`, `projectId`, `readyState`, `meta` (object of strings), `createdAt`, `buildingAt`, `inspectorUrl`, `creator`, `ownerId`, `plan`, `regions`, `status`, `type` (`LAMBDAS`), `version` (2). Optional: `alias` (string[]), `aliasAssigned` (boolean), `aliasError`, `errorCode`, `errorMessage`, `gitSource`, `target` (`production` | `staging` | `null` = preview), `team` {`id`,`name`,`slug`}, `readySubstate`.

`readyState` enum here: `BLOCKED`, `BUILDING`, `CANCELED`, `ERROR`, `INITIALIZING`, `QUEUED`, `READY`.

Errors: 400 (invalid body; also framework-mismatch confirmation), 401, 402 (payment method needs updating), 403, 404, 409 (project being transferred), 410, 426, 429, 500, 503.

## (b) List a project's deployments

`GET /v7/deployments`

Query (all optional):

| Param | Type | Notes |
|---|---|---|
| `projectId` | string | Project ID **or name**. |
| `projectIds` | array | Cannot be used with `projectId`. |
| `target` | string | Environment, e.g. `production`. |
| `state` | string | `BUILDING`, `ERROR`, `INITIALIZING`, `QUEUED`, `READY`, `CANCELED`, `BLOCKED` |
| `limit` | number | Max items per request. |
| `sha` | string | **Filter by commit SHA.** Use this to find the deployment of a commit. |
| `branch` | string | Branch name. |
| `since` / `until` | number | JS timestamps (ms), created after/before. |
| `from` / `to` | number | Date timestamps, created after/before (default now). |
| `rollbackCandidate` | boolean | Only rollback candidates. |
| `app`, `users` | string | Name / creator filters. |
| `teamId`, `slug` | string | Team scope. |

Finding a deployment by commit: prefer `sha=<commit>`. The SHA is also in `meta.githubCommitSha` (the CLI docs use `vercel list --meta githubCommitSha=<sha>`), and `GET /v13/deployments/{id}` returns the meta values.

Response 200 (quoted, trimmed):

```json
{
  "deployments": [
    {
      "uid": "dpl_2euZBFqxYdDMDG1jTrHFnNZ2eUVa",
      "name": "docs",
      "url": "docs-9jaeg38me.vercel.app",
      "created": "1609492210000",
      "createdAt": "123",
      "buildingAt": "1609492210000",
      "ready": "1609492210000",
      "state": "READY",
      "readyState": "BLOCKED",
      "readySubstate": "PROMOTED",
      "target": "production",
      "projectId": "example_id",
      "meta": "value",
      "source": "cli",
      "isRollbackCandidate": "false",
      "errorCode": "BUILD_FAILED",
      "errorMessage": "...",
      "inspectorUrl": "https://vercel.com/acme/nextjs/J1hXN00qjUeoYfpEEf7dnDtpSiVq",
      "type": "LAMBDAS"
    }
  ],
  "pagination": { "count": "20", "next": "1540095775951", "prev": "1540095775951" }
}
```

Types per schema (the example quotes numbers as strings; the schema types are authoritative): `uid` string (the id is `uid` here, not `id`), `created`/`createdAt`/`buildingAt`/`ready` number (ms), `readyState`/`state` enum `BLOCKED|BUILDING|CANCELED|DELETED|ERROR|INITIALIZING|QUEUED|READY`, `readySubstate` enum `STAGED|ROLLING|PROMOTED`, `target` `production|staging|null`, `meta` object, `isRollbackCandidate` boolean|null, `url` string (null while the upload is incomplete), `source` enum incl. `git`, `git-deploy-hook`, `api-trigger-git-deploy`, `cli`, `redeploy`. Required per item: `created`, `createdAt`, `creator`, `inspectorUrl`, `name`, `projectId`, `readyState`, `type`, `uid`, `url`.

Pagination: `pagination.count` (number in page), `pagination.next` / `prev` (number timestamp or null). Request the next page by passing `pagination.next` as `until` (the schema says "Timestamp that must be used to request the next page"; see uncertain list).

Errors: 400, 401, 403, 404, 410, 422.

## (c) Get one deployment

`GET /v13/deployments/{idOrUrl}`. Path `idOrUrl` is the deployment `id` or its hostname (`url`).

Query: `withGitRepoInfo` string (`"true"` adds the `gitSource` object with commit SHA, branch and repository metadata; default false), `teamId`, `slug`.

Response: same deployment object shape as (a). Callers who are not the owner get a reduced public view. Documented example is the same reduced JSON quoted in (a).

`readyState`: `BLOCKED`, `BUILDING`, `CANCELED`, `ERROR`, `INITIALIZING`, `QUEUED`, `READY`.
`readySubstate` (only when `READY`): `STAGED` (never served production traffic), `ROLLING` (traffic being moved gradually), `PROMOTED` (has served production traffic).
Terminal states for polling: `READY`, `ERROR`, `CANCELED` (and `BLOCKED` until unblocked).

Errors: 400, 401, 403, 404 ("The deployment was not found"), 410, 429.

## (d) Promote and roll back

### Promote

`POST /v10/projects/{projectId}/promote/{deploymentId}`; query `teamId`, `slug`; no body.
Does **not** rebuild; to rebuild, create a deployment instead.
Responses: 201, 202 (no body documented for either), errors 400, 401, 403, 404, 409, 410, 422.
Progress of the alias switch: `GET /v1/projects/{projectId}/promote/aliases` (listed in the index; response not read for this spec).

### Roll back

`POST /v1/projects/{projectId}/rollback/{deploymentId}`; `deploymentId` is the deployment to roll back **to**. Query: `description` string (reason), `teamId`, `slug`.
Responses: 201 (no body documented), errors 400, 401, 402, 403, 404, 409, 410, 422.
Plan limit (CLI docs): Hobby can only roll back to the previous production deployment; otherwise the error says `To rollback further than the previous production deployment, upgrade to pro.`
After a rollback, production domains stop auto-assigning to new deploys; promoting a deployment re-enables auto-assignment ("undo a rollback").

### CLI equivalents

```bash
vercel promote <deployment-id-or-url> [--timeout 3m] [--yes] --scope <team> --non-interactive
vercel promote status [project] [--timeout 30s]
vercel rollback [deployment-id-or-url] [--timeout 3m] --scope <team> --non-interactive
vercel rollback status [project] [--timeout 30s]
```

- `--timeout` default `3m`; `0` exits right after the request. A timeout does not cancel the promotion or rollback.
- Promoting a Preview-built deployment asks for confirmation (skip with `--yes`) and creates a **new** production deployment; `--timeout` has no effect then (use `vercel inspect <url> --wait`).
- Exit codes: 0 success, 1 operational failure, 2 usage error.

## (e) Deploy hooks

- Created in Project Settings → Git → Deploy Hooks, for one **branch**. The project must be connected to Git.
- Trigger: `GET` or `POST` to the hook URL, no auth header, no body. URL form: `https://api.vercel.com/v1/integrations/deploy/<projectId>/<hookId>`. The URL is a secret.
- It builds the branch configured for the hook (its latest commit). It cannot target a specific SHA.
- Optional query `?buildCache=false` disables the build cache.
- Response (quoted): it is a **job**, not a deployment id:

```json
{ "job": { "id": "okzCd50AIap1O31g0gne", "state": "PENDING", "createdAt": 1662825789999 } }
```

- To find the resulting deployment, list deployments (`source` = `git-deploy-hook`, or filter by `sha`/`branch`).
- Repeat requests for the same version cancel earlier deployments from the same hook.
- Limits: 5 hooks per project (Hobby/Pro), 10 (Enterprise); 60 triggers per hour per project across all hooks.
- Hooks do not fire if `vercel.json` has `github.enabled = false`.

## (f) CLI listing in non-interactive mode

```bash
vercel project list [--json] [--limit N(<=100, default 20)] [--next <cursor>] [-q <substr>] --scope <team-slug-or-id> --non-interactive
vercel teams list [--json] [--limit N(<=100, default 20)] [--next <cursor>] --non-interactive
vercel list [project] --json --environment production --meta githubCommitSha=<sha> --status READY --scope <team>
```

- `vercel project ls` / `vercel teams ls`: the documented subcommand name is `list` (`vercel projects` is an alias of `vercel project`). Use `list`.
- `--scope`/`-S` takes a team slug or ID and runs that one command against the team without switching. In non-interactive mode, pass `--scope` explicitly whenever the target is not the linked project's team.
- `--non-interactive` turns off prompts; it is the default when the CLI detects it is running under an agent.
- Project selection precedence: `--project` > `VERCEL_PROJECT_ID` (needs `VERCEL_ORG_ID` too) > `.vercel/project.json`.
- JSON shape: `--json` is documented for both list commands, but **no output schema is documented** for `project list` or `teams list`. For `vercel list --json`, only `pagination.next` (the cursor for `--next`) is documented. Code that needs stable fields should call the REST API (`GET /v10/projects`, `GET /v2/teams`) instead of parsing CLI JSON.

## (g) Usage and billing export

`GET /v1/billing/charges` returns FOCUS v1.3 charge rows as **JSONL** (`Content-Type: application/jsonl`, one JSON object per line). Gzip is used when `Accept-Encoding: gzip` is sent.

Query: `from` (required, ISO 8601 UTC, inclusive), `to` (required, ISO 8601 UTC, exclusive), `teamId` or `slug`, or `orgId` (not with team; needs OrgAdmin/OrgViewer). Granularity 1 day; max range 1 year. Roles allowed: Owner, Member, Developer, Security, Billing, Enterprise Viewer.

Row (quoted, trimmed):

```json
{
  "BilledCost": "123", "BillingCurrency": "USD", "ChargeCategory": "Adjustment",
  "ChargePeriodStart": "string", "ChargePeriodEnd": "string",
  "ConsumedQuantity": "1", "ConsumedUnit": "units", "EffectiveCost": "123",
  "ServiceName": "Example Name", "ServiceCategory": "AI and Machine Learning",
  "SkuId": "example_id", "SubAccountId": "example_id", "SubAccountName": "Example Name",
  "Tags": "value", "x_CostAttribution": "calibrated_estimate"
}
```

Schema types: `BilledCost`, `EffectiveCost`, `ConsumedQuantity`, `PricingQuantity` number; `BillingCurrency` `USD`; `ChargeCategory` `Adjustment|Credit|Purchase|Tax|Usage`; `ChargePeriodStart/End` ISO strings; `Tags` object of strings (includes Vercel ProjectId and ProjectName); `SubAccountId` = team id. Errors: 400, 401, 403, 404, 410, 500, 503. No pagination (streamed).

## Not documented / uncertain

- Pagination of `/v7/deployments`: the docs say `pagination.next` is "the timestamp to request the next page" but do not name the query parameter. Passing it as `until` is the usual pattern but is not stated on the page; verify against a live response.
- `meta.githubCommitSha` is used in the CLI docs examples but is not defined as a reserved key in the REST schema (`meta` is a free-form object). Prefer the `sha` query filter.
- Whether `/v6/deployments` still answers is not documented (index lists only `/v7`).
- Promote returns 201 or 202 with no body or difference documented; treat both as accepted and poll the deployment / `promote/aliases`.
- The response example values are strings even where the schema says number or boolean (for example `"aliasAssigned": "false"`). Parse by schema type and tolerate both.
- JSON output shapes of `vercel project list --json` and `vercel teams list --json` are not documented.
- No billing-charges rate limit is listed.
