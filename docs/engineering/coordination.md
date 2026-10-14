# Shared ownership and release evidence

Run `node scripts/coordination.mjs status` to read the GitHub coordination branch
from any computer. Initialize once with `init`; register an owned feature branch
with `claim --claim=src/path --claim=database/schema/object`. Overlap is checked
against active and handoff entries. A non-force compare/update refuses races.
Age never releases ownership. Use `handoff --note=...` or `complete --note=...`.
Also check the existing local session board on this computer; remote registration
does not erase local claims. Personal tokens, ports and customer data never belong
in the shared ledger. The ledger is cooperative, not database authorization.

Before schema/production operations, take `coordination.mjs lock --note=...`.
A token is kept privately in this checkout's ignored node_modules/.cache; only
its hash is published. No automatic stale-lock takeover. Alkhoyool also requires
its existing local release lock. Unlock only after checks, migrations, full
Vercel deployment identity, alias/version and changed-journey evidence are saved.

Publish the candidate branch and require the exact SHA's green CI before an
ordinary fast-forward main push. `release-evidence.mjs --sha=<full> --checks-only`
refuses missing/pending/failed checks; after deploy supply --deployment=<dpl_id>
to verify project, full SHA, production target, READY state, alias and version.
This is a check, not a deployment command or permission bypass. Keep main fresh.

Public Wassel can enforce required checks on GitHub Free. Private Alkhoyool cannot
under the current plan. The owner chose free/local options on October 14, 2026;
local checks and the cooperative ledger do not substitute for server enforcement.
Never force-push or bypass a failed check. The GitHub account owner remains the
release owner until a deliberate handoff. Database/Fly credentials are independently
scoped; a Git branch or worktree does not isolate live services.
