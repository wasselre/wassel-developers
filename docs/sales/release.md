# Sales release — 6 October 2026

The owner explicitly requested deployment. The Sales branch was rebased cleanly onto verified Inventory production commit `e8b823328e8e2f732e22b0197f31438674eaa659`. The target remains Supabase `bcarvwvdwybriatohjoz` and Vercel `prj_3JCxT3zGMQ1nKh955sobce5A2HAx`.

The release contains only Sales changes on top of main. Marketing migrations `20261005203731` and `20261005210721` are already applied and are not reapplied. Inventory's actual applied migration is `20261006043230` (its earlier candidate filename was `20261005212132`). Sales uses the CLI-created migration `20261005211355_alkhoyool_sales_operating_model.sql`.

The real PostgreSQL migration dry run passed with the entire schema and fixtures rolled back. It checks project routing, duplicate intake, same-day completed capacity, temporary coverage versus permanent ownership, actual authenticated-role completion, and agent/manager/service/anonymous boundaries. The newly committed Inventory workflow fixture also passes with the Sales lifecycle active, including issuance, reservations, expiry, sale, project rollups and immutable snapshots.

Post-apply verification and independent-connection intake contention/duplicate checks passed with all fixtures rolled back. The security advisor identified a mutable search path on the private scalar helper; the forward migration `20261006044932_alkhoyool_sales_function_search_path.sql` pins it to `pg_catalog, pg_temp`. The applied baseline is unchanged. Six [RLS/no-policy informational notices](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy) are intentional for RPC-only tables with browser table grants revoked; checked private implementations enforce authorization.

`scripts/sales-release.mjs` requires this worktree's release lock, pins the independent project, verifies TLS with Supabase's official CA, and reads independently issued credentials without copying environment files. Its apply mode commits only the reviewed Sales SQL and its exact CLI-created history version in one transaction; it refuses an already-applied version or name. Verify/contention modes roll back their synthetic changes. Never use this transport to bypass reconciliation or apply other sessions' work.

The shared board at `C:/Users/rayan/Claude/alkhoyool-sessions/SESSIONS.md` records the exact final SHA, completed checks, applied migration result, deployment ID, READY/alias verification, version endpoint, signed-in browser smoke and cleanup. An earlier local handoff or passing build is not production evidence.

External capabilities remain disabled: this deployment does not activate WhatsApp delivery, Maqsam callbacks, AI endpoints, forms/webhooks, scheduled sweeps or workers. Managers must deliberately configure actual Sales memberships, availability, project coverage and routing mappings before operational intake. Existing history and original attribution remain protected.
