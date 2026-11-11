# Fleet running cost

`scripts/fleet/costs.mjs` builds one monthly USD cost view per company and provider. It is a dry run by default and never reads a provider unless `FLEET_ALLOW_PROVIDER_READS=1` is also set:

```sh
node scripts/fleet/costs.mjs --month 2026-11 --manual fleet/manual-costs.example.json
```

Copy the example shape to a separate hand-entered file for DuoPlus and DataImpulse; the example itself has only zero amounts and fake slugs. Without provider reads, only `--manual` rows are included and the command says so.

## How costs are read

`scripts/fleet/lib/costs.mjs` contains injectable readers, so tests and other jobs can supply fakes without network access:

- **Supabase:** selected project add-ons and compute from an injected Management API `api(path)`. Project refs map through `fleet/companies.json`; hourly prices use the number of hours in the requested month. An organisation fee is one shared row. The CLI reads projects only when provider reads are enabled; its organisation row also needs `FLEET_SUPABASE_ORG_SLUG` and `FLEET_SUPABASE_ORG_FEE_USD`.
- **Vercel:** parsed usage-export rows. Team fees stay shared; a row naming a registered project is assigned to that company.
- **Fly:** parsed app-usage rows. A registered `wd-<slug>-ai` app maps to that slug. Any other app remains shared and its item names the app.
- **GCP:** parsed billing-export rows. A registered `wd-<slug>-gw` project or label assigns the row; everything else stays shared.
- **AI:** each company's own ledger through an injected per-company reader. This uses provider cost, never the customer's price or statement total.
- **Manual:** the JSON rows described above.

For an enabled CLI read, local parsed JSON exports can be named with `FLEET_VERCEL_EXPORT`, `FLEET_FLY_EXPORT` and `FLEET_GCP_EXPORT`. Missing exports contribute no rows. The library readers also accept already-parsed CSV or JSON rows from another job.

## Shared split and margin

Every row with `slug: null` is divided evenly across active registry companies. The original remains visible. Allocated rows have `source: split:<original source>` and a `(shared split)` item suffix, so they cannot collide with a directly assigned row in the control table's unique key.

Amounts are allocated in four-decimal integer units. The first active company receives the leftover units after an even division, so the allocations add up exactly to the rounded shared amount. Inactive companies receive no share.

`margin({ costsBySlug, collectedBySlug })` compares allocated cost with wallet-statement collections. It returns `{ bySlug, alerts }`; each company has `paid`, `collected` and `margin`. A negative margin proposes `{ rule: 'margin_negative', level: 'today', slug }`. A null collection is unknown, produces a null margin and raises nothing.

## Where to see and store the report

The dry run prints the original provider rows, the shared split, and totals per company and provider. It prepares rows for `fleet_costs(month, slug, provider, item, amount_usd, source)` but writes nothing.

`--apply` writes those rows through `control_private.fleet_costs`, upserting on `(month, coalesce(slug, '*'), provider, item)`. It refuses with `control project not configured` unless `FLEET_CONTROL_REF` is set. Applying does not by itself enable provider reads; manual-only applies are possible.

## Last hand measurement

Read-only hand checks on **3 November 2026**, not a monthly job result:

- Supabase's organisation was Pro. Two company databases were Micro at **$0.01344/hour**, about **$10/month each**; no other paid add-ons were found. The organisation fee and usage beyond included allowances were not fully measurable through the API.
- Vercel's team was Pro in USD for 25 October–25 November: **1 × $20** Pro fee, **2 × $20** seats and **$20** included usage. There was no per-project fixed charge.
- Vercel's charges endpoint answered `Plan not found`, so project usage cost was not measured. Supabase organisation usage was likewise unmeasured; old estimates of those usage charges are not treated as facts here.
