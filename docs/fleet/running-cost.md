# What Mena costs to run each month

Measured on 2026-11-03, read-only, from the Supabase Management API and the Vercel API. Mena has existed since 2026-11-01, so no full month of its usage exists yet.

## Measured

| Item | Fact | Source |
| --- | --- | --- |
| Supabase plan | The organisation "Wassel" is on Pro. It also holds the Wassell CRM's production database and the test company. | `GET /v1/organizations/{slug}` |
| Mena's database size | Compute "Micro" (2 shared CPU cores, 1 GB memory), priced by Supabase at $0.01344 an hour, about $10 a month | `GET /v1/projects/dcxgqapdrcxsgflyucdh/billing/addons` |
| Mena's paid add-ons | None besides compute: no point-in-time recovery, custom domain or dedicated IPv4 | same |
| The test company | Also "Micro", the same price | `GET /v1/projects/rcuynkyurmclemfbccvj/billing/addons` |
| Vercel plan | The team `wassel1` is on Pro, billed in US dollars, period 25 October to 25 November 2026. Its fixed lines: the Pro fee, 1 × $20 a month; team seats, 2 × $20 a month; included usage, $20 a month. No line is charged per project. The same team also hosts the Wassell CRM's production app and the test company. | `GET /v2/teams/{id}`, billing fields only, through `vercel api` (2026-11-03) |
| Mena's Vercel usage | Not readable: Vercel's charges endpoint answers "Plan not found" for this team | `GET /v1/billing/charges` |

## Not measured, so assumptions

- Supabase's Pro fee (about $25 a month as published) is paid once for the whole organisation, and its monthly compute credit (about $10 as published) covers one small database. With three active databases, Mena's own database adds about $10 a month. These figures are Supabase's published pricing as I understand it, not read from the account.
- Usage charges (data transfer, storage, sign-ins) are counted for the whole organisation and are not readable through the API. Mena holds 2 projects, 67 units and no files, so it should stay inside the plan's included amounts for now.
- Vercel: Mena adds no seat and no fixed line. Its traffic counts against the team's usage, which the busy Wassell CRM app on the same team probably already spends past the included $20, so Mena's usage would be billed at the plan's per-use prices: likely cents a month at today's traffic, but that is an estimate. The team's Usage page, filtered to the project `wd-mena`, shows the real figure. Whether the seat line is charged on top of the Pro fee is not in the record; the invoice on the Billing page says.

## In short

About $10 a month for Mena's database is measured. On Vercel, Mena adds no fixed cost (measured: the plan has no per-project line); its usage charges are not measured and are likely small at today's size, which is an estimate. Supabase usage charges for Mena are not known yet either.
