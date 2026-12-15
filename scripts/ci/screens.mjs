#!/usr/bin/env node
/**
 * Runs every rendered screen check (scripts/product/rendered/*.mjs) several at a time, for the cloud checks
 * (cloudbuild/checks.yaml, docs/deployment.md), or one part of the chosen ones on one of GitHub's machines
 * (.github/workflows/ci.yml, job `screens`: --only, one job after another; githubShards below makes the parts). Locally, `node scripts/product/check-design-screens.mjs` runs them one
 * after another; this runs exactly the same checks, each through that same runner with DESIGN_SCREEN_CHECKS=<one file>,
 * so each keeps its time limit, its Vite log and its failure report. Only the order and the number at once differ, and
 * a check too long for one machine (SPLIT below) runs as parts at once, which together run all of it.
 *
 *   node scripts/ci/screens.mjs [--jobs N] [--shard I/N] [--checks a.mjs,b.mjs] [--only 'a.mjs|legal.mjs (phone_ar)']
 *     --jobs N     N at once (default: a quarter of the cores, at least 2)
 *     --shard I/N  only part I of N (the cloud runs the parts on separate machines: cloudbuild/checks.yaml runs part
 *                  1 beside verify.mjs, cloudbuild/screens.yaml part 2); the parts together are every check, once
 *     --checks     only these checks (a ship's diff: the ones `node scripts/verify.mjs --screens` names); the parts
 *                  together are each of them once. A name that is not a check fails; an empty list runs none.
 *     --only       exactly these jobs, separated by | (a part of a split check by its job name, as jobsFor gives it):
 *                  one of GitHub's parts. A name that is no job fails; an empty list runs none. Not with --checks.
 *
 * Every file in the folder runs exactly once (across the parts; a split check's parts once each) and any failure fails
 * the run; nothing is retried or skipped, and no check's own time limits change. Each check's Vite keeps its prebundled
 * dependencies in a folder of its own (DESIGN_VITE_CACHE_DIR, read by vite.config.ts), so one server optimising again
 * never changes another's files. Those folders start as copies of a cache built once before the checks (`vite optimize`), so sixty servers do not each
 * bundle the same dependencies at the same moment: one for the app's own vite.config.ts, and one for each screen
 * configuration a check starts its server with (src/dev/screens/…/vite.config.mjs, named in the check), because Vite
 * keys its cache on the configuration (a plugin or alias of its own makes a cache built for another start again from
 * nothing: inventory-fullscreen.mjs ran out of time on that, build cf7eff54). Vite records each dependency's source
 * relative to the cache, so every cache folder sits directly in node_modules, as Vite's own does
 * (node_modules/.vite-screen-<check>, node_modules/.vite-screen-warm[-<configuration>]).
 * The slowest checks start first (SLOW below: seconds measured on the cloud machine), a few seconds apart, so the run
 * ends close to the slowest single check.
 */
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freeMb, stopMarked, whereTheDiskWent } from './disk-use.mjs';
import { recordUnreliable, unreliableLine } from './unreliable.mjs';
import { CHECK_GROUPS } from '../product/screen-groups.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const folder = join(root, 'scripts', 'product', 'rendered');
const runner = join(root, 'scripts', 'product', 'check-design-screens.mjs');

/**
 * Seconds on the cloud machines (E2_HIGHCPU_32, several at once; builds 654d9a5a and 7124142f, 6 Dec 2026). A check that
 * failed early there counts its passing time from build c5a1bc9e or, failing that, from a Mac run (marked est.); unknown
 * checks count as 120. They decide only the order and which part a check runs in, never whether it runs.
 */
