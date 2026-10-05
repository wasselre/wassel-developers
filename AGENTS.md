# Alkhoyool OS

This is an independent application. Work only on its own resources.
Never read or write the source company database from this repository.
Never copy source credentials, environment files, encrypted bundles, business rows, or storage objects.
Historical migrations are deliberately absent. A reviewed schema baseline is required before database setup.
External actions are disabled. Do not enable integrations, crons, workers, webhooks, or arbitrary HTTP actions without a reviewed capability change.
The target project ref in config/isolation.json must match every Supabase URL before any runtime or deployment.
No automatic first-user administrator adoption. Create Auth and public.users deliberately with the approved administrator address.
Use fresh Git history. Record source provenance in config/provenance.json.
