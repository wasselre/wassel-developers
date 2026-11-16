/**
 * Sales V1 S5: Claude Haiku 5.5 against today's model for the client summary (Kimi K3) and for
 * translation (DeepSeek), on the same ~5 examples. Default is a dry run: token and cost estimates,
 * no call. --live --yes-spend makes the calls (owner's approval; KIMI_API_KEY, DEEPSEEK_API_KEY and
 * APP_ANTHROPIC_API_KEY in the environment) and prints both answers side by side with format checks
 * and time. Nothing is switched: the owner reads the answers and decides.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { SUMMARY_EXAMPLES, TRANSLATION_EXAMPLES } from './examples.js';

const args = process.argv.slice(2);
const what = args[0];
const opt = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const live = args.includes('--live');
if (what !== 'client-summary' && what !== 'translation') { console.error('usage: run.ts client-summary|translation [--examples file.json] [--live --yes-spend] [--out file]'); process.exit(2); }
if (live && !args.includes('--yes-spend')) { console.error('Live mode spends money: run it only with the owner\'s approval, adding --yes-spend.'); process.exit(2); }

// USD per million tokens (input, output) as in the price book (docs/ai-billing.md); estimates only.
const PRICE: Record<string, [number, number]> = { 'kimi-k3': [3, 15], 'deepseek-chat': [0.3, 1.2], 'claude-haiku-5-5': [0.1, 0.5] };
const usd = (m: string, i: number, o: number) => ((PRICE[m]?.[0] ?? NaN) * i + (PRICE[m]?.[1] ?? NaN) * o) / 1e6;
const tokens = (s: string) => Math.ceil(s.length / 2.5);
const examples = opt('examples') ? JSON.parse(readFileSync(opt('examples')!, 'utf8')) : what === 'client-summary' ? SUMMARY_EXAMPLES : TRANSLATION_EXAMPLES;
const summaryFormat = (s: string) => ({ lines: s.split('\n').filter((l) => l.trim()).length, labelled: ['**الوضع:**', '**آخر ما حدث:**', '**التالي:**'].every((l) => s.includes(l)) });

const rows: Record<string, unknown>[] = [];
if (what === 'client-summary') {
  const ai = await import('../../api/_lib/clientSummaryAi.js');
  for (const ex of examples) {
    const user = ai.summaryUserContent('ar', ex.facts);
    const inTok = tokens(ai.SYSTEM_PROMPT + user);
    if (!live) { rows.push({ id: ex.id, input_tokens_est: inTok, today_usd_est: usd('kimi-k3', inTok, 1200), haiku_usd_est: usd('claude-haiku-5-5', inTok, 600) }); continue; }
    const call = { system: ai.SYSTEM_PROMPT, user, thinking: false, callSite: 'scripts/ai-compare', operation: 'compare' };
    const t1 = Date.now(); const kimi = await ai.kimiK3Summary(call).catch((e: Error) => `ERROR ${e.message}`); const kimiMs = Date.now() - t1;
    const t2 = Date.now(); const haiku = await ai.haikuSummary(call).catch((e: Error) => `ERROR ${e.message}`); const haikuMs = Date.now() - t2;
    rows.push({ id: ex.id, kimi, kimiMs, kimiFormat: summaryFormat(kimi), haiku, haikuMs, haikuFormat: summaryFormat(haiku) });
  }
} else {
  const tp = await import('../../worker/src/lib/translateProvider.js');
  for (const ex of examples) {
    const inTok = tokens(JSON.stringify(ex.items)) + 600;
    if (!live) { rows.push({ id: ex.id, input_tokens_est: inTok, today_usd_est: usd('deepseek-chat', inTok, inTok), haiku_usd_est: usd('claude-haiku-5-5', inTok, inTok * 2) }); continue; }
    const items = ex.items.map((it: { i: number; kind: string; target: 'ar' | 'en'; src: string }) => ({ id: String(it.i), text: it.src,
      treatment: it.kind === 'name' ? 'transliterate' as const : 'translate' as const, targetLang: it.target, mixedSource: it.kind === 'mixed' }));
    const key = { deepseekKey: process.env.DEEPSEEK_API_KEY ?? null, anthropicKey: process.env.APP_ANTHROPIC_API_KEY ?? '' };
    const t1 = Date.now(); const ds = await tp.translateItems({ ...key, primary: 'deepseek' }, items); const dsMs = Date.now() - t1;
    const t2 = Date.now(); const hk = await tp.translateItems({ ...key, primary: 'haiku55' }, items); const hkMs = Date.now() - t2;
    rows.push({ id: ex.id, source: items.map((i) => i.text), deepseek: [...ds.values()], dsMs, haiku: [...hk.values()], hkMs });
  }
}
console.log(JSON.stringify(rows, null, 2));
if (!live) {
  const sum = (k: string) => rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);
  console.log(`\nDry run, no call made. Estimated cost of a live run of ${rows.length} examples: today's model $${sum('today_usd_est').toFixed(4)}, Haiku 5.5 $${sum('haiku_usd_est').toFixed(4)}.`);
}
const out = opt('out'); if (out) writeFileSync(out, JSON.stringify(rows, null, 2));
