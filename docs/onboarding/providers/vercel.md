# Vercel REST API spec (onboarding subset)

Read from Vercel's official docs and OpenAPI on **2026-11-11** (docs pages show `last_updated: 2026-11-11`). Docs only; no Vercel API was called.

Sources:
- OpenAPI (machine-readable, every endpoint): https://openapi.vercel.sh/ (linked from the docs as https://vercel.com/openapi.json)
- Endpoint pages under https://vercel.com/docs/rest-api/ : `projects/find-a-project-by-id-or-name`, `projects/create-a-new-project`, `projects/create-one-or-more-environment-variables`, `projects/add-a-domain-to-a-project`, `projects/get-a-project-domain`, `projects/verify-project-domain`, `domains/get-a-domain-s-configuration`, `certs/get-certs`, `certs/get-cert-by-id`, `environment/lists-all-shared-environment-variables-for-a-team`, `environment/create-one-or-more-shared-environment-variables`, `environment/updates-one-or-more-shared-environment-variables`, `environment/disconnects-a-shared-environment-variable-for-a-given-project`
- Getting started (auth and teamId): https://vercel.com/docs/rest-api/getting-started
- Access tokens: https://vercel.com/docs/accounts/access-tokens
- Errors: https://vercel.com/docs/rest-api/errors
- Rate limits: https://vercel.com/docs/limits#rate-limits
- CLI: https://vercel.com/docs/cli/api

Fixture caveat: the docs' examples are **generated from the schema**, with placeholder values that are often typed as strings (for example `"verified": "false"`, `"createdAt": "123"`, `"teamId=string"`). The real types are the ones in the field tables below. Fixtures should keep the documented shape and use the documented types.

## General

| Item | Value |
|---|---|
| Base URL | `https://api.vercel.com`. The version is per endpoint, in the path (`/v9/...`, `/v11/...`). OpenAPI `info.version` is `0.0.1`. |
| Auth | `Authorization: Bearer <token>` (OAuth2 is also listed) |
| Team targeting | Query `teamId` (or `slug`) on every endpoint. A Full Account token targets the default team unless you pass one. Team- and Project-scoped tokens: omit both, because the team is inferred from the token. A Project-scoped token is denied team-level resources, including team shared env (`/v1/env`). |
| Pagination | Response `pagination: { count, next, prev }`, where `next` and `prev` are timestamps for the next or previous page. Query parameters for paging on the endpoints below: NOT DOCUMENTED |
| Rate-limit headers | NOT DOCUMENTED on the current pages. A 429 body carries `error.limit.{remaining, reset, resetMs, total}`. |

## Endpoints

### GET /v9/projects/{idOrName} (`getProject`)

Path `idOrName` (project id or name). Query `teamId`, `slug`. `200` returns the project object. Its required fields are `accountId`, `alias[]`, `defaultResourceConfig`, `deploymentExpiration`, `directoryListing`, `id`, `name`, `nodeVersion`, `resourceConfig`. Useful optional fields: `framework`, `link` (git link), `env[]`, `targets`, `latestDeployments[]`, `rootDirectory`, `buildCommand`, `outputDirectory`, `createdAt`, `updatedAt`, `paused`, `ssoProtection`. Errors: `400`, `401`, `403`, `404` (not found), `410`.

Documented example (response is 949 lines; excerpt):

```bash
curl -X GET 'https://api.vercel.com/v9/projects/idOrName?teamId=string&slug=string' \
  -H 'Authorization: Bearer YOUR_ACCESS_TOKEN' \
  -H 'Content-Type: application/json'
```

```json
{
  "accountId": "example_id",
  "alias": [ { "configuredBy": "A", "configuredChangedAt": "123", "createdAt": "123", "deployment": { "...": "..." } } ]
}
```

### POST /v11/projects (`createProject`)

Query `teamId`, `slug`. Body, with only `name` required:

| Field | Type | Notes |
|---|---|---|
| `name`* | string | The desired project name |
| `framework` | enum or null | e.g. `nextjs`, `vite`, `create-react-app`, ... `null` means no framework |
| `gitRepository` | `{ repo*: string, type*: github\|github-limited\|gitlab\|bitbucket\|vercel\|cursor-origin }` | `repo` like `"vercel/next.js"`. Pushes to it deploy. |
| `environmentVariables` | `[{ key*, value*, target*: production\|preview\|development or an array of them, type: system\|encrypted\|plain\|sensitive, gitBranch }]` | |
| `buildCommand`, `devCommand`, `installCommand`, `outputDirectory`, `rootDirectory`, `commandForIgnoringBuildStep` | string | `null` means auto-detect |
| `serverlessFunctionRegion` | string | |
| `resourceConfig` | object | Includes `functionDefaultRegions: string[]` (e.g. `bom1`), `fluid`, `buildMachineType`, ... |
| `ssoProtection` | `{ deploymentType*: all\|preview\|prod_deployment_urls_and_all_previews\|all_except_custom_domains }` | |
| `skipGitConnectDuringLink`, `previewDeploymentsDisabled`, `enableAffectedProjectsDeployments`, `serverlessFunctionZeroConfigFailover` | boolean | |
| others | | `enablePreviewFeedback`, `enableProductionFeedback`, `expiration{timeframe}`, `previewDeploymentSuffix`, `sandbox`, `oidcTokenConfig`, `publicSource` (deprecated, ignored) |

`200`: the project object (same shape as GET). Errors: `400` (invalid body or query, env validation failed, Bitbucket/GitLab webhook failed), `401`, `402` (payment missing, or the region limit), `403`, `404`, **`409` "A project with the provided name already exists."**, `410`, `428`, `429`, `500`.

Documented example (excerpt of the generated body; the response is the project object):

```bash
curl -X POST 'https://api.vercel.com/v11/projects?teamId=string&slug=string' \
  -H 'Authorization: Bearer YOUR_ACCESS_TOKEN' \
  -H 'Content-Type: application/json' \
  -d "{
    \"framework\": \"null\",
    \"gitRepository\": {
      \"repo\": \"string\",
      \"type\": \"github\"
    },
    \"name\": \"a-project-name\"
  }"
```

### POST /v10/projects/{idOrName}/env?upsert=true (`createProjectEnv`)

Query `upsert` (string): "Allow override of environment variable if it already exists". With `upsert=true`, an existing variable gets its value updated instead of a new one being created. Also `teamId`, `slug`.

Body: **one object or an array** of `{ key*: string, value*: string, type*: system|encrypted|plain|sensitive, target: (production|preview|development)[], gitBranch: string ≤250 (requires target preview), comment: string ≤500, customEnvironmentIds: string[] }`. Either `target` or `customEnvironmentIds` is required.

`201`: `{ created: EnvVar | EnvVar[], failed*: [{ error: { code, message, key, envVarId, envVarKey, action, link, project, target, gitBranch, value } }] }`. An EnvVar has `id`, `key`*, `value`*, `type`*, `target`, `gitBranch`, `comment`, `customEnvironmentIds`, `createdAt`, `updatedAt`, `createdBy`, `updatedBy`, `decrypted`, `configurationId`, `system`, ... Errors: `400`, `401`, `402`, `403` (includes "cannot be created because it already exists" when not upserting), `404`, `409`, `410`, `429`, `500`. **Check `failed[]` even on 201.**

Documented example:

```bash
curl -X POST 'https://api.vercel.com/v10/projects/idOrName/env?upsert=string&teamId=string&slug=string' \
  -H 'Authorization: Bearer YOUR_ACCESS_TOKEN' \
  -H 'Content-Type: application/json' \
  -d "{
    \"key\": \"API_URL\",
    \"value\": \"https://api.vercel.com\",
    \"type\": \"plain\",
    \"target\": [],
    \"gitBranch\": \"feature-1\",
    \"comment\": \"database connection string for production\",
    \"customEnvironmentIds\": []
  }"
```

