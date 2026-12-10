// Sum up a replay folder (replay.mjs output: <dir>/C001.json … and, when finished, summary.json).
// Works while a run is still going: totals come from the per-chat files, which replay.mjs writes after every turn.
// Read-only. Used by the harness (paid stage metrics) and the lab screen.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const count = (xs) => xs.reduce((o, k) => ((o[k] = (o[k] || 0) + 1), o), {});

export function summarizeReplay(dir) {
  const files = readdirSync(dir).filter((f) => /^C\d+\.json$/.test(f)).sort();
  const recs = files.map((f) => { try { return JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { return null; } }).filter(Boolean);
  const fin = existsSync(join(dir, 'summary.json')) ? JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8')) : null;
  const turns = recs.flatMap((r) => (r.turns || []).map((t) => ({ ...t, chat: r.id })));
  const modelTurns = turns.filter((t) => t.model_used);
  const failTurns = modelTurns.filter((t) => t.check?.failures?.length);
  const failures = turns.flatMap((t) => (t.check?.failures || []).map((f) => ({ chat: t.chat, turn: t.n, type: f.type, quote: f.quote, why: f.why })));
  const handoffs = turns.flatMap((t) => (t.actions || []).filter((a) => a.kind === 'handoff').map((a) => a.reason));
  const spent = recs.reduce((a, r) => a + (r.cost || 0) + (r.memoryCost || 0), 0);
  const chatsDone = recs.filter((r) => r.done).length;
  const planned = recs.reduce((a, r) => a + (r.turnsPlanned || 0), 0);
  const updated = files.reduce((m, f) => Math.max(m, statSync(join(dir, f)).mtimeMs), 0);
  return {
    model: fin?.model ?? recs[0]?.model ?? null,
    finished: !!fin && fin.chatsDone === fin.chats && fin.chats === recs.length,
    finishedAt: fin?.finishedAt ?? null, maxUsd: fin?.maxUsd ?? null, stopped: fin?.stopped ?? recs.find((r) => r.stopped)?.stopped ?? null,
    updatedAt: updated ? new Date(updated).toISOString() : null,
    chats: recs.length, chatsDone, turns: turns.length, turnsPlanned: planned,
    modelTurns: modelTurns.length, codeTurns: turns.length - modelTurns.length,
    // Pass = a model reply whose prices, unit codes and dates all come from a tool result or the customer.
    passTurns: modelTurns.length - failTurns.length,
    passRate: modelTurns.length ? +((modelTurns.length - failTurns.length) / modelTurns.length).toFixed(4) : null,
    chatsClean: recs.filter((r) => (r.turns || []).every((t) => !t.check?.failures?.length)).length,
    checkFailures: failures.length,
    failuresByType: count(failures.map((f) => f.type)),
    warnings: turns.reduce((a, t) => a + (t.check?.warnings?.length || 0), 0),
    errors: turns.filter((t) => t.error).length,
    fallbacks: turns.filter((t) => t.fallback).length,
    handoffsByReason: count(handoffs),
    spentUsd: +spent.toFixed(4),
    costPerModelTurn: modelTurns.length ? +(recs.reduce((a, r) => a + (r.cost || 0), 0) / modelTurns.length).toFixed(5) : 0,
    failures: failures.slice(0, 60),
  };
}

/** Every replay folder under <replayRoot>, newest first. */
export function listReplays(replayRoot) {
  if (!existsSync(replayRoot)) return [];
  return readdirSync(replayRoot)
    .filter((d) => statSync(join(replayRoot, d)).isDirectory() && readdirSync(join(replayRoot, d)).some((f) => /^C\d+\.json$/.test(f)))
    .map((tag) => ({ tag, ...summarizeReplay(join(replayRoot, tag)) }))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}
