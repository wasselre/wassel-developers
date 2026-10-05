# Alkhoyool OS

Independent application for الخيول العربية للتطوير العمراني, based on the audited Wassel source recorded in `config/provenance.json`. This repository starts with fresh Git history.

## Current state

Application source builds successfully. Browser storage is scoped to the bound Supabase project. Every API capability except version detection is disabled in both the handlers and routing middleware. Workers, agents, scheduled jobs and integrations are disabled. Source-company users, records, files, secrets, historical migrations and production-derived fixtures are excluded.

The database foundation is not installed yet. This repository must not be treated as a working deployment until the reviewed baseline, permission configuration, deliberate first administrator, Auth settings and storage policies are verified on the new Supabase project.

## Development

Run `npm ci`, then `npm ci --prefix worker`. Validate with `npm run build`, `npm test -- --maxWorkers=2 --minWorkers=1`, `npm run check:service-clients`, and `npm run typecheck --prefix worker`.

Bind `config/isolation.json` to the new Alkhoyool Supabase project before starting the app. Supply newly issued credentials locally or through the new Vercel project. The startup guard rejects missing or mismatched project binding. Do not import environment files or secrets from the source application.

The first administrator is explicitly provisioned for the owner-approved address. No unknown sign-in can adopt administrator access.

## Pending foundation work

- Create the separate Alkhoyool Supabase organization and project.
- Capture approved schema/configuration once, add custom types to the existing generator, sanitize the baseline, and cross-check its completeness.
- Validate a clean baseline replay, seed only reviewed configuration and reference data, and keep business tables empty.
- Provision the administrator, MFA, Auth redirects and empty storage buckets.
- Enable only the core API capabilities needed for login, record editing and file handling after verification.
- Configure independent Vercel credentials, deploy, and verify isolation in the browser.
- Apply Alkhoyool branding and later activate integrations individually.

The preserved source dependencies have inherited security advisories. Dependency remediation is required before public release; broad dependency upgrades are separate from the architecture fork.