```json
{
  "created": { "id": "icfg_1234567890", "key": "string", "value": "string", "type": "encrypted", "target": [], "gitBranch": "string", "comment": "string", "createdAt": "123", "updatedAt": "123", "decrypted": "false", "system": "false" },
  "failed": [ { "error": { "code": "string", "message": "string", "key": "string", "envVarId": "example_id" } } ]
}
```

(The response is abridged from the documented 50-line example. Only fields are removed; no values were changed.)

### POST /v10/projects/{idOrName}/domains (`addProjectDomain`)

Body: `name`* (string, the domain), `gitBranch`, `customEnvironmentId`, `redirect` (string), `redirectStatusCode` (301|302|307|308|null). `200`: ProjectDomain (below). If the domain is not yet verified for this project, the response has `verified: false` and the `verification` challenges. Errors: `400` (invalid, or domain not valid), `401`, `402`, `403` (no access to the domain), `404`, **`409`** (already assigned to another Vercel project, or to a project on this account), `410`, `429`.

**ProjectDomain:** `name`*, `apexName`*, `projectId`*, `verified`* (boolean; when `false` the domain is not used as an alias), `verification`: `[{ type*, domain*, value*, reason* }]` (complete one of them), `redirect`, `redirectStatusCode`, `gitBranch`, `customEnvironmentId`, `createdAt`, `updatedAt` (numbers).

Documented example:

```bash
curl -X POST 'https://api.vercel.com/v10/projects/idOrName/domains?teamId=string&slug=string' \
  -H 'Authorization: Bearer YOUR_ACCESS_TOKEN' \
  -H 'Content-Type: application/json' \
  -d "{
    \"name\": \"www.example.com\",
    \"gitBranch\": \"null\",
    \"customEnvironmentId\": \"example_id\",
    \"redirect\": \"foobar.com\",
    \"redirectStatusCode\": \"307\"
  }"
```

```json
{
  "apexName": "Example Name",
  "createdAt": "123",
  "customEnvironmentId": "example_id",
  "gitBranch": "string",
  "name": "Example Name",
  "projectId": "example_id",
  "redirect": "string",
  "redirectStatusCode": "301",
  "updatedAt": "123",
  "verification": [
    {
      "domain": "string",
      "reason": "Customer requested refund",
      "type": "string",
      "value": "string"
    }
  ],
  "verified": "false"
}
```

### GET /v9/projects/{idOrName}/domains/{domain} (`getProjectDomain`)

`200`: ProjectDomain (`verified`, `verification[]` as above). Errors `400`, `401`, `403`, `404`, `410`. The documented example is the same body as add-domain:

```bash
curl -X GET 'https://api.vercel.com/v9/projects/idOrName/domains/domain?teamId=string&slug=string' \
  -H 'Authorization: Bearer YOUR_ACCESS_TOKEN' \
  -H 'Content-Type: application/json'
```

Related: `POST /v9/projects/{idOrName}/domains/{domain}/verify` (`verifyProjectDomain`) re-checks the challenge. `200` means "verified successfully" or "Domain is already verified" and returns a ProjectDomain without `verification`. `400` covers "existing TXT record on the domain verifying it for another project".

### GET /v6/domains/{domain}/config (`getDomainConfig`)

Query: `projectIdOrName` (use it when the domain is not yet on a project), `strict` (`true`/`false`: only the nameservers assigned directly to the domain), `teamId`, `slug`. `200`:

| Field | Type | Meaning |
|---|---|---|
| `misconfigured`* | boolean | "Whether or not the domain is configured AND we can automatically generate a TLS certificate." |
| `configuredBy`* | `A`\|`CNAME`\|`http`\|`dns-01`\|null | CNAME to Vercel; A record to Vercel; resolving to Vercel, possibly behind a proxy; not resolving but dns-01 is enabled; `null` not resolving to Vercel |
| `acceptedChallenges`* | (`dns-01`\|`http-01`)[] | Challenge types usable for issuing certs |
| `recommendedCNAME`* | `[{rank, value: string}]` | rank 1 is preferred |
| `recommendedIPv4`* | `[{rank, value: string[]}]` | rank 1 is preferred. One IP is enough. |

