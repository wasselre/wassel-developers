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
| `FLEET_CONTROL_REF` | The control Supabase project ref used by all control SQL runners. If it is set, the registry also defaults to control unless `FLEET_REGISTRY=file` explicitly keeps file mode. |
| `FLEET_SECRETS=file` | Keep the existing `.fleet/<slug>.json` behavior. This is the default. |
| `FLEET_SECRETS=control` | Read and write one Vault secret named `company/<slug>`, containing a JSON object. A control write never writes a local secrets file. |
| `FLEET_RELEASES=file` | Keep release records in `.fleet/releases`. This is the default. |
| `FLEET_RELEASES=control` | Read and save release records through `control_private.release_latest` and `release_save`. |

For one migration release, a failed control registry read may fall back to the JSON file and prints a warning. Callers can disable that fallback when a fallback would hide the wrong source. Rollout's `--registry file|control` overrides only the registry choice. Dry runs do not save release records.

## Vault functions

`control/supabase/migrations/20261112000200_control_secrets.sql` adds `control_private.secret_get(p_name text)` and `secret_set(p_name text, p_value text)` over Supabase Vault's `vault.decrypted_secrets`, `vault.create_secret` and `vault.update_secret`. Both are security-definer functions with fixed search paths. Execution is revoked from `PUBLIC`, `anon` and `authenticated`, and granted only to `service_role`; the get function returns decrypted text only to that caller.

The JavaScript adapter never logs a value. In control mode it merges a write with the existing JSON object and removes Supabase-fetchable keys before storing it. File mode retains the existing file format and merge behavior.

## Importing

Import the registry first so release-company references have registry rows:

```
node scripts/fleet/import-registry.mjs
node scripts/fleet/import-registry.mjs --apply
node scripts/fleet/import-registry.mjs --releases
node scripts/fleet/import-registry.mjs --releases --apply
```

Both commands are dry-run by default and print the records they would write. Release rebuilding uses only read-only SELECTs through each company's injected SQL runner, merges companies by release id, and writes control records with `stage: 'released'` and `source: 'rebuilt'`. No provider is contacted by unit tests; their runners and Vault are fakes.