export const SLOW = {
  // legal.mjs's four parts, measured on GitHub (run 49262128832, 14 Dec 2026; 820 s a width before).
  'legal.mjs (phone_ar)': 338, 'legal.mjs (phone_en)': 337,
  'legal.mjs (computer_ar)': 345, 'legal.mjs (computer_en)': 326, 'shell.mjs': 336,
  // marketing-controls.mjs's four layouts, measured on GitHub (run 49266419178, 14 Dec 2026; 710 s whole before).
  'marketing-controls.mjs (phone_ar)': 85, 'marketing-controls.mjs (phone_en)': 84,
  'marketing-controls.mjs (computer_ar)': 107, 'marketing-controls.mjs (computer_en)': 107,
  'dashboards.mjs': 323, 'inventory-nested.mjs': 303, 'chats.mjs': 300, 'records.mjs': 300 /* est. */, 'setup.mjs': 276,
  // property.mjs's twelve parts, measured on GitHub (run 49248300159, 14 Dec 2026).
  'property.mjs (phone_ar_work)': 294, 'property.mjs (phone_ar_money)': 409, 'property.mjs (phone_ar_leasing)': 464,
  'property.mjs (phone_en_work)': 288, 'property.mjs (phone_en_money)': 383, 'property.mjs (phone_en_leasing)': 446,
  'property.mjs (computer_ar_work)': 293, 'property.mjs (computer_ar_money)': 387, 'property.mjs (computer_ar_leasing)': 452,
  'property.mjs (computer_en_work)': 291, 'property.mjs (computer_en_money)': 395, 'property.mjs (computer_en_leasing)': 444,
  'public-pages.mjs': 251, 'people-plan.mjs': 220, 'procurement-depth.mjs': 194,
  'marketing.mjs': 193, 'marketing-plans.mjs': 90 /* est. */, 'finance-payees.mjs': 170, 'website.mjs': 156, 'hr-jobs.mjs': 150 /* est. */,
  'hr-settings.mjs': 143, 'account.mjs': 142, 'workspace-settings.mjs': 142, 'finance-costs.mjs': 138,
  'hr-availability.mjs': 133, 'hr-pay.mjs': 132, 'finance.mjs': 129, 'clientpage.mjs': 128, 'finance-exports.mjs': 126,
  'home.mjs': 124, 'company-admin.mjs': 121, 'forms.mjs': 121, 'files.mjs': 120, 'calling-onboarding.mjs': 118,
  'followups.mjs': 117, 'settings.mjs': 117, 'finance-controls.mjs': 108, 'hr-time-leave.mjs': 108,
  'hr-home-access.mjs': 97, 'salesreports.mjs': 86, 'procurementframe.mjs': 85, 'brokers.mjs': 84, 'pm-lease.mjs': 83,
  'financing.mjs': 67, 'finance-home.mjs': 64, 'clienttabs.mjs': 60 /* est. */, 'hr.mjs': 57,
  'whatsapp-line-order.mjs': 56, 'shared.mjs': 55, 'assistant.mjs': 54, 'procurement.mjs': 51,
  'property-buildings.mjs': 50, 'clientboard.mjs': 48, 'documents.mjs': 46, 'inventory.mjs': 45,
  'file-ai-settings.mjs': 43, 'pm-money.mjs': 40, 'studio.mjs': 32, 'managerboard.mjs': 32, 'mywork.mjs': 30,
  'whatsapp-official-s2.mjs': 29, 'inventory-fullscreen.mjs': 25, 'linkedin-comments.mjs': 12,
  // Measured on GitHub in the nightly run 49090782331 (13 Dec 2026), where they had stood at the 120 s guess: 743 s
  // together, not 1440. space.mjs from run 48081181863.
  'pm-places.mjs': 115, 'pm-owner-money.mjs': 111, 'property-repairs.mjs': 110, 'national-address.mjs': 99,
  'space.mjs': 99, 'standard-controls.mjs': 84, 'pm-board.mjs': 49, 'standard-task.mjs': 40, 'home-landing.mjs': 40,
  'pm-dashboard.mjs': 31, 'whatsapp-lines.mjs': 30, 'pm-nested-picker.mjs': 22, 'standard-chips.mjs': 12,
};

/**
 * Checks that run as several jobs at once. Each job runs one part of the same file, chosen by an environment variable
 * the check itself reads, and the parts together are the whole check: every assertion runs, once. legal.mjs took 27
 * minutes on the cloud machine (build 7124142f); its phone and computer widths are independent (LEGAL_WIDTHS).
 * A part's name is a word (letters, digits, _), as jobOf reads it.
 */