Errors `400`, `401`, `403`, `410`. Documented example:

```bash
curl -X GET 'https://api.vercel.com/v6/domains/domain/config?projectIdOrName=string&strict=value&teamId=string&slug=string' \
  -H 'Authorization: Bearer YOUR_ACCESS_TOKEN' \
  -H 'Content-Type: application/json'
```

```json
{
  "acceptedChallenges": [],
  "configuredBy": "A",
  "recommendedCNAME": [
    {
      "rank": "123",
      "value": "string"
    }
  ],
  "recommendedIPv4": [
    {
      "rank": "123",
      "value": []
    }
  ],
  "misconfigured": "false"
}
```

### Certificates: GET /v8/certs and GET /v8/certs/{id}

- `GET /v8/certs` (`listCerts`, "Get certs"): query `teamId`, `slug` only. `200`: `{ certs*: [{ id*, cns*: string[], autoRenew*: boolean, createdAt*: number, expiresAt*: number }], pagination* }`.
- `GET /v8/certs/{id}` ("Get cert by id"): `200`: `{ id, cns, autoRenew, createdAt, expiresAt }`. `404` if not found.
- **Telling a cert is issued for a project domain:** the docs have no per-domain or per-project cert lookup, no domain filter on `/v8/certs`, and no cert field on ProjectDomain. Approach from the documented fields: (1) `getDomainConfig.misconfigured === false` (configured and a cert can be generated automatically), and (2) a `certs[]` entry whose `cns` contains the domain and whose `expiresAt` is in the future. What issuance-in-progress looks like: NOT DOCUMENTED. (`POST /v8/certs` "Issue a new cert" exists; not used here.)

```bash
curl -X GET 'https://api.vercel.com/v8/certs?teamId=string&slug=string' \
  -H 'Authorization: Bearer YOUR_ACCESS_TOKEN' \
  -H 'Content-Type: application/json'
```

```json
{
  "certs": [
    {
      "autoRenew": "false",
      "cns": [],
      "createdAt": "123",
      "expiresAt": "123",
      "id": "icfg_1234567890"
    }
  ],
  "pagination": {
    "count": "20",
    "next": "1540095775951",
    "prev": "1540095775951"
  }
}
```

## Team shared environment variables

**SharedEnvVar item:** `id`* (`env_...`), `key`*, `value`, `type` (`encrypted`|`plain`|`sensitive`|`system`), `target` (development|preview|production)[], **`projectId: string[]`** (the projects it is linked to), `ownerId` (team), `decrypted`*, `created`* (ISO string), `createdAt`, `updatedAt`, `createdBy`, `updatedBy`, `deletedAt`, `deletedBy`, `comment`, `applyToAllCustomEnvironments`, `customEnvironmentIds[]`, `lastEditedByDisplayName`, `lastEditedByPrincipal`, `securityIssues`* (list only: `flags-secret-needs-split`|`readable-secret`). (`*` marks required in the list response.)

### GET /v1/env (`listSharedEnvVariable`)

Query: `search`, `projectId` (the variables linked to this project), `ids` (comma-separated), `exclude_ids` / `exclude-ids`, `exclude_projectId` / `exclude-projectId`, `teamId`, `slug`. `200`: `{ data*: SharedEnvVar[], pagination* }`. Whether `value` is decrypted in the list: NOT DOCUMENTED (`decrypted` flag). `GET /v1/env/{id}` "Retrieve the decrypted value". Errors `400`, `401`, `403`, `404`, `410`.

```bash
curl -X GET 'https://api.vercel.com/v1/env?search=string&projectId=string&ids=string&exclude_ids=string&exclude-ids=string&exclude_projectId=string&exclude-projectId=string&teamId=string&slug=string' \
  -H 'Authorization: Bearer YOUR_ACCESS_TOKEN' \
  -H 'Content-Type: application/json'
```

