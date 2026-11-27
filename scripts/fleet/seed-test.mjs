#!/usr/bin/env node
/**
 * Fills the TEST company with fake data in every workspace, and takes it out again.
 *
 *   node scripts/fleet/seed-test.mjs plan   [--volume heavy|realistic|light] [--only a,b]
 *   node scripts/fleet/seed-test.mjs emit   --run <id> --out <dir> [--dry-run] [--only a,b]
 *   node scripts/fleet/seed-test.mjs apply  --run <id> [--dry-run] [--only a,b]
 *   node scripts/fleet/seed-test.mjs count  --run <id> (--out <dir> | --apply)
 *   node scripts/fleet/seed-test.mjs remove --run <id> (--out <dir> | --apply) [--only a,b]
 *   node scripts/fleet/seed-test.mjs selftest --run <id> --out <dir> [--only a,b]
 *
 * Only the registry's test-ring company is ever a target, and every SQL part also proves on the
 * database itself that it is that company before it writes. Data goes through the app's own
 * functions as an existing reviewer account. Each row carries the run's marker (`seed-<run>`),
 * so `remove` takes out exactly that run. `emit` writes SQL files for the execute_sql connector
 * path; `apply` sends them through the Management API (SUPABASE_ACCESS_TOKEN and
 * FLEET_ALLOW_PROVIDER_WRITES=1). See docs/test-seed.md.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readRegistry, testCompanySelection } from './lib/registry.mjs';
import { api } from './lib/supabase.mjs';
import * as fake from './seed-test/fake.mjs';
import { part, guard, actAs, prelude } from './seed-test/sql.mjs';
import { MODULES } from './seed-test/modules.mjs';

export const VOLUMES = { heavy: 1, realistic: 0.15, light: 0.04 };
export const DEFAULT_ACTOR = 'Review · System owner';

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = { command, volume: 'heavy', only: null, dryRun: false, apply: false, actor: DEFAULT_ACTOR };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    const value = () => { const v = rest[i + 1]; if (v === undefined || v.startsWith('--')) throw new Error(`${arg} needs a value.`); i += 1; return v; };
    if (arg === '--run') opts.run = value();
    else if (arg === '--out') opts.out = value();
    else if (arg === '--volume') opts.volume = value();
    else if (arg === '--only') opts.only = value().split(',').map((s) => s.trim()).filter(Boolean);
    else if (arg === '--anchor') opts.anchor = value();
    else if (arg === '--actor') opts.actor = value();
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--apply') opts.apply = true;
    else throw new Error(`Unknown option ${arg}.`);
  }
  if (!['plan', 'emit', 'apply', 'count', 'remove', 'selftest'].includes(command)) throw new Error('Command is plan, emit, apply, count, remove or selftest.');
  if (!(opts.volume in VOLUMES)) throw new Error('--volume is heavy, realistic or light.');
  if (command !== 'plan') fake.tagFor(opts.run ?? '');
  if (opts.anchor && !/^\d{4}-\d{2}-\d{2}$/.test(opts.anchor)) throw new Error('--anchor is YYYY-MM-DD.');
  if (['emit', 'selftest'].includes(command) && !opts.out) throw new Error(`${command} needs --out <dir>.`);
  if (['count', 'remove'].includes(command) && !opts.out && !opts.apply) throw new Error(`${command} needs --out <dir> or --apply.`);
  return opts;
}

export function selectModules(only) {
  if (!only) return MODULES;
  const unknown = only.filter((name) => !MODULES.some((m) => m.name === name));
  if (unknown.length) throw new Error(`Unknown module(s): ${unknown.join(', ')}. Known: ${MODULES.map((m) => m.name).join(', ')}.`);
  return MODULES.filter((m) => only.includes(m.name));
}

/** What a module receives. `n(base)` scales a heavy count to the chosen volume (at least 3). */
export function context(opts, module) {
  const scale = VOLUMES[opts.volume];
  const run = opts.run ?? 'plan';
  return {
    run,
    tag: opts.command === 'plan' ? 'seed-plan' : fake.tagFor(run),
    volume: opts.volume,
    anchor: opts.anchor ?? new Date().toISOString().slice(0, 10),
    n: (base) => Math.max(3, Math.round(base * scale)),
    r: fake.rng(`${run}:${module.name}`),
    fake,
  };
}

/** A setseed() value in [-1, 1] for one module part, so a run is reproducible. */
export function seedFor(run, moduleName, index) {
  return ((fake.hash(`${run}:${moduleName}:${index}`) % 2000001) / 1000000 - 1).toFixed(6);
}