export const SPLIT = {
  // Its languages too (LEGAL_LANGS; owner, 14 Dec 2026: parts of about 8 minutes or less).
  'legal.mjs': Object.fromEntries(['phone', 'computer'].flatMap((width) => ['ar', 'en']
    .map((lang) => [`${width}_${lang}`, { LEGAL_WIDTHS: width, LEGAL_LANGS: lang }]))),
  // marketing-controls.mjs took about 12 minutes whole: its four layouts, each width and language
  // (MARKETING_CONTROLS_WIDTHS, MARKETING_CONTROLS_LANGS; owner, 14 Dec 2026: parts of about 8 minutes or less).
  'marketing-controls.mjs': Object.fromEntries(['phone', 'computer'].flatMap((width) => ['ar', 'en']
    .map((lang) => [`${width}_${lang}`, { MARKETING_CONTROLS_WIDTHS: width, MARKETING_CONTROLS_LANGS: lang }]))),
  // property.mjs ran past one check's 45 minutes whole (build 56a22563, 7 Dec 2026: stopped in its 1366 part after
  // about 41 minutes of 390): its widths and languages are independent (PROPERTY_WIDTHS, PROPERTY_LANGS), and so are its
  // three groups of pages (PROPERTY_GROUPS; owner, 14 Dec 2026: parts of about 8 minutes or less), so 12 parts.
  'property.mjs': Object.fromEntries(['phone', 'computer'].flatMap((width) => ['ar', 'en'].flatMap((lang) => Object
    .keys(CHECK_GROUPS['property.mjs'].groups)
    .map((group) => [`${width}_${lang}_${group}`, { PROPERTY_WIDTHS: width, PROPERTY_LANGS: lang, PROPERTY_GROUPS: group }])))),
};

/**
 * The jobs for these check files: a split check becomes one job per part, named like "legal.mjs (phone_ar)". `only` keeps,
 * for a check the screen map runs in some of its page groups ({ [file]: { variable, values } }, screen-map.mjs), the
 * parts whose `variable` is one of `values`.
 */
export function jobsFor(files, split = SPLIT, only = {}) {
  return files.flatMap((file) => (split[file]
    ? Object.entries(split[file]).filter(([, env]) => !only[file] || only[file].values.includes(env[only[file].variable]))
      .map(([part]) => `${file} (${part})`)
    : [file]));
}

/** A job's check file and the environment its part needs. */
export function jobOf(name, split = SPLIT) {
  const match = name.match(/^(\S+\.mjs) \((\w+)\)$/);
  if (!match) return { file: name, env: {} };
  const env = split[match[1]]?.[match[2]];
  if (!env) throw new Error(`Unknown part of a screen check: ${name}`);
  return { file: match[1], env };
}

/** Each part's share of the work: part 1 runs beside verify.mjs, so it takes less. */
export const SHARES = { 1: [1], 2: [0.4, 0.6] };

/** The checks in the order to start them: slowest first, then by name. */
export function order(names, slow = SLOW) {
  const seconds = (name) => slow[name] ?? 120;
  return [...names].sort((a, b) => seconds(b) - seconds(a) || a.localeCompare(b));
}

/** --checks a,b: those check files (each must exist), [] for an empty list, or null when not given. */
export function checksFrom(args, files) {
  const i = args.indexOf('--checks');
  if (i === -1) return null;
  if (i + 1 >= args.length) throw new Error('--checks takes a comma-separated list of check files (empty for none).');
  const names = String(args[i + 1]).split(',').map((name) => name.trim()).filter(Boolean);
  const unknown = names.filter((name) => !files.includes(name));
  if (unknown.length) throw new Error(`--checks names no check in scripts/product/rendered: ${unknown.join(', ')}`);
  return [...new Set(names)];
}

