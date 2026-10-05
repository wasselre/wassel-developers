# Alkhoyool OS

Independent application for الخيول العربية للتطوير العمراني. The audited source revision is recorded in `config/provenance.json`. This repository has fresh Git history, its own Supabase project and its own Vercel project.

## Foundation installed

- Supabase: `bcarvwvdwybriatohjoz`, bound in `config/isolation.json`.
- GitHub: https://github.com/wasselre/alkhoyool-os (private).
- Vercel: `alkhoyool-os`, project `prj_3JCxT3zGMQ1nKh955sobce5A2HAx`.
- Application URL: https://alkhoyool-os-wassel1.vercel.app.
- Reviewed baseline installed: 450 application tables, 79 views, inherited functions, constraints, triggers and indexes; all application tables have RLS.
- Configuration only: 43 models, five model groups, seven roles, four profiles, five workflow groups and four marketing content types. Marketing content workflow references were cleared because business workflows are excluded.
- Eleven private, empty storage buckets. No source users, records, conversations, files, credentials or historical migrations were imported.
- A new administrator was deliberately provisioned for `r.abanumay@wassel.re`. The one-time setup endpoint is permanently closed. No first-user adoption is allowed.
- Supplied Alkhoyool logos, Arabic fonts and brand palette are applied.

The successful migrations in `supabase/migrations` reproduce the reviewed architecture. PostGIS and pg_trgm live in `extensions`. Browser storage is scoped to the bound project. Runtime and deployment guards reject mismatched Supabase URLs.

## Initial access and capabilities

Only active users with the approved administrator profile can access application tables in this foundation phase. Inherited policies are retained for later review but assigned to `service_role`; they are not active for browser users. Every client-accessible table also has the restrictive independent-account boundary. Non-administrator onboarding must include a deliberate review and reactivation of the preserved permissions.

The record save, delete, search, conflict-report and interest-timeline entrypoints require the approved administrator. Privileged save/delete implementations live in a private schema. All other inherited application RPCs remain unavailable to browser roles. Storage is private and requires an approved administrator.

Every application API capability except `/api/version` is disabled in handlers and routing middleware. The four inherited Edge Functions remain disabled. Workers, agents, scheduled jobs and external integrations are off. Browser/server network guards permit only this application's origin and its own Supabase project.

## Development and verification

Run `npm ci`, then `npm ci --prefix worker`. Supply this project's public credentials in an ignored local environment file. Server credentials must be newly issued by this project and remain outside the browser.

Validate with `npm run build`, `npm test -- --maxWorkers=2 --minWorkers=1`, `node scripts/audit-isolation.mjs`, `npm run check:service-clients`, and `npm run typecheck --prefix worker`.

Verified on the new project: administrator password sign-in in the browser, configuration reads, denial of anonymous and unapproved accounts, record creation/read/update/delete, private file upload/download and denial of anonymous downloads. Synthetic test records and files were removed. The temporary administrator endpoint returns 410. Public functions use fixed search paths and views use caller permissions.

The offline schema generator accepts only the approved capture and writes reviewed SQL; it does not access either company's database. The capture and administrator credentials are held outside Git. Do not fetch business records from the source project or import its environment files.

## Later activation

- Configure Auth recovery redirects, MFA and leaked-password protection before broader onboarding.
- Review and enable permissions for additional users and core API-backed features individually.
- Configure WhatsApp, email, social, AI, mapping and background workers using independent accounts and secrets.
- Review inherited dependency advisories before broader production use. No broad dependency upgrades were included in the architecture fork.
- Review inherited performance advisories before significant data growth; parked legacy policies and unused indexes are intentionally preserved.
- Add the company's domain when ready.

The Alkhoyool organization currently reports **Pro**, although the owner requested Free. Billing reconciliation is pending; this setup did not change the organization's plan.