/** Every SQL text this invocation would send, in order, as { name, sql }. */
export function buildStatements(opts, test) {
  const out = [];
  const modules = selectModules(opts.only);
  const ordered = opts.command === 'remove' ? [...modules].reverse() : modules;
  for (const module of ordered) {
    const ctx = context(opts, module);
    if (opts.command === 'emit' || opts.command === 'apply') {
      module.parts(ctx).forEach((p, index) => out.push({
        name: `${String(module.order).padStart(3, '0')}-${module.name}-${String(index + 1).padStart(2, '0')}`,
        sql: part({ slug: test.slug, actorName: opts.actor, label: `${module.name} ${index + 1}: ${p.label}`, body: p.body, summary: p.summary, dryRun: opts.dryRun, asService: p.asService, tag: ctx.tag, anchor: ctx.anchor, seed: seedFor(ctx.run, module.name, index) }),
      }));
    } else if (opts.command === 'count') {
      out.push({ name: `${String(module.order).padStart(3, '0')}-${module.name}-count`, sql: `${guard(test.slug)}\nSELECT ${JSON.stringify(module.name).replace(/"/g, "'")} AS module, (${module.count(ctx)})::text AS rows;` });
    } else if (opts.command === 'selftest') {
      out.push({ name: `${String(module.order).padStart(3, '0')}-${module.name}-selftest`, sql: selftest(test.slug, opts.actor, module, ctx) });
    } else if (opts.command === 'remove') {
      out.push({ name: `${String(999 - module.order).padStart(3, '0')}-${module.name}-remove`, sql: `-- seed-test remove: ${module.name} ${ctx.tag}\nBEGIN;\n${guard(test.slug)}\n${module.remove(ctx)}\nCOMMIT;\nSELECT ${JSON.stringify(module.name).replace(/"/g, "'")} AS module, 'removed' AS result;` });
    }
  }
  return out;
}

/**
 * One rolled-back transaction: seed every part, remove the run, and require that the module's
 * count is zero afterwards. Success is reported as the error text 'seed-test SELFTEST OK'.
 * Count keys starting `kept_` are append-only history the app never lets anyone delete; they are
 * reported, not required to be zero. Removal never disables a trigger or changes the schema.
 */
export function selftest(slug, actorName, module, ctx) {
  const bodies = module.parts(ctx).map((p) => `-- part: ${p.label}\n${p.asService ? 'RESET ROLE;' : 'SET LOCAL ROLE authenticated;'}\n${p.body}`).join('\n');
  return `-- seed-test selftest: ${module.name} ${ctx.tag}
BEGIN;
${guard(slug)}
${prelude({ tag: ctx.tag, anchor: ctx.anchor, seed: seedFor(ctx.run, module.name, 0) })}
${actAs(actorName)}
${bodies}
RESET ROLE;
CREATE TEMP TABLE seed_selftest_before ON COMMIT DROP AS SELECT (${module.count(ctx)})::jsonb AS counts;
${module.remove(ctx)}
DO $seed_selftest$
DECLARE before jsonb := (SELECT counts FROM seed_selftest_before); after jsonb := (${module.count(ctx)})::jsonb; leftover text;
BEGIN
  SELECT string_agg(key || '=' || value, ', ') INTO leftover FROM jsonb_each_text(after) WHERE key NOT LIKE 'kept\\_%' AND value ~ '^[0-9]+$' AND value::bigint <> 0;
  IF leftover IS NOT NULL THEN RAISE EXCEPTION 'seed-test SELFTEST FAILED: rows left after remove: % (seeded: %)', leftover, before; END IF;
  RAISE EXCEPTION 'seed-test SELFTEST OK: seeded % and removed all of them', before;
END
$seed_selftest$;
ROLLBACK;
`;
}

/**
 * Sends one part once. Unlike runSql, it never resends after a gateway error: such an error can
 * arrive after the part committed, and a seed part has no ledger guard against running twice.
 */
export const runOnce = (ref, query) => api(`/projects/${ref}/database/query`, { method: 'POST', body: { query } });

export async function main(argv = process.argv.slice(2), { log = console.log, run = runOnce, registry } = {}) {
  const opts = parseArgs(argv);
  if (opts.command === 'plan') {
    for (const module of selectModules(opts.only)) {
      const ctx = context(opts, module);
      log(`${module.name} (${module.workspace || 'shared'}): ${module.plan(ctx)}`);
    }
    return;
  }
  const { test } = testCompanySelection(registry ?? await readRegistry());
  if (!test?.ref || !test?.slug) throw new Error('The registry has no test company with a ref.');
  const statements = buildStatements(opts, test);
  const sendNow = opts.command === 'apply' || (opts.apply && ['count', 'remove'].includes(opts.command));
  if (!sendNow) {
    mkdirSync(opts.out, { recursive: true });
    for (const { name, sql } of statements) writeFileSync(join(opts.out, `${name}.sql`), sql);
    log(`Wrote ${statements.length} SQL file(s) for the ${test.slug} company to ${opts.out}. Send them in name order through execute_sql on that company only.`);
    return;
  }
  if (process.env.FLEET_ALLOW_PROVIDER_WRITES !== '1' && !(opts.command === 'count')) {
    throw new Error('Sending to the TEST company needs FLEET_ALLOW_PROVIDER_WRITES=1.');
  }
  for (const { name, sql } of statements) {
    let rows;
    try {
      rows = await run(test.ref, sql);
    } catch (error) {
      // A dry-run part reports success by raising 'seed-test DRY RUN OK …' after rolling back.
      if (opts.dryRun && String(error?.message ?? '').includes('seed-test DRY RUN OK')) {
        log(`${name}: ${String(error.message).slice(String(error.message).indexOf('seed-test DRY RUN OK'))}`);
        continue;
      }
      throw error;
    }
    log(`${name}: ${JSON.stringify(Array.isArray(rows) ? rows.at(-1) ?? rows : rows)}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