/** --only 'a|b (part)': those jobs (each a job of a check file that exists), [] for an empty list, or null when not given. */
export function onlyFrom(args, files, split = SPLIT) {
  const i = args.indexOf('--only');
  if (i === -1) return null;
  if (i + 1 >= args.length) throw new Error('--only takes job names separated by | (empty for none).');
  const names = String(args[i + 1]).split('|').map((name) => name.trim()).filter(Boolean);
  const known = new Set(jobsFor(files, split));
  const unknown = names.filter((name) => !known.has(name));
  if (unknown.length) throw new Error(`--only names no screen check job: ${unknown.join(', ')}`);
  return [...new Set(names)];
}

/**
 * About how much of SLOW's seconds one of GitHub's parts gets: about 8 minutes, one job after another (owner, 14 Dec
 * 2026: "Target parts of about 8 min or less. Use at most about 12 machines per run"; 15 minutes until then). On GitHub
 * (run 47774064862, 7 Dec 2026, in the browser image) each job took about its SLOW seconds (median 1.06 of them; all 66
 * jobs 15,598 s), plus about a minute a part to start, pull the image, install and build its pages. It decides only how
 * the chosen jobs are grouped, never whether one runs; a job longer than this runs alone (none is since the long
 * checks run in parts, 14 Dec 2026).
 */
export const SHARD_SECONDS = 480;

/**
 * At most this many parts (machines) for one run (owner, 14 Dec 2026). When the chosen jobs need more parts of
 * SHARD_SECONDS, they go into this many longer ones instead, each job, slowest first, to the part with the least work.
 */
export const MAX_PARTS = 12;

/**
 * The nightly run's parts (and a run started by hand, unless asked for ship-sized parts): about 45 minutes each, so all
 * 62 checks take 6 machines, not 15. Nobody waits for it at night, and each part costs about 2 minutes to clear the disk,
 * pull the image and install, plus GitHub rounding each job up to a whole minute, so fewer parts cost fewer minutes
 * (coordinator, 7 Dec 2026, BW-2) and leave more of the account's machines free for a release meanwhile. A part stays
 * well under the screens job's 90-minute limit; each check keeps its own 45-minute limit.
 */
export const NIGHTLY_SHARD_SECONDS = 2700;

/**
 * GitHub's parts of these jobs: the slowest first, each into the first part it still fits in, else a new one; a job
 * longer than a part runs alone. More than `max` parts that way, and the jobs go into `max` parts instead, each to the
 * part with the least work (MAX_PARTS). [{ name: 'I/N', jobs: 'a.mjs|b.mjs' }]; the parts together are every job once,
 * and the same jobs always give the same parts. No jobs, no parts.
 */
export function githubShards(names, { seconds = SHARD_SECONDS, slow = SLOW, max = MAX_PARTS } = {}) {
  const jobs = order([...new Set(names)], slow);
  const cost = (name) => slow[name] ?? 120;
  let parts = [];
  for (const name of jobs) {
    const part = parts.find((p) => p.load + cost(name) <= seconds);
    if (part) { part.load += cost(name); part.jobs.push(name); } else parts.push({ load: cost(name), jobs: [name] });
  }
  if (parts.length > max) {
    parts = Array.from({ length: max }, () => ({ load: 0, jobs: [] }));
    for (const name of jobs) {
      const part = parts.reduce((least, p) => (p.load < least.load ? p : least));
      part.load += cost(name);
      part.jobs.push(name);
    }
  }
  return parts.map((part, i) => ({ name: `${i + 1}/${parts.length}`, jobs: part.jobs.join('|') }));
}

/** --shard I/N: { index, count }, or null for every check. */
export function shardFrom(args) {
  const i = args.indexOf('--shard');
  if (i === -1) return null;
  const match = String(args[i + 1] ?? '').match(/^(\d+)\/(\d+)$/);
  const index = Number(match?.[1]);
  const count = Number(match?.[2]);
  if (!match || !SHARES[count] || index < 1 || index > count) throw new Error(`--shard takes I/N with N in ${Object.keys(SHARES).join(', ')}.`);
  return { index, count };
}

/**
 * The checks of part `index` of `count`: the slowest first, each to the part with the least work for its share (a tie
 * goes to the bigger share). The same names always give the same parts, and the parts together are every name once.
 */
