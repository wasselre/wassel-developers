# Wassel control project

`wd-control` is the planned Supabase project for operating the company fleet. It is not a client deployment and is not a laptop's release folder. It holds the company registry, release records, health readings, alerts, costs, backup records, offboarding records and account inventory. It holds no client business rows and never holds a client's service key.

The project is **not created yet**. Nothing in this folder connects to Supabase or another provider. The schema and rules are tested locally on PGlite with synthetic companies and fake project refs.

## Layout

- `supabase/migrations/`: the control project's own migration chain.
- `supabase/functions/`: Edge Functions and their shared, pure helpers.
- `app/`: the operator application being added.
- `test/`: local PGlite and unit tests.

The control chain is separate from the company chain. Control migrations live only under `control/supabase/migrations/`; they must never be added to or applied from the repository's top-level `supabase/migrations/` folder.

Each company is read only through its own monitor address, using a read-only token for that company. The monitor returns counts and states, not business rows. Provider calls belong in injected, reviewed adapters; these core files perform no provider calls.

## Operator permissions

Operators are active rows in `fleet_operators`. Their permissions come from `fleet_operator_permissions`, not from a role name or a hard-coded user list. Browser roles cannot select the tables directly; checked security-definer functions provide operator reads, while service functions are executable only by `service_role`.

| Key | English label | Allows |
| --- | --- | --- |
| `fleet.view` | See the fleet | Company overview and open alerts |
| `fleet.release` | Run releases | Release operations |
| `fleet.offboard` | Offboard a company | Company offboarding |
| `fleet.costs.view` | See fleet costs | Cost amounts in the company overview |
| `fleet.inventory.manage` | Manage the account inventory | Inventory decisions |

Later control features add their own permission keys with `INSERT ... ON CONFLICT DO NOTHING` in their own control migrations.

Run the local checks with:

```sh
npx vitest run control/test/control-database.test.mjs control/test/alerts.test.mjs control/test/cloud-signup-key.test.mjs
```
