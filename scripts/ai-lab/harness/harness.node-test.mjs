// Tests for the harness core and the replay summary. Run: node --test scripts/ai-lab/harness/harness.node-test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyChecks, fillPath, loadContracts, runStages, stageStatus } from './core.mjs';
import { summarizeReplay } from './replay-summary.mjs';

const contract = (id, order, checks, extra = {}) => ({ id, order, title: id, reads: ['<in>'], writes: [], checks, ...extra });
const opts = (o = {}) => ({ paths: { in: 'IN' }, exists: () => true, ...o });

test('checks: ops, dotted metrics, missing metric fails', () => {
  const r = applyChecks([
    { metric: 'a', op: '=', value: 0 }, { metric: 'b.c', op: '>=', value: 5 }, { metric: 'nope', op: '=', value: 1 },
    { metric: 'x', op: '=', value: null },
  ], { a: 0, b: { c: 4 }, x: null });
  assert.deepEqual(r.map((c) => c.ok), [true, false, false, true]);
  assert.throws(() => applyChecks([{ metric: 'a', op: '~', value: 1 }], { a: 1 }));
});

test('status: a failed warn check warns, a failed fail check fails', () => {
  assert.equal(stageStatus([{ ok: true, level: 'fail' }]), 'pass');
  assert.equal(stageStatus([{ ok: false, level: 'warn' }]), 'warn');
  assert.equal(stageStatus([{ ok: false, level: 'warn' }, { ok: false, level: 'fail' }]), 'fail');
});

test('a failed check stops the run: later stages are not run', async () => {
  const ran = [];
  const res = await runStages([
    { contract: contract('one', 1, [{ metric: 'n', op: '=', value: 1 }]), run: async () => (ran.push('one'), { n: 1 }) },
    { contract: contract('two', 2, [{ metric: 'n', op: '>=', value: 10 }]), run: async () => (ran.push('two'), { n: 3 }) },
    { contract: contract('three', 3, []), run: async () => (ran.push('three'), {}) },
  ], opts());
  assert.deepEqual(ran, ['one', 'two']);
  assert.deepEqual(res.stages.map((s) => s.status), ['pass', 'fail', 'not_run']);
  assert.equal(res.status, 'fail'); assert.equal(res.stoppedAt, 'two');
  assert.match(res.stages[1].why, /n is 3, needs >= 10/);
});

test('a warn does not stop the run', async () => {
  const res = await runStages([
    { contract: contract('one', 1, [{ metric: 'n', op: '<=', value: 1, level: 'warn' }]), run: async () => ({ n: 2 }) },
    { contract: contract('two', 2, []), run: async () => ({}) },
  ], opts());
  assert.deepEqual(res.stages.map((s) => s.status), ['warn', 'pass']);
  assert.equal(res.status, 'warn');
});

test('missing input, step error and missing output each fail and stop', async () => {
  const a = await runStages([{ contract: contract('one', 1, []), run: async () => ({}) }, { contract: contract('two', 2, []), run: async () => ({}) }], opts({ exists: () => false }));
  assert.match(a.stages[0].why, /input missing: IN/); assert.equal(a.stages[1].status, 'not_run');
  const b = await runStages([{ contract: contract('one', 1, []), run: async () => { throw new Error('boom'); } }], opts());
  assert.match(b.stages[0].why, /step error: boom/);
  const c = await runStages([{ contract: contract('one', 1, [], { writes: ['<out>'] }), run: async () => ({}) }], opts({ paths: { in: 'IN', out: 'OUT' }, exists: (p) => p === 'IN' }));
  assert.match(c.stages[0].why, /output missing: OUT/);
});

test('paid stages only run with paid on; --fail-test style extra checks fail the stage', async () => {
  let ran = false;
  const stages = [{ contract: contract('cheap', 1, []), run: async () => ({}) }, { contract: contract('dear', 2, [], { paid: true }), run: async () => ((ran = true), {}) }];
  const off = await runStages(stages, opts());
  assert.equal(off.stages[1].status, 'not_run'); assert.match(off.stages[1].why, /paid/); assert.equal(ran, false); assert.equal(off.status, 'pass');
  const on = await runStages(stages, opts({ paid: true })); assert.equal(ran, true); assert.equal(on.stages[1].status, 'pass');
  const ft = await runStages(stages, opts({ extraChecks: { cheap: [{ metric: '__deliberate_failure__', op: '=', value: true }] } }));
  assert.deepEqual(ft.stages.map((s) => s.status), ['fail', 'not_run']);
});

test('fillPath fills known places and refuses unknown ones', () => {
  assert.equal(fillPath('<a>/x.json', { a: 'D:/o' }), 'D:/o/x.json');
  assert.throws(() => fillPath('<b>/x', {}), /unknown place/);
});

test('the real contracts load in order and every path place is known', () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), 'contracts');
  const cs = loadContracts(dir);
  assert.deepEqual(cs.map((c) => c.id), ['rules', 'catalog', 'gold', 'scorecard', 'reading', 'replay-dry', 'replay']);
  const places = Object.fromEntries(['export', 'records', 'picks', 'labels', 'labels777', 'chats', 'rules', 'catalog', 'gold', 'scorecard', 'reading', 'replay-dry', 'replay'].map((k) => [k, k]));
  for (const c of cs) {
    for (const p of [...c.reads, ...c.writes]) fillPath(p, places);
    assert.ok(c.checks.length, `${c.id} has pass rules`);
    for (const k of c.checks) assert.ok(k.says, `${c.id}.${k.metric} says what it checks`);
  }
  assert.equal(cs.filter((c) => c.paid).map((c) => c.id).join(), 'replay');
});

test('replay summary: pass rate, failures by cause, cost, works mid-run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'replay-'));
  const turn = (n, model, failures = [], extra = {}) => ({ n, model_used: model, check: { failures, warnings: [] }, actions: [], error: null, fallback: false, ...extra });
  writeFileSync(join(dir, 'C001.json'), JSON.stringify({ id: 'C001', model: 'm', done: true, turnsPlanned: 3, cost: 0.2, memoryCost: 0.01,
    turns: [turn(1, true), turn(2, true, [{ type: 'price', quote: '1', why: 'x' }]), turn(3, false, [], { actions: [{ kind: 'handoff', reason: 'unreviewed_media' }] })] }));
  writeFileSync(join(dir, 'C002.json'), JSON.stringify({ id: 'C002', model: 'm', done: false, turnsPlanned: 5, cost: 0.1, memoryCost: 0,
    turns: [turn(1, true, [{ type: 'unit_code' }, { type: 'price' }])] }));
  const s = summarizeReplay(dir);
  assert.equal(s.chats, 2); assert.equal(s.chatsDone, 1); assert.equal(s.finished, false);
  assert.equal(s.modelTurns, 3); assert.equal(s.passTurns, 1); assert.equal(s.passRate, 0.3333);
  assert.deepEqual(s.failuresByType, { price: 2, unit_code: 1 });
  assert.deepEqual(s.handoffsByReason, { unreviewed_media: 1 });
  assert.equal(s.spentUsd, 0.31); assert.equal(s.chatsClean, 0);
});
