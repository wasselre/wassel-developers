/**
 * Stage 3 harness, part 1 (9 Dec 2026): index what real customers wrote and test the rules before the AI on it.
 * Reads the old-CRM export on this PC (never in the repo): chat_messages.csv (customer texts and voice-note
 * transcripts) and call_logs.csv (call transcripts, both speakers mixed, used for the greeting index only).
 * No AI, no network. Writes to the output folder:
 *   index-openers.tsv   the first 1–3 words of customer messages, by number of chats, and whether the built-in
 *                       greeting list covers them
 *   index-ngrams.tsv    1–3 word phrases across all customer messages, by number of chats
 *   index-call-greetings.tsv  greeting phrases heard in calls
 *   rules-report.json   per rule: how many real messages it caught, and samples to review by eye
 * Digits of 6+ are masked; names are not printed beyond what a short phrase holds.
 *
 * Run: node node_modules/esbuild/bin/esbuild scripts/ai-lab/rules-on-real-chats.ts --bundle --platform=node --format=esm --outfile=<tmp>/r.mjs && node <tmp>/r.mjs <export-dir> <out-dir>
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { DEFAULT_ASSISTANT_RULES, isBareGreetingBy, optOutMatch, handoverMatches, brokerMatch } from '../../src/lib/whatsappAgent/rules';
import { BUILT_IN_GREETINGS, EXTRA_OPT_OUT_PHRASES } from '../../src/lib/whatsappAgent/builtInWords';
import { DEFAULT_OPT_OUT_PHRASES } from '../../src/lib/whatsappAgent/rules';
import { foldForTopics } from '../../src/lib/whatsappAgent/settings';

const [exportDir, outDir] = process.argv.slice(2);
if (!exportDir || !outDir) throw new Error('usage: <export-dir> <out-dir>');
mkdirSync(outDir, { recursive: true });

function* rows(t: string): Generator<string[]> {
  let f: string[] = []; let v = ''; let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (q) { if (c === '"') { if (t[i + 1] === '"') { v += '"'; i++; } else q = false; } else v += c; }
    else if (c === '"') q = true; else if (c === ',') { f.push(v); v = ''; } else if (c === '\n') { f.push(v); yield f; f = []; v = ''; } else if (c !== '\r') v += c;
  }
}
const table = (file: string) => { const it = rows(readFileSync(`${exportDir}/${file}`, 'utf8')); const head = it.next().value as string[]; return { col: (n: string) => head.indexOf(n), it }; };
const clean = (s: string) => foldForTopics(s).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
const mask = (s: string) => s.replace(/\d{6,}/g, '#').slice(0, 160);

// ---- customer messages: texts and voice-note transcripts
const msgs: Array<{ chat: string; raw: string; voice: boolean }> = [];
{ const { col, it } = table('chat_messages.csv');
  for (const r of it) {
    if (r[col('flow')] !== 'in') continue;
    const body = r[col('body')] ?? ''; const tr = r[col('transcript')] ?? '';
    if (r[col('kind')] === 'text' && body.trim()) msgs.push({ chat: r[col('chat_wid')]!, raw: body, voice: false });
    else if (tr.trim()) msgs.push({ chat: r[col('chat_wid')]!, raw: tr, voice: true });
  } }
const chats = new Set(msgs.map((m) => m.chat)).size;

// ---- index: openers and n-grams, counted by chats
const byChats = () => new Map<string, Set<string>>();
const openers = byChats(); const grams = byChats();
const add = (m: Map<string, Set<string>>, k: string, chat: string) => { if (!k) return; const s = m.get(k) ?? new Set(); s.add(chat); m.set(k, s); };
for (const m of msgs) {
  const w = clean(m.raw).split(' ').filter(Boolean).filter((x) => !/^\d+$/.test(x));
  for (let n = 1; n <= 3; n++) if (w.length >= n) add(openers, w.slice(0, n).join(' '), m.chat);
  for (let n = 1; n <= 3; n++) for (let i = 0; i + n <= w.length; i++) add(grams, w.slice(i, i + n).join(' '), m.chat);
}
const greetSet = new Set(BUILT_IN_GREETINGS.map(clean));
const ranked = (m: Map<string, Set<string>>, min: number) => [...m].map(([k, s]) => [k, s.size] as const).filter(([, n]) => n >= min).sort((a, b) => b[1] - a[1]);
writeFileSync(`${outDir}/index-openers.tsv`, 'chats\tphrase\tbuilt_in_greeting\n' + ranked(openers, 3).map(([k, n]) => `${n}\t${mask(k)}\t${greetSet.has(k) ? 'yes' : ''}`).join('\n'));
writeFileSync(`${outDir}/index-ngrams.tsv`, 'chats\tphrase\n' + ranked(grams, 5).map(([k, n]) => `${n}\t${mask(k)}`).join('\n'));

// ---- calls: greeting phrases heard (both speakers), counted by calls
const callGreetings = new Map<string, number>();
{ const { col, it } = table('call_logs.csv'); let calls = 0;
  for (const r of it) {
    const raw = r[col('transcription')] ?? ''; if (!raw.startsWith('{')) continue;
    let text = ''; try { text = String(JSON.parse(raw).text ?? ''); } catch { continue; }
    calls++; const c = ` ${clean(text)} `;
    for (const g of greetSet) if (g.length > 2 && c.includes(` ${g} `)) callGreetings.set(g, (callGreetings.get(g) ?? 0) + 1);
  }
  writeFileSync(`${outDir}/index-call-greetings.tsv`, `calls with a transcript: ${calls}\ncalls\tgreeting\n` + [...callGreetings].sort((a, b) => b[1] - a[1]).map(([g, n]) => `${n}\t${g}`).join('\n')); }

// ---- the rules on every real message
const hits: Record<string, string[]> = { greeting: [], opt_out: [], broker: [] };
for (const m of msgs) {
  const t = m.raw;
  if (isBareGreetingBy(DEFAULT_ASSISTANT_RULES, t)) hits.greeting!.push(t);
  if (optOutMatch(DEFAULT_ASSISTANT_RULES, t)) { const f = foldForTopics(t); const why = [...DEFAULT_OPT_OUT_PHRASES, ...EXTRA_OPT_OUT_PHRASES].filter((w) => f.includes(foldForTopics(w))); hits.opt_out!.push(`[${why.join('|') || 'exact'}] ` + t); }
  if (brokerMatch({ ...DEFAULT_ASSISTANT_RULES, broker: { enabled: true, words: [] } }, t)) hits.broker!.push(t);
  for (const h of handoverMatches(DEFAULT_ASSISTANT_RULES, t)) (hits[`handover_${h.trigger}`] ??= []).push(t);
}
// Greeting-like messages the rule did NOT catch: short, and starting with a greeting word. Reviewed by eye.
const missedGreetings = msgs.filter((m) => { const c = clean(m.raw); const w = c.split(' '); return w.length <= 5 && [...greetSet].some((g) => c.startsWith(g)) && !isBareGreetingBy(DEFAULT_ASSISTANT_RULES, m.raw); }).map((m) => m.raw);
const sample = (a: string[]) => [...new Set(a.map(mask))].slice(0, 25);
const codes = (a: string[]) => a.slice(0, 6).map((x) => JSON.stringify(x));
const report = {
  source: { customer_messages: msgs.length, voice_note_transcripts: msgs.filter((m) => m.voice).length, chats },
  rules: Object.fromEntries(Object.entries(hits).map(([k, a]) => [k, { messages: a.length, samples: sample(a) }])),
  greeting_like_not_caught: { messages: missedGreetings.length, samples: sample(missedGreetings), raw: codes(missedGreetings) },
};
writeFileSync(`${outDir}/rules-report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ...report.source, caught: Object.fromEntries(Object.entries(report.rules).map(([k, v]) => [k, v.messages])), greeting_like_not_caught: missedGreetings.length }));