export function shardOf(names, index, count, slow = SLOW) {
  const shares = SHARES[count];
  const load = shares.map(() => 0);
  const parts = shares.map(() => []);
  for (const name of order(names, slow)) {
    const seconds = slow[name] ?? 120;
    let best = 0;
    for (let p = 1; p < shares.length; p++) {
      const ratio = load[p] / shares[p] - load[best] / shares[best];
      if (ratio < 0 || (ratio === 0 && shares[p] > shares[best])) best = p;
    }
    load[best] += seconds;
    parts[best].push(name);
  }
  return parts[index - 1];
}

/** Each check's own Vite cache folder: directly in node_modules, beside Vite's own. */
export const cacheFor = (name) => join(root, 'node_modules', `.vite-screen-${name.replace(/\.mjs\b/, '').replace(/[^a-z0-9-]+/gi, '-').replace(/-+$/, '')}`);
const WARM = join(root, 'node_modules', '.vite-screen-warm');
const STAGGER_MS = 3000;

/**
 * The screen configuration a check starts its Vite server with (the one src/dev/screens/…vite.config.mjs its file
 * names), null for the app's own vite.config.ts, or false when it names more than one: no warm cache fits both, so its
 * job starts from an empty folder and its servers bundle their dependencies themselves (slower, never wrong).
 */
export function screenConfigOf(source) {
  const named = [...new Set(source.match(/src\/dev\/screens\/[\w./-]*vite\.config\.mjs/g) ?? [])];
  return named.length > 1 ? false : named[0] ?? null;
}

/** The warm cache folder for a configuration (null: the app's own; false: none). */
export const warmFor = (config) => (config === false ? null : config ? `${WARM}-${config.replace(/^src\/dev\/screens\//, '').replace(/vite\.config\.mjs$/, '').replace(/[^a-z0-9]+/gi, '-').replace(/-+$/, '')}` : WARM);

const checkConfig = (name) => screenConfigOf(readFileSync(join(folder, jobOf(name).file), 'utf8'));

/**
 * Builds the dependency caches the checks start from: the app's own, then one for each screen configuration the jobs
 * use (each starting as a copy of the app's, so a configuration Vite keys the same way keeps it as it is). Seconds taken.
 */
async function warmCaches(names) {
  const started = Date.now();
  const vite = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  const build = (config) => new Promise((resolve, reject) => {
    const dir = warmFor(config);
    const child = spawn(process.execPath, [vite, 'optimize', ...(config ? ['--config', config] : [])], { cwd: root, env: { ...process.env, DESIGN_VITE_CACHE_DIR: dir }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0 && existsSync(join(dir, 'deps', '_metadata.json'))) resolve();
      else reject(new Error(`Could not build the Vite dependency cache for ${config ?? 'vite.config.ts'}:\n${output.trim()}`));
    });
  });
  removeWarm();
  await build(null);
  const configs = [...new Set(names.map(checkConfig).filter(Boolean))];
  for (const config of configs) cpSync(WARM, warmFor(config), { recursive: true });
  // Every build finishes before a failure is raised, so nothing is still writing a warm folder while it is removed.
  const failed = (await Promise.allSettled(configs.map(build))).find((outcome) => outcome.status === 'rejected');
  if (failed) throw failed.reason;
  return { seconds: (Date.now() - started) / 1000, configs };
}

function removeWarm() {
  const modules = join(root, 'node_modules');
  for (const name of readdirSync(modules)) if (name === '.vite-screen-warm' || name.startsWith('.vite-screen-warm-')) rmSync(join(modules, name), { recursive: true, force: true });
}

export function jobsFrom(args, cores = cpus().length) {
  const i = args.indexOf('--jobs');
  const jobs = i === -1 ? Math.max(2, Math.floor(cores / 4)) : Number(args[i + 1]);
  if (!Number.isInteger(jobs) || jobs < 1) throw new Error('--jobs takes a whole number from 1 up.');
  return jobs;
}

