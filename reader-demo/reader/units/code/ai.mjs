import { guardAll, steady } from '../cap-units.mjs'; // own hard cap 5.90 dollars + the cap for all fixes
// One paid call with ledger, worst-case hold, answers cached by md5 (from c-baths-reader-v2-22dec, changed: Opus 5.6, one ledger for all phases,
// phase cap and total cap, at most 3 calls at once, an answer without end_turn is NO answer and is asked once more, never used as a value).
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import Anthropic from '@anthropic-ai/sdk';
const KEY = process.env.PAID === '1' ? process.env.ANTHROPIC_API_KEY?.trim() : null; // from the shell only, never printed
export const MODEL = 'claude-opus-5-6', IN = 4e-6, OUT = 20e-6;
export const md5 = (x) => createHash('md5').update(x).digest('hex');
export const read = (f, other) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : other);
export const write = (f, x) => { writeFileSync(`${f}.tmp`, JSON.stringify(x, null, 1)); steady(() => renameSync(`${f}.tmp`, f)); };
export class NotPaid extends Error {}
export function makeAsk(dir, phase, phaseCap, totalCap = 14) {
  mkdirSync(`${dir}/answers`, { recursive: true });
  const book = `${dir}/ledger.json`, ledger = read(book, []);
  const total = (p) => ledger.reduce((s, x) => s + (!p || x.phase === p ? x.cost : 0), 0);
  const client = new Anthropic({ apiKey: KEY ?? 'none', authToken: null, baseURL: 'https://api.anthropic.com', maxRetries: 0, timeout: 420_000 });
  let busy = 0, open = 0; const wait = [];
  const AT_ONCE = Number(process.env.CALLS_AT_ONCE ?? 3); // only waiting for answers, no load on this PC
  const enter = async () => { if (busy >= AT_ONCE) await new Promise((k) => wait.push(k)); else busy++; };
  const leave = () => { const n = wait.shift(); if (n) n(); else busy--; };
  const once = async (step, home, spec, pictures, text, go0) => {
    const content = [...pictures.flatMap((p) => [{ type: 'text', text: p.label }, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: p.jpeg.toString('base64') } }]), { type: 'text', text }];
    const body = { model: MODEL, max_tokens: spec.maxOut, system: [{ type: 'text', text: spec.system, cache_control: { type: 'ephemeral' } }], output_config: { effort: spec.effort, format: zodOutputFormat(spec.schema) }, messages: [{ role: 'user', content }] };
    const sent = JSON.stringify(body), id = md5(sent + (go0 > 1 ? `#${go0}` : '')), file = `${dir}/answers/${home}-${step}-${id.slice(0, 10)}.json`, old = read(file);
    if (old) return { ...old, reused: true };
    if (ledger.some((x) => x.request === id && x.cost > 0)) return { answer: null, stop: 'charged before without an answer', cost: 0 };
    await enter(); let held = false;
    try {
      const chars = sent.length - pictures.reduce((s, p) => s + Math.ceil(p.jpeg.length / 3) * 4, 0);
      const worst = (pictures.reduce((s, p) => s + Math.ceil(p.width / 28) * Math.ceil(p.height / 28), 0) * 1.1 + 1.25 * (chars / 2 + 1000)) * IN + spec.maxOut * OUT;
      if (process.env.PAID !== '1' || !KEY) throw new NotPaid(`PAID/key missing: ${step} not called`);
      for (;;) try { guardAll(worst); break; } catch (x) { if (!open) throw new NotPaid(x.message); await new Promise((k) => setTimeout(k, 500)); }
      if (total() + worst > totalCap || total(phase) + worst > phaseCap) throw new NotPaid(`cap: total $${total().toFixed(2)}, ${phase} $${total(phase).toFixed(2)}, ${step} could cost $${worst.toFixed(2)}`);
      const e = { phase, home, step, request: id, at: new Date().toISOString(), cost: worst, status: 'started' }; ledger.push(e); write(book, ledger); open++; held = true;
      for (let go = 1; ; go++) {
        try {
          const r = await client.messages.create(body), u = r.usage;
          e.cost = (u.input_tokens + 1.25 * (u.cache_creation_input_tokens ?? 0) + 0.1 * (u.cache_read_input_tokens ?? 0)) * IN + u.output_tokens * OUT; e.status = r.stop_reason;
          const t = r.content.filter((b) => b.type === 'text').at(-1)?.text ?? '';
          let answer = null; if (r.stop_reason === 'end_turn') try { answer = spec.schema.parse(JSON.parse(t)); } catch { /* no answer */ }
          e.in = u.input_tokens; e.cw = u.cache_creation_input_tokens; e.cr = u.cache_read_input_tokens; e.out = u.output_tokens;
          const out = { home, step, model: r.model, effort: spec.effort, stop: r.stop_reason, cost: e.cost, out: u.output_tokens, answer, text: answer ? undefined : t };
          write(file, out); write(book, ledger); return out;
        } catch (x) {
          const free = x.status !== undefined;
          if (free && [429, 500, 502, 503, 529].includes(x.status) && go < 5) { await new Promise((k) => setTimeout(k, go * 12_000)); continue; }
          e.cost = free ? 0 : worst; e.status = `failed ${x.status ?? ''} ${String(x.message).replace(/sk-ant-[\w-]+/g, '***').slice(0, 300)}`; write(book, ledger);
          if (free) throw new Error(`${step}: ${e.status}`);
          return { answer: null, stop: e.status, cost: worst };
        }
      }
    } finally { if (held) open--; leave(); }
  };
  const ask = async (step, home, spec, pictures, text) => { const r = await once(step, home, spec, pictures, text, 1); if (r.answer) return r; const q = await once(step, home, spec, pictures, text, 2); return { ...q, cost: q.cost + r.cost }; };
  return { ask, total };
}
