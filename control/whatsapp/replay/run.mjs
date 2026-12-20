// node control/whatsapp/replay/run.mjs [--root <checkout>] [--out <file.json>] [--only <text>] [--extra] [--verbose]
// Replays the 60 fixed scenarios of scenarios.mjs (--extra: the separate list of new ones) against the robot in `root` (default: this checkout) and prints the score.
// --list review|twice|worst|life|mismatch|resumes|sweep|speed|gateway|ways|outage|duoplus|starts|runs|random [--seed <first>] [--count <n>] [--slowest <ms>]: the generated orders of lists.mjs. --part 2/6: every
// sixth order from the second on, for several processes side by side. --quiet: only failures and the score.
// Free and offline: no phone, company, AI or network is contacted. What it cannot show is in README.md.
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { install } from './clock.mjs';

const arg = (name) => { const index = process.argv.indexOf(`--${name}`); return index > 0 ? process.argv[index + 1] : null; };
const root = resolve(arg('root') ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'));
const only = arg('only');
const verbose = process.argv.includes('--verbose');

install(Date.parse('2026-12-21T07:00:00Z'));
const { loadCode, replay } = await import('./world.mjs');
const { SCENARIOS, EXTRA, adbAfterKill, adbOnAtTheEnd, brokenRules, passed } = await import('./scenarios.mjs');
const lists = await import('./lists.mjs');
const generated = { surprises: () => lists.surprises({ seed: Number(arg('seed') ?? 1), withFaults: Number(arg('count') ?? 0) }), sweep: () => lists.sweep(), gateway: () => lists.gateway((arg('rates') ?? '0.02,0.04,0.1').split(',').map(Number), Number(arg('count') ?? 200), Number(arg('seed') ?? 1)), outage: () => lists.outage((arg('lengths') ?? '15,30,60,90,120,180').split(',').map(Number)), ways: () => lists.ways((arg('rates') ?? '0.016,0.02,0.04,0.1').split(',').map(Number), Number(arg('count') ?? 400), Number(arg('seed') ?? 1)), duoplus: () => lists.duoplus((arg('lengths') ?? '15,60,120').split(',').map(Number)), starts: () => lists.starts(), life: () => lists.life(), mismatch: () => lists.mismatch(), resumes: () => lists.resumes(arg('opms') ? arg('opms').split(',').map(Number) : undefined), review: () => lists.review(), twice: () => lists.twice(), worst: () => lists.worst(), runs: () => lists.runs(), speed: () => lists.speed(arg('opms') ? arg('opms').split(',').map(Number) : undefined), random: () => lists.random(Number(arg('seed') ?? 1), Number(arg('count') ?? 100), { slowest: Number(arg('slowest') ?? 5_000) }) };
const [part, parts] = (arg('part') ?? '1/1').split('/').map(Number);
const chosen = (arg('list') ? generated[arg('list')]() : process.argv.includes('--extra') ? EXTRA : SCENARIOS).filter((_, index) => index % parts === part - 1);
const code = await loadCode(root);
// --ai <file>: its default export answers instead of the free stand-in (a paid one lives outside the repo).
if (arg('ai')) code.ai = (await import(pathToFileURL(resolve(arg('ai'))).href)).default;

// --from number|question|closed: the orders that start on the welcome screen start there instead (lists.mjs starts()).
const FROM = { number: { start: 'phone_entry' }, question: { start: 'permission' }, closed: { start: 'permission', foreground: 'permission', orphan: true } };
if (arg('from') && !FROM[arg('from')]) throw new Error('--from number|question|closed');

const rows = [];
for (const planned of chosen) {
  const scenario = arg('from') && !planned.start ? { ...planned, ...FROM[arg('from')] } : planned;
  if (only && !scenario.name.includes(only)) continue;
  let result;
  try { result = await replay(code, scenario); } catch (error) { console.log(`HARNESS ERROR  ${scenario.name}: ${verbose ? error.stack : error.message}`); process.exitCode = 2; continue; }
  const ok = passed(result, scenario);
  const broken = brokenRules(result, scenario);
  rows.push({ name: scenario.name, group: scenario.group, from: scenario.from, want: String(scenario.want), ok, broken, ...result });
  const times = result.seconds.total !== null ? ` | total ${result.seconds.total} s, code to live ${result.seconds.codeToLive} s` : '';
  if (!ok || !process.argv.includes('--quiet')) console.log(`${ok ? 'PASS' : 'FAIL'}  ${scenario.name}  ->  ${result.state}${result.reason ? ` ${result.reason}` : ''}${times}${broken.length ? ` | BROKEN: ${broken.join('; ')}` : ''}`);
  if (verbose) {
    for (const entry of result.log) console.log(`      ${String(entry.t).padStart(7)}  ${entry.message}`);
    console.log(`      screens: ${result.screens.map((item) => `${item.screen}@${item.t}`).join(' ')}`);
    console.log(`      counts: ${JSON.stringify(result.counts)} problems: ${JSON.stringify(result.problems)}`);
  }
}
const groups = [...new Set(rows.map((row) => row.group))];
for (const group of groups) {
  const members = rows.filter((row) => row.group === group);
  console.log(`${group}: ${members.filter((row) => row.ok).length}/${members.length}`);
}
console.log(`SCORE ${rows.filter((row) => row.ok).length}/${rows.length}   rules broken in ${rows.filter((row) => row.broken.length).length}   by the ADB rule of before 20 Dec: ${rows.filter((row) => row.broken.length || adbOnAtTheEnd(row)).length}`);
const late = rows.reduce((sum, row) => sum + (row.lateResumes ?? 0), 0);
if (late) console.log(`resumes more than 15 minutes after the step's first stop: ${late}, in ${rows.filter((row) => row.lateResumes).length} orders`);
const killed = rows.map(adbAfterKill).filter((value) => value !== null);
if (killed.length) console.log(`ADB closed by the sweep after a killed server (counted as broken): ${killed.length}, at most ${Math.max(...killed)} s after the order's end`);
if (arg('out')) writeFileSync(arg('out'), JSON.stringify(rows, null, 1));
await code.pg.close();
process.exit(process.exitCode ?? 0);