// ---- The disk each check takes ------------------------------------------------------------------------------------
// In run 47822624498 (7 Dec 2026) chats.mjs and clientpage.mjs each took about 30 GB of a GitHub machine's disk in about
// two minutes, and the browser, whose shared memory lives in files under /tmp there, failed its requests
// (scripts/ci/disk-use.mjs). So each check's line says the free disk before it, its lowest while it ran, after it, and
// after its Vite cache folder was removed; a check that takes DISK_TAKEN_MB or more also says where it went, each time
// it takes that much again. With several checks at once (--jobs above 1) they share the disk, so a reading is theirs together.
//
// The browser's processes can outlive their check and keep its disk: in run 47833902129 the check after
// pm-owner-money.mjs started with 19 GB still held, and legal.mjs's 11 GB stayed held for about 27 minutes, two checks
// later. Every process a check starts inherits CHECK_MARK (the browser's own included), so when the check has ended,
// whatever still carries its mark is stopped before the next one starts; its line says what was stopped. Only that
// check's processes carry its mark, so this never touches another check running at the same time.
export const CHECK_MARK = 'DESIGN_SCREEN_CHECK_RUN';
let checkRuns = 0;
const DISK_SAMPLE_MS = 2000;
export const DISK_TAKEN_MB = 4096;
const DISK_LOOKS = 4;

/** The folders a check writes: the temporary folder's entries, the Vite cache folders, and the browser's caches. */
function checkFolders() {
  const folders = ['/dev/shm', join(process.env.HOME ?? '/root', '.cache')];
  for (const [dir, keep] of [[tmpdir(), () => true], [join(root, 'node_modules'), (name) => name.startsWith('.vite')]]) {
    try { for (const name of readdirSync(dir)) if (keep(name)) folders.push(join(dir, name)); } catch { /* none */ }
  }
  return folders;
}

/** Watches the free disk while a check runs; stop() gives its line and what it found. */
export function watchDisk({ sample = () => freeMb(root), look = () => whereTheDiskWent(checkFolders()), every = DISK_SAMPLE_MS, now = Date.now } = {}) {
  const started = now();
  const before = sample();
  let lowest = before;
  let looks = 0;
  const found = [];
  const read = () => {
    const free = sample();
    if (free === null || before === null) return free;
    if (free < lowest) lowest = free;
    if (looks < DISK_LOOKS && before - free >= DISK_TAKEN_MB * (looks + 1)) {
      looks += 1;
      found.push(`  at ${Math.round((now() - started) / 1000)} s it had taken ${before - free} MB (${free} MB free):`, ...look());
    }
    return free;
  };
  const timer = every ? setInterval(read, every) : null;
  timer?.unref?.();
  return {
    read,
    stop(afterCacheRemoved) {
      if (timer) clearInterval(timer);
      const after = read();
      const removed = afterCacheRemoved();
      const mb = (value) => (value === null ? 'unknown' : `${value} MB`);
      return { line: `disk free ${mb(before)} before, lowest ${mb(lowest)}, ${mb(after)} after, ${mb(removed)} once cleared`, found };
    },
  };
}

/** What a check left running, as its line says it: '; stopped 12 processes it left running (chrome 11, node 1)'. */
export function leftOver(stopped) {
  if (!stopped.length) return '';
  const counts = new Map();
  for (const { name } of stopped) counts.set(name, (counts.get(name) ?? 0) + 1);
  const names = [...counts].sort((a, b) => b[1] - a[1]).map(([name, count]) => `${name} ${count}`).join(', ');
  return `; stopped ${stopped.length} process${stopped.length === 1 ? '' : 'es'} it left running (${names})`;
}

/**
 * --evidence <folder> (GitHub's branch checks; owner, 14 Dec 2026: "The branch check saves screenshots per checked
 * screen as an artifact and writes a short evidence summary, so reviewers read evidence instead of running tests"):
 * each check's pictures (scripts/ci/screen-evidence.mjs) and its output in a folder of its own, and SUMMARY.md.
 */
let evidenceRoot = '';
export const evidenceFolder = (name) => name.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'check';

