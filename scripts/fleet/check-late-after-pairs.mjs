#!/usr/bin/env node
/**
 * Proves app_private.task_late_after_pairs (migration 20261217100000) gives the same answer as
 * app_private.task_late_after, pair by pair, on a company's own data, read-only, before the migration is applied.
 *
 * It takes the new function's body from the migration file as written, puts the pairs in place of its parameters and
 * runs it inline through scripts/db.mjs (one read-only transaction, rolled back; no function is created). Then it
 * compares every pair with a direct task_late_after call.
 *
 *   DB_TOOL_TARGET=<target> node scripts/fleet/check-late-after-pairs.mjs [--grid]
 *
 * Without --grid: every distinct (rep, due) of the open tasks, as the sales board asks. With --grid: also every rep
 * of those tasks and no rep at all, every 3 hours over the 3 months around today and on days a year apart (which
 * read as separate spans). Prints the counts and every pair that differs; exits 1 if any does.
 */
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const migration = readFileSync(path.join(root, 'supabase/migrations/20261217100000_task_late_after_windows_once.sql'), 'utf8');
const body = migration.match(/AS \$fn\$\n([\s\S]*?)\n\$fn\$;/)?.[1];
if (!body) throw new Error('the function body was not found in the migration');
const grid = process.argv.includes('--grid');

const tasks = `SELECT DISTINCT app_private.as_uuid(app_private.sales_id(t.data->'sales_rep')) AS rep,
       app_private.ts_or(t.data->>'scheduled_datetime', NULL) AS due
  FROM public.records t
 WHERE t.model_id = (SELECT id FROM public.models WHERE name = 'followups')
   AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
   AND app_private.ts_or(t.data->>'scheduled_datetime', NULL) IS NOT NULL`;
const gridPairs = `SELECT r.rep, g.due FROM (SELECT DISTINCT rep FROM task_pairs UNION SELECT NULL::uuid) r
  CROSS JOIN (
    SELECT g AS due FROM generate_series(date_trunc('day', now()) - interval '45 days', date_trunc('day', now()) + interval '45 days', interval '3 hours') g
    UNION SELECT g + interval '17 minutes' FROM generate_series(date_trunc('day', now()) - interval '400 days', date_trunc('day', now()) - interval '300 days', interval '25 days') g
    UNION SELECT g + interval '7 hours' FROM generate_series(date_trunc('day', now()) + interval '200 days', date_trunc('day', now()) + interval '260 days', interval '20 days') g) g`;

const inline = body.replaceAll('p_reps', '(SELECT array_agg(rep) FROM pp)').replaceAll('p_dues', '(SELECT array_agg(due) FROM pp)');
const sql = `WITH task_pairs AS (${tasks}),
pp AS MATERIALIZED (SELECT * FROM task_pairs ${grid ? `UNION SELECT * FROM (${gridPairs}) g` : ''}),
fresh AS MATERIALIZED (SELECT x.rep, x.due, x.late_at FROM (${inline}) x),
old AS MATERIALIZED (SELECT pp.rep, pp.due, app_private.task_late_after(pp.rep, pp.due) AS late_at FROM pp),
cmp AS (SELECT pp.rep, pp.due, o.late_at AS before, f.late_at AS after
          FROM pp LEFT JOIN old o ON o.rep IS NOT DISTINCT FROM pp.rep AND o.due = pp.due
                  LEFT JOIN fresh f ON f.rep IS NOT DISTINCT FROM pp.rep AND f.due = pp.due)
SELECT 'summary' AS what, count(*)::text AS pairs, count(DISTINCT rep)::text AS reps,
       count(*) FILTER (WHERE rep IS NULL)::text AS no_rep, count(*) FILTER (WHERE before IS DISTINCT FROM after)::text AS differ,
       count(*) FILTER (WHERE after > due)::text AS later_than_due, (SELECT count(*) FROM fresh)::text AS fresh_rows
  FROM cmp
UNION ALL
SELECT 'differs', left(coalesce(rep::text, 'no rep'), 8), due::text, before::text, after::text, NULL, NULL
  FROM (SELECT * FROM cmp WHERE before IS DISTINCT FROM after ORDER BY due LIMIT 20) d`;

const run = spawnSync(process.execPath, [path.join(root, 'scripts/db.mjs'), '--json', '--timeout', '600000', sql], { encoding: 'utf8', env: process.env, cwd: root });
if (run.status !== 0) { process.stderr.write(run.stderr || run.stdout); process.exit(2); }
const rows = JSON.parse(run.stdout.slice(run.stdout.indexOf('[')));
const summary = rows.find((r) => r.what === 'summary');
console.log(`late-after pairs${grid ? ' (with the grid)' : ''}: ${summary.pairs} pairs, ${summary.reps} reps (+${summary.no_rep} with no rep), ${summary.later_than_due} late after their due time; ${summary.differ} differ`);
for (const row of rows.filter((r) => r.what === 'differs')) console.log(`  differs: rep ${row.pairs} due ${row.reps}: before ${row.no_rep}, after ${row.differ}`);
if (Number(summary.differ) > 0 || Number(summary.fresh_rows) !== Number(summary.pairs)) {
  if (Number(summary.fresh_rows) !== Number(summary.pairs)) console.log(`  the new function returned ${summary.fresh_rows} rows for ${summary.pairs} pairs`);
  process.exit(1);
}
