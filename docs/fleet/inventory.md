# Monthly account inventory

The inventory is a read-only worksheet for the account owner. It lists Supabase projects, Vercel projects, Fly apps, Google Cloud projects, and optionally Google Cloud budgets. It does not delete, pause, rename, or otherwise change anything; there is no deletion code path in the tool.

## Run it monthly

Run from the repository root. Start with the default dry-run to see the selected providers without reading any account:

```sh
node scripts/fleet/inventory.mjs
```

A live inventory is explicitly opt-in and still performs reads only:

```sh
node scripts/fleet/inventory.mjs --live --providers supabase,vercel,fly,gcp --out account-inventory.md
```

Supabase needs `SUPABASE_ACCESS_TOKEN` in the environment; the existing Supabase helper reads it and the inventory never prints it. Vercel, Fly, and Google Cloud use their signed-in CLIs. A missing CLI, a signed-out CLI, or an unavailable provider produces `not read: <reason>` and does not stop the other providers.

Vercel uses `--vercel-scope <team>` first, then `VERCEL_SCOPE`. If neither is set, the inventory lists teams and selects a scope only when exactly one team is visible; otherwise Vercel is `not read: choose --vercel-scope`. Every project-list request passes `--scope <team>`, and the collector follows `pagination.next` with `--next` until all pages are read.

To include budgets, repeat `--billing-account <billing-account-id>` or provide a comma-separated list. Without an account, Google Cloud projects are still listed and the worksheet says budgets were not read. Each account's budget read is independent: a failure is reported as a separate `gcp budgets: not read: <reason>` line and never removes project rows or budgets read from other accounts. Budget amounts are limits, not measured spending, so they stay in the note rather than the Monthly USD column. A budget with no notification recipients is flagged `no recipients`.

Use `--json` for machine-readable rows instead of Markdown. `--out` writes the selected format to a file; without it, output goes to stdout. Use `--foreign-prefix prefix-a,prefix-b` for name prefixes owned by other projects. Their suggestion is to leave them alone, and no company prefix is built into the code.

## Review, then act separately

Fill in the blank **Keep or delete** column only as part of the owner's review. Suggestions are text, not actions. In particular, a paused project's suggestion is a decision prompt, not an instruction.

Deletion is a separate step, outside this tool. After the owner's explicit yes, handle **one item at a time**, verify its identity and ownership again, and record the result before considering another item. Never treat an unknown name, a throwaway-looking name, or a budget flag as approval.

## Weekly unknowns

Anything the registry does not match has an empty Registry column and also appears as one line under **Unknown items for the weekly summary**. Carry those lines into the weekly operations summary. The owner can then identify the resource, add a legitimate resource to the registry through the normal reviewed process, or decide on a separate follow-up. Unknown resources are never changed automatically.
