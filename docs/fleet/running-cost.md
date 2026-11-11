# Fleet running cost

`scripts/fleet/costs.mjs` builds one monthly USD cost view per company and provider. It is a dry run by default and never reads a provider unless `FLEET_ALLOW_PROVIDER_READS=1` is also set:

```sh
node scripts/fleet/costs.mjs --month 2026-11 --manual fleet/manual-costs.example.json
node scripts/fleet/costs.mjs --month 2026-11 --manual <file> --slug <slug>
```

Copy the example shape to a separate hand-entered file for DuoPlus and DataImpulse; the example itself has only zero amounts and fake slugs. Without provider reads, only `--manual` rows are included and the command says so.

## How costs are read

`scripts/fleet/lib/costs.mjs` contains injectable readers built to the published specifications in `docs/fleet/providers/`, not responses observed live. Contract tests use documented examples and fakes, never network access:

- **Supabase:** `GET /v1/projects` followed by `GET /v1/projects/{ref}/billing/addons` for refs registered in the fleet registry. Only documented `selected_addons` and `variant.price` fields are read; hourly prices use the hours in the requested month. The API specification does not state the price currency, so live reconciliation remains necessary. `FLEET_SUPABASE_ORG_FEE_USD` adds an explicitly configured shared organisation fee; no undocumented organisation endpoint is called.
- **Vercel:** `GET /v1/billing/charges` for the UTC month, returning FOCUS v1.3 JSONL. A documented `ProjectName` or `ProjectId` matching the registry assigns the row; other charges stay shared. The CLI needs `VERCEL_TOKEN` and exactly one of `VERCEL_TEAM_ID`, `VERCEL_TEAM_SLUG` or `VERCEL_ORG_ID`.
- **Fly:** the specification documents Machines API responses, not billing or usage-cost rows. `flyCosts` returns no costs rather than inventing an amount; use a reconciled manual invoice row.
- **GCP:** parsed billing-export rows. A registered `wd-<slug>-gw` project or label assigns the row; everything else stays shared.
- **AI:** each company's own ledger through an injected per-company reader. This uses provider cost, never the customer's price or statement total.
- **Manual:** the JSON rows described above.

For an enabled CLI read, a local parsed JSON export for GCP can be named with `FLEET_GCP_EXPORT`. Missing exports contribute no rows.

## Shared split and margin

Every row with `slug: null` is divided evenly across the full `readRegistry`/`releasable` set: **active and suspended companies share costs; offboarding and removed companies do not**. This full allocation always happens, even with `--slug`. The slug option only filters printed rows and totals; it never changes provider reads, allocation, control writes, or margin calculations. For example, 20 USD shared by two companies prints 10 USD for either selected company.

The original remains visible. Allocated rows have `source: split:<original source>` and a `(shared split)` item suffix, so they cannot collide with a directly assigned row in the control table's unique key. Amounts use four-decimal integer units, with the remainder on the first eligible company, so allocations add exactly to the rounded shared amount.

`margin({ costsBySlug, collectedBySlug })` compares allocated cost with wallet-statement collections. It returns `{ bySlug, alerts }`; each company has `paid`, `collected` and `margin`. Collection is **unknown until the wallet provides it**: null produces a null margin and no alert. A known collection with margin below zero proposes `{ rule: 'margin_negative', level: 'today', slug }`. On `--apply`, the CLI raises that alert through `control_private.alert_raise`.

## Where to see and store the report

The dry run prints original provider rows, shared allocations, totals per company and provider, and known or unknown margins. It prepares rows for `public.fleet_costs(month, slug, provider, item, amount_usd, source)` but writes nothing.

`--apply` sends all rows, not only a printed slug's rows, to `control_private.costs_record(p_rows jsonb)`. That service-role function upserts on `(month, coalesce(slug, '*'), provider, item)`. Applying refuses with `control project not configured` unless `FLEET_CONTROL_REF` is set. Applying does not by itself enable provider reads; manual-only applies are possible.

## Last hand measurement

Read-only hand checks on **3 November 2026**, not a monthly job result:

- Supabase's organisation was Pro. Two company databases were Micro at **$0.01344/hour**, about **$10/month each**; no other paid add-ons were found. The organisation fee and usage beyond included allowances were not fully measurable through the API.
- Vercel's team was Pro in USD for 25 October–25 November: **1 × $20** Pro fee, **2 × $20** seats and **$20** included usage. There was no per-project fixed charge.
- Vercel's charges endpoint answered `Plan not found`, so project usage cost was not measured. Supabase organisation usage was likewise unmeasured; old estimates of those usage charges are not treated as facts here.