```json
{
  "data": [
    {
      "applyToAllCustomEnvironments": "false",
      "comment": "string",
      "created": "2021-02-10T13:11:49.180Z",
      "createdAt": "1609492210000",
      "createdBy": "2qDDuGFTWXBLDNnqZfWPDp1A",
      "customEnvironmentIds": [],
      "decrypted": "false",
      "id": "env_XCG7t7AIHuO2SBA8667zNUiM",
      "key": "my-api-key",
      "ownerId": "team_LLHUOMOoDlqOp8wPE4kFo9pE",
      "projectId": [],
      "securityIssues": [],
      "target": [],
      "type": "encrypted",
      "updatedAt": "1609492210000",
      "updatedBy": "2qDDuGFTWXBLDNnqZfWPDp1A",
      "value": "string"
    }
  ],
  "pagination": { "count": "20", "next": "1540095775951", "prev": "1540095775951" }
}
```

(Abridged: `deletedAt`, `deletedBy`, `lastEditedBy*` removed.)

### POST /v1/env (`createSharedEnvVariable`)

**The body is not flat.** It is `{ evs*: [{ key*, value*, comment (≤500) }] (1-50 items), type: encrypted|sensitive, target: (production|preview|development)[], projectId: string[] (deprecated in the OpenAPI but documented as "Associate a Shared Environment Variable to projects") }`. One of `target`, `applyToAllCustomEnvironments` or `customEnvironmentIds` is required. `type`, `target` and `projectId` apply to every entry in `evs`. `201`: `{ created*: SharedEnvVar[], failed*: [{error}] }`. Errors `400`, `401`, `402`, `403`, `404`, `410`.

```bash
curl -X POST 'https://api.vercel.com/v1/env?teamId=string&slug=string' \
  -H 'Authorization: Bearer YOUR_ACCESS_TOKEN' \
  -H 'Content-Type: application/json' \
  -d "{
    \"evs\": [
      {
        \"key\": \"API_URL\",
        \"value\": \"https://api.vercel.com\",
        \"comment\": \"database connection string for production\"
      }
    ],
    \"type\": \"encrypted\",
    \"target\": [],
    \"projectId\": []
  }"
```

Response: `{"created": [ <SharedEnvVar as in the list example, without securityIssues> ], "failed": [ {"error": {"code": "string", "message": "string", "key": "string", "envVarId": "example_id"}} ]}`.

### PATCH /v1/env (`updateSharedEnvVariable`): there is **no `PATCH /v1/env/{id}`**

Body: `{ updates*: { "<env id>": { key, value, target[], type: encrypted|sensitive, comment, projectId: string[] (full list), projectIdUpdates: { link: string[], unlink: string[] } } } }`. The keys are variable **IDs**, not key names. `projectIdUpdates` changes the links incrementally. `200`: `{ updated*: SharedEnvVar[], failed*: [{error}] }`. The OpenAPI's documented example body:

```json
{
  "updates": {
    "env_2WjyKQmM8ZnGcJsPWMrHRHrE": {
      "key": "API_URL",
      "value": "https://api.vercel.com",
      "target": ["production", "preview"],
      "projectIdUpdates": { "link": ["prj_2WjyKQmM8ZnGcJsPWMrHRHrE"] }
    }
  }
}
```

