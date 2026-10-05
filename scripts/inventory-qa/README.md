# Local inventory acceptance harness

This harness runs the real inventory UI and local migration against synthetic records in PGlite. It aliases only the Supabase client within this dedicated Vite config. It does not load credentials or contact Supabase, Vercel, Wassel, integrations, or workers. The normal app config is unchanged.

Install `@electric-sql/pglite` in a disposable directory outside the repository; no app dependency change is required. Set the absolute path to its `dist/index.js`:

```powershell
$env:INVENTORY_QA_PGLITE = 'C:\path\to\node_modules\@electric-sql\pglite\dist\index.js'
$env:INVENTORY_QA_OUTPUT = 'C:\path\to\qa-artifacts'
node scripts/test-inventory-db.mjs $env:INVENTORY_QA_PGLITE
npx vite --config scripts/inventory-qa/vite.config.mjs
```

The session reserves port 5185. Open `http://127.0.0.1:5185/scripts/inventory-qa/index.html`. Respect the session board if reusing this setup. Restarting Vite recreates the disposable in-memory database. The yellow QA toolbar changes language and captures unit, inventory and long-name 24-unit PDFs in the output directory. Transaction PDFs are also captured when uploaded through the local file adapter. Review them with a PDF renderer; they contain only fixture information.

`foundation.sql` and `rollup-dependencies.sql` preserve inspected function definitions from the **independent Alkhoyool** foundation, not business records. The database scaffolding replaces authentication with fixture roles and supplies the record schemas needed for acceptance. Storage metadata and object guards execute locally; HTTP storage/signing is a simulated adapter. PGlite is single-connection, so this harness cannot prove real concurrent transaction races or full live foundation/storage integration. See `docs/projects-inventory-inspection.md` for release prerequisites.
