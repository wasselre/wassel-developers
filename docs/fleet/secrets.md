# Fleet secrets and the control project

The ignored `.fleet` folder was the laptop's operating copy of company setup values, release records and backup evidence. It was never part of Git. The control project now holds the registry, optional release records and the company values that cannot be fetched again. Company business rows and customer secrets do not move into it.

## What happens to the old laptop copies

| Old item | Action | Replacement or recovery |
| --- | --- | --- |
| Database password | **rotate** | Reset it in Supabase. Fleet scripts use the Supabase Management API token and do not need the old password. |
| `anonKey`, `serviceRoleKey`, `publishableKey`, `secretKey` | **read again** | `ensureKeys` fetches them from Supabase when needed. The control writer drops these keys before storing a company value. |
| Project `ref` | **retype** | Keep it in the company registry, not in a secret. |
| Owner password link | **rotate** | Make a new owner link when asked; an old action link is not an operating record. |
| Client-summary worker secret | **rotate** | Issue a replacement through the normal connection setup when that capability is reviewed. |
| Per-company Anthropic API key | **rotate** | Replace it with the shared `APP_ANTHROPIC_API_KEY`; retire the per-company key. |
| Anthropic workspace id, spend limit and limit timestamp | **read again** | Read the current workspace and limit from the company/provider record and record them again if needed. |
| `wassel-issuer.json` | **retype** | Retype Wassel's issuer details from the commercial registration and VAT certificate; do not recover them from an old laptop copy. |
| Release records | **retype** | Rebuild them from each company's `fleet.releases` and `fleet.applied` rows with `import-registry.mjs --releases`. |
| Backup manifests and restore reports | **retype** | Run the backup/restore exercise again. Old business-row exports stay subject to the deletion rule in the release runbook. |

Secrets needed by automated workflows are GitHub repository secrets. They are not committed to this repository and are not read from `.fleet` by CI.

## Storage modes

| Setting | Meaning |
| --- | --- |
| `FLEET_REGISTRY=file` | Read `fleet/companies.json`. This remains the default without control configuration. |
| `FLEET_REGISTRY=control` | Read and change the registry through `control_private.registry`, `company_upsert` and `company_set_status`. |
| `FLEET_CONTROL_REF` | The control Supabase project ref used by control SQL runners. It never selects control mode by itself. |
| `FLEET_SECRETS=file` | Keep the existing `.fleet/<slug>.json` behavior. This is the default. |
| `FLEET_SECRETS=control` | Explicitly read and write one Vault secret named `company/<slug>`, containing a JSON object. A control write never writes a local secrets file. |
| `FLEET_RELEASES=file` | Keep release records in `.fleet/releases`. This is the default and is not changed by `FLEET_CONTROL_REF`. |
| `FLEET_RELEASES=control` | Explicitly read and save release records through `control_private.release_latest` and `release_save`. |

A failed control registry read may fall back to the JSON file only for status or dry-run, with a loud warning. Real rollout and applied rollback runs set `allowFileFallback: false`. Rollout's `--registry file|control` overrides only the registry choice. Dry runs do not save release records.

## Vault functions

`control/supabase/migrations/20261112000200_control_secrets.sql` adds `control_private.secret_get(p_name text)` and `secret_set(p_name text, p_value text)` over Supabase Vault's `vault.decrypted_secrets`, `vault.create_secret` and `vault.update_secret`. Both are security-definer functions with fixed search paths. Execution is revoked from `PUBLIC`, `anon` and `authenticated`, and granted only to `service_role`; the get function returns decrypted text only to that caller.

The fleet scripts run these functions as plain SQL (`controlRunner` → `runSql`). Edge Functions that use Supabase's Data API (supabase-js) cannot: it serves only the `public` schema and refuses `control_private` with 406. Such a function therefore reads Vault only through a narrow `public` wrapper granted to `service_role` alone. `public.cloud_signup_company_key(p_name)` (control migration `20261128120000`) is the one for the official WhatsApp sign-up exchange: it returns `line_service/<slug>` entries only. The trade-off: whoever holds wd-control's service-role key can now read those keys over HTTPS, which the 406 used to stop. A later hardening is to check the signature inside SQL (pgcrypto `hmac`) and return only true or false, so the key never leaves the database. `fleet-monitor` still calls `control_private` through the Data API, so it would be refused the same way once switched on.

The JavaScript adapter never logs a value. `readCompanySecrets` and `writeCompanySecrets` remain synchronous with exactly the existing file-mode behavior; in control mode they throw and direct the caller to `readCompanySecretsAsync` / `writeCompanySecretsAsync`. The async APIs work in both modes and await control writes. A `secret_set` failure reports only an unconfirmed write with provider detail redacted, so no value fragment reaches its error message. Control writes merge the existing JSON object and drop Supabase-fetchable keys.

Fleet release and worker code uses the async API. `new-company.mjs` and the AI scripts switch to that API in their own streams; their synchronous file-mode callers are intentionally unchanged here. GitHub workflows set `FLEET_SECRETS=control` only when `vars.FLEET_CONTROL_ENABLED == 'true'`.

## Importing

Import the registry first so release-company references have registry rows:

```
node scripts/fleet/import-registry.mjs
node scripts/fleet/import-registry.mjs --apply
node scripts/fleet/import-registry.mjs --releases
node scripts/fleet/import-registry.mjs --releases --apply
```

Both commands are dry-run by default and print the records they would write. Release rebuilding uses only read-only SELECTs through each company's injected SQL runner, merges companies by release id, and writes control records with `stage: 'released'` and `source: 'rebuilt'`. No provider is contacted by unit tests; their runners and Vault are fakes.