/** The short summary reviewers read: each check's result, the screens it reported passed, its pictures and time. */
export function evidenceSummary(results, { head = '', pictures = () => 0 } = {}) {
  const rows = [...results].sort((a, b) => a.name.localeCompare(b.name)).map((r) => {
    const screens = (r.output.match(/^ok\s+[^:\n]{1,120}:/gm) ?? []).length;
    const result = r.ok ? (r.first ? 'passed on its retry (unreliable)' : 'passed') : 'FAILED';
    return `| ${r.name} | ${result} | ${screens} | ${pictures(r.name)} | ${Math.round(r.seconds)} s |`;
  });
  return [
    `### Screen check evidence${head ? ` for ${head.slice(0, 12)}` : ''}`,
    '',
    '| Check | Result | Screens reported passed | Pictures | Time |',
    '|---|---|---:|---:|---:|',
    ...rows,
    '',
    "Pictures and each check's full output are in this run's `evidence-*` artifacts, a folder per check. A picture is named after the screen its \"ok\" line names, or `closing-<page>` for how a page ended.",
    '',
  ].join('\n');
}

function writeEvidence(results) {
  if (!evidenceRoot) return;
  mkdirSync(evidenceRoot, { recursive: true });
  const pictures = (name) => {
    try { return readdirSync(join(evidenceRoot, evidenceFolder(name))).filter((file) => file.endsWith('.jpg')).length; } catch { return 0; }
  };
  for (const r of results) {
    const dir = join(evidenceRoot, evidenceFolder(r.name));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'output.txt'), `${r.first ? `----- first run (failed) -----\n${r.first.output}\n----- the retry -----\n` : ''}${r.output}`);
  }
  writeFileSync(join(evidenceRoot, 'SUMMARY.md'), evidenceSummary(results, { head: process.env.DESIGN_PREVIEW_HEAD ?? '', pictures }));
}

