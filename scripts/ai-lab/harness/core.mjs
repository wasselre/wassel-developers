// The harness core (board step 3-5, 9 Dec 2026): stages run in order; each has a written contract
// (contracts/*.json: what it reads, what it writes, its pass rules). A stage fails when an input is missing,
// the step itself errors, a promised output is missing, or a "fail" check is not met. A failed stage stops
// the run: every later stage is marked "not run". A "warn" check never stops the run.
// No file system or process work here beyond what the caller passes in, so the stop logic is unit-tested.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const OPS = {
  '=': (a, b) => a === b,
  '>=': (a, b) => a >= b,
  '<=': (a, b) => a <= b,
  '>': (a, b) => a > b,
  '<': (a, b) => a < b,
};

/** Read every contract in a folder, sorted by its `order`. */
export function loadContracts(dir) {
  return readdirSync(dir).filter((f) => f.endsWith('.json'))
    .map((f) => ({ ...JSON.parse(readFileSync(join(dir, f), 'utf8')), file: f }))
    .sort((a, b) => a.order - b.order);
}

/** Fill <name> placeholders in a contract path. */
export const fillPath = (p, paths) => p.replace(/<([\w-]+)>/g, (m, k) => {
  if (!(k in paths)) throw new Error(`contract path ${p}: unknown place <${k}>`);
  return paths[k];
});

/** A metric may be a dotted path into the metrics object (e.g. "fields.budget.right"). */
export const metricValue = (metrics, key) => key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), metrics);

/** Apply a contract's checks to a stage's metrics. */
export function applyChecks(checks, metrics) {
  return checks.map((c) => {
    if (!OPS[c.op]) throw new Error(`check ${c.metric}: unknown op ${c.op}`);
    const actual = metricValue(metrics, c.metric);
    const ok = actual !== undefined && OPS[c.op](actual, c.value);
    return { metric: c.metric, op: c.op, value: c.value, actual: actual ?? null, level: c.level || 'fail', says: c.says || '', ok };
  });
}

/** The status a stage ends with, from its checks. */
export function stageStatus(checks) {
  if (checks.some((c) => !c.ok && c.level === 'fail')) return 'fail';
  if (checks.some((c) => !c.ok)) return 'warn';
  return 'pass';
}

/**
 * Run the stages in order.
 * stages: [{ contract, run: async (ctx) => metrics }]  (run may throw; that fails the stage)
 * opts: { paths, exists(path) -> bool, paid: bool, extraChecks: { [stageId]: check[] }, log(fn) }
 */
export async function runStages(stages, opts) {
  const { paths, exists, paid = false, extraChecks = {}, log = () => {} } = opts;
  const results = []; let stoppedAt = null;
  for (const { contract, run } of stages) {
    const base = { id: contract.id, order: contract.order, title: contract.title, paid: !!contract.paid, about: contract.about || '',
      reads: contract.reads, writes: contract.writes, rules: [...contract.checks, ...(extraChecks[contract.id] || [])] };
    if (stoppedAt) { results.push({ ...base, status: 'not_run', why: `stopped: stage "${stoppedAt}" failed` }); continue; }
    if (contract.paid && !paid) { results.push({ ...base, status: 'not_run', why: 'paid stage: needs --paid and --max-usd' }); continue; }
    const t0 = Date.now();
    const missingIn = contract.reads.map((p) => fillPath(p, paths)).filter((p) => !exists(p));
    if (missingIn.length) {
      results.push({ ...base, status: 'fail', why: `input missing: ${missingIn.join(', ')}`, seconds: 0 });
      stoppedAt = contract.id; log(`✗ ${contract.id}: input missing`); continue;
    }
    let metrics;
    try { metrics = await run({ paths, contract }); }
    catch (e) {
      results.push({ ...base, status: 'fail', why: `step error: ${String(e.message || e).slice(0, 600)}`, seconds: (Date.now() - t0) / 1000 });
      stoppedAt = contract.id; log(`✗ ${contract.id}: step error`); continue;
    }
    const missingOut = contract.writes.map((p) => fillPath(p, paths)).filter((p) => !exists(p));
    const checks = applyChecks(base.rules, metrics);
    let status = stageStatus(checks); let why = '';
    if (missingOut.length) { status = 'fail'; why = `output missing: ${missingOut.join(', ')}`; }
    else if (status === 'fail') why = checks.filter((c) => !c.ok && c.level === 'fail').map((c) => `${c.metric} is ${JSON.stringify(c.actual)}, needs ${c.op} ${c.value}`).join('; ');
    else if (status === 'warn') why = checks.filter((c) => !c.ok).map((c) => `${c.metric} is ${JSON.stringify(c.actual)}, wanted ${c.op} ${c.value}`).join('; ');
    results.push({ ...base, status, why, checks, metrics, seconds: +((Date.now() - t0) / 1000).toFixed(1) });
    log(`${status === 'pass' ? '✓' : status === 'warn' ? '!' : '✗'} ${contract.id} (${((Date.now() - t0) / 1000).toFixed(1)}s)${why ? ': ' + why : ''}`);
    if (status === 'fail') stoppedAt = contract.id;
  }
  const failed = results.find((r) => r.status === 'fail');
  return {
    status: failed ? 'fail' : results.some((r) => r.status === 'warn') ? 'warn' : 'pass',
    stoppedAt: failed?.id ?? null,
    counts: ['pass', 'warn', 'fail', 'not_run'].reduce((o, k) => ({ ...o, [k]: results.filter((r) => r.status === k).length }), {}),
    stages: results,
  };
}