(The docs page's generated cURL shows `"updates": "[object Object]"`, a generator bug. Use the schema example above.)

Single-project unlink: `PATCH /v1/env/{id}/unlink/{projectId}` (no body). `200` `{ "id": "icfg_1234567890" }`. Bulk delete: `DELETE /v1/env` with body `{ ids*: string[] (1-50) }`.

## Error codes

Body: `{ "error": { "code": "...", "message": "..." } }`. Codes from the errors page that matter here: `forbidden` (403, missing or invalid token), `rate_limited` (with `limit.{remaining, reset, resetMs, total}`), `bad_request`, `internal_server_error`, `not_found`, `method_unknown`, `env_too_many_keys`, `env_key_invalid_characters`, `env_key_invalid_length`, `env_value_invalid_length`, `env_value_invalid_type`, `env_secret_forbidden`, plus domain codes (domain forbidden, not found, already exists, invalid name, custom domain needs plan upgrade). From the getting-started page: `401` when no team is given and the account has no default team; `403` for no, invalid or expired token or a token without permission; `429` platform rate limit.

## Rate limits (per name; Duration in seconds; Scope)

| Name | Limit / window | Scope |
|---|---|---|
| `api-projects-domains-get` | 500 / 60 | user |
| `api-projects-domains-post` (create, update or remove project domain) | 100 / 60 | owner |
| `api-projects-domains-verify` | 100 / 60 | user |
| `api-projects-environment-variable-post` | 120 / 60 | owner |
| `api-projects-environment-variable-patch` | 120 / 60 | owner |
| `api-projects-environment-variable-get` | 500 / 60 | owner |
| `api-domains-get-config` | 500 / 60 | user |
| `now-cert-generator-get` (certificate retrieval) | 500 / 60 | user |
| Project create / get, shared env `/v1/env` | NOT DOCUMENTED as separate rows |

Limits are per endpoint, so other endpoints keep working after one returns `429`.

## `vercel api` CLI (documented)

`vercel api [endpoint]` sends authenticated requests to `https://api.vercel.com` using the CLI session. With no endpoint it starts interactive mode. Options: `-X/--method` (defaults to GET, or POST when a body is given), `-F/--field key=value` (typed; `@file` reads a file), `-f/--raw-field` (string), `-H/--header`, `--input <file|->`, `--paginate`, `-i/--include` (headers), `--silent` (exit code only), `--verbose`, `--raw`, `--refresh` (OpenAPI cache), `--generate=curl`, `--dangerously-skip-permissions` (DELETE confirmation; DELETE fails in CI without it), `--scope <team>`, and a `list` subcommand. Documented examples: `vercel api /v9/projects --scope my-team`, `vercel api /v10/projects -X POST -F name=my-project -F framework=nextjs`, `vercel api /v10/projects -X POST --input config.json`.

## Create a deployment from the connected GitHub repository (added 2026-11-11)

Source: https://vercel.com/docs/rest-api/deployments/create-a-new-deployment (read 2026-11-11, page last_updated 2026-11-11).

`POST /v13/deployments?teamId=<team>` — bearer token. Optional query `forceNew` (0|1), `skipAutoDetectionConfirmation` (0|1).

Body (fields used here):
| Field | Type | Notes |
|---|---|---|
| `name` | string, required | project name used in the deployment URL |
| `project` | string | target project id; overrides `name` |
| `target` | string | `production`, `staging`, a custom environment, or omitted (= preview) |
| `gitSource` | object (anyOf) | GitHub by name: `{ type: 'github', org, repo, ref, sha? }` (required type, ref, org, repo); GitHub by id: `{ type: 'github', repoId, ref, sha? }` (required type, ref, repoId). Cannot be combined with `files`. |

Response 200 (fields used): `id` (string, e.g. `dpl_89qyp1cskzkLrVicDaZoDbjyHuDJ`), `readyState` (enum `BLOCKED`, `BUILDING`, `CANCELED`, `ERROR`, `INITIALIZING`, `QUEUED`, `READY`), `alias` (string[]), `aliasAssigned` (boolean), `errorCode`, `errorMessage` (strings).
States progress `QUEUED → INITIALIZING → BUILDING → READY | ERROR`; poll `readyState` (GET `/v13/deployments/{idOrUrl}` returns the same deployment object — NOT re-read on its own page; treat the poll shape as the create response's fields).

Documented example response (types per the table, not the stringly-typed example):
```json
{ "alias": [], "aliasAssigned": false, "id": "dpl_89qyp1cskzkLrVicDaZoDbjyHuDJ", "readyState": "READY", "target": null }
```
Built to the published spec, not observed live.