function runOne(name) {
  const cacheDir = cacheFor(name);
  const { file, env: part } = jobOf(name);
  rmSync(cacheDir, { recursive: true, force: true });
  const warm = warmFor(checkConfig(name));
  if (warm) cpSync(warm, cacheDir, { recursive: true });
  return new Promise((resolve) => {
    const started = Date.now();
    const mark = `${process.pid}-${(checkRuns += 1)}`;
    const evidenceDir = evidenceRoot ? join(evidenceRoot, evidenceFolder(name)) : '';
    // A retry's pictures replace the first run's.
    if (evidenceDir) rmSync(evidenceDir, { recursive: true, force: true });
    const env = { ...process.env, ...part, DESIGN_SCREEN_CHECKS: file, DESIGN_VITE_CACHE_DIR: cacheDir, [CHECK_MARK]: mark, ...(evidenceDir ? { DESIGN_EVIDENCE_DIR: evidenceDir } : {}) };
    const disk = watchDisk();
    const child = spawn(process.execPath, [runner], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    const finish = (result) => {
      let stopped = [];
      const { line, found } = disk.stop(() => {
        stopped = stopMarked(CHECK_MARK, mark);
        rmSync(cacheDir, { recursive: true, force: true });
        return freeMb(root);
      });
      resolve({ ...result, disk: `${line}${leftOver(stopped)}`, diskFound: found });
    };
    child.once('error', (error) => finish({ name, ok: false, seconds: (Date.now() - started) / 1000, output: `${output}\n${error.message}` }));
    child.once('close', (code, signal) => finish({ name, ok: code === 0, seconds: (Date.now() - started) / 1000, output: output + (code === 0 ? '' : `\nexit ${code ?? signal}`) }));
  });
}

async function main(args) {
  const jobs = jobsFrom(args);
  // One more run of a check that failed (owner, 14 Dec 2026: "One automatic retry of a failed job only"; GitHub's
  // parts pass --retry). Twice failed is a failure; passed the second time is a pass written to the unreliable-checks
  // log (scripts/ci/unreliable.mjs), which the weekly summary counts. Nothing in the check changes between the runs.
  const retry = args.includes('--retry');
  const e = args.indexOf('--evidence');
  if (e >= 0) {
    evidenceRoot = args[e + 1] && !args[e + 1].startsWith('--') ? args[e + 1] : '';
    if (!evidenceRoot) throw new Error('--evidence takes the folder for the pictures and the summary.');
  }
  const shard = shardFrom(args);
  const files = readdirSync(folder).filter((name) => name.endsWith('.mjs'));
  if (!files.length) throw new Error('No checks found in scripts/product/rendered.');
  const chosen = checksFrom(args, files);
  const only = onlyFrom(args, files);
  if (chosen && only) throw new Error('--checks and --only each choose the checks; give one.');
  const every = order(only ?? jobsFor(chosen ?? files));
  const names = shard ? shardOf(every, shard.index, shard.count) : every;
  if (!names.length) {
    console.log(`No screen check jobs${shard ? ` in part ${shard.index} of ${shard.count}` : ''} (${chosen || only ? `${(chosen ?? only).length} chosen` : 'none found'}).`);
    console.log('Design screen checks passed (none here).');
    return;
  }
  console.log(`${names.length} screen check jobs${shard ? ` (part ${shard.index} of ${shard.count}; ${every.length} in all)` : ''}, ${jobs} at a time on ${cpus().length} cores.`);
  const queue = [...names];
  const results = [];
  let started = Date.now();
  try {
    const warm = await warmCaches(names);
    console.log(`Shared Vite dependency caches built in ${warm.seconds.toFixed(1)} s (vite.config.ts${warm.configs.map((config) => `, ${config}`).join('')}).`);
    started = Date.now();
    await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async (_, slot) => {
      await new Promise((resolve) => setTimeout(resolve, slot * STAGGER_MS));
      for (let name = queue.shift(); name; name = queue.shift()) {
        let result = await runOne(name);
        if (!result.ok && retry) {
          console.log(`FAIL ${name} (${result.seconds.toFixed(0)} s; ${result.disk}), so it runs once more (--retry)\n----- ${name}, first run -----\n${result.output.trim()}\n----- end ${name}, first run -----`);
          const again = await runOne(name);
          result = { ...again, seconds: result.seconds + again.seconds, first: result };
        }
        results.push(result);
        const minutes = ((Date.now() - started) / 60_000).toFixed(1);
        const found = result.diskFound.length ? `\n${result.diskFound.join('\n')}` : '';
        if (result.ok) {
          const retried = result.first ? '; passed on its retry: unreliable' : '';
          console.log(`ok   ${name} (${result.seconds.toFixed(0)} s, ${results.length}/${names.length} done at ${minutes} min; ${result.disk}${retried})${found}`);
        } else {
          console.log(`FAIL ${name} (${result.seconds.toFixed(0)} s, ${results.length}/${names.length} done at ${minutes} min; ${result.disk})${found}\n----- ${name} -----\n${result.output.trim()}\n----- end ${name} -----`);
        }
      }
    }));
  } finally {
    removeWarm();
  }
  const ran = results.map((r) => r.name).sort();
  if (ran.length !== names.length || ran.some((name, i) => name !== [...names].sort()[i])) {
    throw new Error('Not every screen check job ran exactly once.');
  }
  const unreliable = results.filter((r) => r.ok && r.first).map((r) => unreliableLine('screens', r.name, r.first.output));
  recordUnreliable(unreliable);
  if (unreliable.length) console.log(`Unreliable (failed, then passed on the one retry): ${unreliable.length}\n${unreliable.join('\n')}`);
  writeEvidence(results);
  console.log(`Seconds per check: ${JSON.stringify(Object.fromEntries(results.map((r) => [r.name, Math.round(r.seconds)]).sort((a, b) => b[1] - a[1])))}`);
  const failed = results.filter((r) => !r.ok).map((r) => r.name);
  const total = ((Date.now() - started) / 60_000).toFixed(1);
  if (failed.length) {
    console.error(`FAIL design screen checks: ${failed.length} of ${names.length} failed in ${total} min: ${failed.join(', ')}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Design screen checks passed (${names.length}) in ${total} min.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
