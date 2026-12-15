#!/usr/bin/env node
/**
 * Fails on a new read of a unit's raw unit_status. Whether a unit is for sale has one reading
 * (docs/shared-unit.md, "One sale status everywhere"): app_private.unit_list_status(data) in the database,
 * kept on every unit record as the server key sale_status, and commercialStatus() in
 * src/lib/inventory/commercial.ts in the browser. unit_status alone misses a lease, a repair pause, a hold
 * and the imported Arabic statuses, so a screen, worker or function that reads it for availability can
 * offer a unit that is not for sale.
 *
 *   node scripts/product/check-unit-status.mjs              check; exits 1 on any finding
 *   node scripts/product/check-unit-status.mjs --baseline   print the counts to paste below after a decrease
 *
 * Code (src/, api/, worker/src/, supabase/functions/; tests and src/dev/ previews not scanned): each file may mention unit_status
 * at most as often as BASELINE says. The files there write the status (imports, inventory actions, field
 * definitions) or hand it on unread; a decrease must be lowered here (the check fails until it is), never raised. A line that must name it,
 * e.g. to write it, carries the comment `unit-status-ok` with its reason.
 * Migrations after 20261223500000: any line naming 'unit_status' fails unless it carries `unit-status-ok`
 * (a write, a transition or the field definition). Readers use app_private.unit_list_status(data),
 * app_private.unit_offered(data) or data->>'sale_status'.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const CUTOFF = '20261223500000';
const BASELINE = {
  'api/_lib/appAgent/tools.ts': 2,
  'src/data/seedModels.ts': 2,
  'src/lib/deals/deals.ts': 1,
  'src/lib/projects/unitView.ts': 1,
  'src/lib/reader/apply.ts': 3,
  'src/lib/reader/core/fuse.ts': 7,
  'src/lib/reader/core/shared/model.ts': 1,
  'src/pages/ProjectsInventory/CommercialPanel.tsx': 1,
  'src/pages/ProjectsInventory/InventoryHome.tsx': 1,
  'src/pages/Sales/Deals/DealPanel.tsx': 1,
  'src/types/index.ts': 3,
  'worker/src/lib/unitView.ts': 1,
  'worker/src/projectUpdates/reconcile.ts': 4,
  'worker/src/runProjectUpdateJob.ts': 2,
};

const tracked = execFileSync('git', ['ls-files', 'src', 'api', 'worker/src', 'supabase/functions', 'supabase/migrations'], { encoding: 'utf8' })
  .split('\n').filter(Boolean);
const code = tracked.filter((f) => /\.(ts|tsx|mjs|js)$/.test(f) && !/\.test\.|__tests__|^src\/dev\//.test(f));
const counts = {};
for (const f of code) {
  const n = readFileSync(f, 'utf8').split('\n').filter((l) => l.includes('unit_status') && !l.includes('unit-status-ok')).length;
  if (n) counts[f] = n;
}
if (process.argv.includes('--baseline')) { console.log(JSON.stringify(counts, null, 2)); process.exit(0); }

const findings = [];
for (const [f, n] of Object.entries(counts)) {
  const allowed = BASELINE[f] ?? 0;
  if (n > allowed) findings.push(`${f}: unit_status ${n} times, ${allowed} allowed. Read the sale status with commercialStatus() (browser) or data->>'sale_status' (workers, filters).`);
}
const lower = Object.entries(BASELINE).filter(([f, n]) => (counts[f] ?? 0) < n);
for (const f of tracked.filter((x) => /^supabase\/migrations\/\d{14}_.*\.sql$/.test(x) && x.slice(20, 34) > CUTOFF)) {
  readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
    if (l.includes("'unit_status'") && !l.includes('unit-status-ok')) {
      findings.push(`${f}:${i + 1}: reads 'unit_status'. Use app_private.unit_list_status(data), app_private.unit_offered(data) or data->>'sale_status'; a write marks the line -- unit-status-ok.`);
    }
  });
}
// A decrease is recorded at once, so a stale allowance never lets a new read back in.
for (const [f, n] of lower) findings.push(`${f}: unit_status ${counts[f] ?? 0} times, baseline ${n}. Lower BASELINE in this file to ${counts[f] ?? 0}${counts[f] ? '' : ' (remove the line)'}.`);
if (findings.length) {
  console.error(`check-unit-status: ${findings.length} new read(s) of the raw unit status:\n  ${findings.join('\n  ')}`);
  process.exit(1);
}
console.log(`check-unit-status: no new reads of unit_status (${Object.keys(counts).length} files within baseline).`);
