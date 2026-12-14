#!/usr/bin/env node
/**
 * GitHub Actions over the last week, in one short page (owner, 14 Dec 2026: "a weekly usage summary (minutes, run
 * times, unreliable checks)"). The workflow .github/workflows/weekly-usage.yml runs it every Sunday with its own
 * read-only token and puts the page in that run's summary; anyone can run it the same way with the gh CLI signed in.
 *
 *   node scripts/ci/weekly-usage.mjs [--days 7] [--repo owner/name]
 *
 * It reads, through `gh api`: every workflow run started in those days and its jobs (all attempts), and the
 * `unreliable-*` artifacts the checks leave when a check failed and then passed on its one retry (scripts/ci/unreliable.mjs,
 * written by scripts/ci/screens.mjs and scripts/ci/unit-tests.mjs). Machine minutes are the jobs' own start-to-end times, skipped jobs
 * excluded; a run's time is from its start to its end. It writes nothing anywhere but the page.
 */
import { execFile } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const DEFAULT_REPO = 'wasselre/wassel-developers';

/** What a run was for: a branch check, main, the nightly run, a run by hand, or another workflow's. */
export function kindOf(run) {
  if (!/(^|\/)ci\.yml$/.test(run.path ?? '')) return run.name ?? 'other workflow';
  if (run.event === 'schedule') return 'nightly';
  if (run.event === 'workflow_dispatch') return 'by hand';
  if (run.event === 'pull_request') return 'pull request';
  if (run.event === 'push' && run.head_branch?.startsWith('check/')) return 'branch check';
  if (run.event === 'push' && run.head_branch === 'main') return 'main';
  return `other (${run.event})`;
}

const seconds = (from, to) => (from && to ? Math.max(0, (Date.parse(to) - Date.parse(from)) / 1000) : null);

/** The value below which the given share of the values lie (nearest rank), or null for none. */
export function percentile(values, share) {
  const sorted = values.filter((v) => v !== null).sort((a, b) => a - b);
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(share * sorted.length) - 1))];
}

const minutes = (s) => (s === null ? '–' : s < 60 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1)} min`);

/** A job's name without its matrix values, so the parts of one job are counted together ("unit tests 2/4" → "unit tests"). */
export const jobGroup = (name) => name.replace(/\s+\d+\/\d+$/, '').replace(/\s+\(.*\)$/, '');

/** The unreliable-checks lines of one artifact: "<where> <check>: <what>" each. */
export function unreliableLines(text) {
  return text.split('\n').map((line) => line.trim()).filter(Boolean);
}

/**
 * The page: runs by kind (count, outcome, median and slowest-tenth time, machine minutes), the jobs that take longest,
 * and the checks that failed and then passed. `runs` are GitHub's run objects, `jobs` a Map of run id → its jobs.
 */
export function summarize({ runs, jobs, unreliable, days, since }) {
  const kinds = new Map();
  let machine = 0;
  const jobTimes = new Map();
  for (const r of runs) {
    const kind = kindOf(r);
    const entry = kinds.get(kind) ?? { runs: 0, passed: 0, failed: 0, cancelled: 0, other: 0, times: [], machine: 0 };
    entry.runs += 1;
    if (r.conclusion === 'success') entry.passed += 1;
    else if (r.conclusion === 'failure' || r.conclusion === 'startup_failure' || r.conclusion === 'timed_out') entry.failed += 1;
    else if (r.conclusion === 'cancelled') entry.cancelled += 1;
    else entry.other += 1;
    if (r.status === 'completed' && r.conclusion !== 'cancelled' && r.conclusion !== 'skipped') entry.times.push(seconds(r.run_started_at ?? r.created_at, r.updated_at));
    for (const job of jobs.get(r.id) ?? []) {
      if (job.conclusion === 'skipped' || !job.started_at || !job.completed_at) continue;
      const took = seconds(job.started_at, job.completed_at);
      entry.machine += took;
      machine += took;
      const group = `${kind}: ${jobGroup(job.name)}`;
      jobTimes.set(group, [...(jobTimes.get(group) ?? []), took]);
    }
    kinds.set(kind, entry);
  }
  const order = ['branch check', 'main', 'nightly', 'by hand', 'pull request'];
  const sorted = [...kinds].sort(([a], [b]) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || a.localeCompare(b));
  const lines = [
    `## GitHub Actions: the ${days === 1 ? 'last day' : `last ${days} days`}, from ${since.slice(0, 16).replace('T', ' ')} UTC`,
    '',
    `${runs.length} runs, ${Math.round(machine / 60)} machine minutes.`,
    '',
    '| Runs | Count | Passed | Failed | Cancelled | Median time | Slowest tenth | Machine minutes |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
    ...sorted.map(([kind, e]) => `| ${kind} | ${e.runs} | ${e.passed} | ${e.failed} | ${e.cancelled} | ${minutes(percentile(e.times, 0.5))} | ${minutes(percentile(e.times, 0.9))} | ${Math.round(e.machine / 60)} |`),
    '',
    '### The longest jobs (median)',
    '',
    ...[...jobTimes].map(([group, times]) => [group, percentile(times, 0.5), times.length]).sort((a, b) => b[1] - a[1]).slice(0, 8)
      .map(([group, median, count]) => `- ${group}: ${minutes(median)} (${count} runs)`),
    '',
    '### Unreliable checks (failed, then passed on their one retry)',
    '',
  ];
  if (!unreliable.length) lines.push('None.');
  else {
    const counts = new Map();
    for (const { line } of unreliable) {
      const check = line.split(':')[0];
      counts.set(check, (counts.get(check) ?? 0) + 1);
    }
    lines.push(...[...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([check, count]) => `- ${check}: ${count} time${count === 1 ? '' : 's'}`));
    lines.push('', 'Each one, newest first:', '', ...unreliable.slice(0, 30).map(({ line, url }) => `- ${line} (${url})`));
  }
  return `${lines.join('\n')}\n`;
}

async function api(path) {
  const { stdout } = await run('gh', ['api', '-H', 'Accept: application/vnd.github+json', path], { maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(stdout);
}

async function pool(items, size, work) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) { const i = next++; results[i] = await work(items[i]); }
  }));
  return results;
}

async function collect({ repo, since }) {
  const runs = [];
  for (let page = 1; ; page += 1) {
    const { workflow_runs: batch } = await api(`repos/${repo}/actions/runs?created=%3E%3D${since}&per_page=100&page=${page}`);
    runs.push(...batch);
    if (batch.length < 100) break;
  }
  const jobs = new Map();
  await pool(runs, 8, async (r) => {
    const all = [];
    for (let page = 1; ; page += 1) {
      const { jobs: batch } = await api(`repos/${repo}/actions/runs/${r.id}/jobs?filter=all&per_page=100&page=${page}`);
      all.push(...batch);
      if (batch.length < 100) break;
    }
    jobs.set(r.id, all);
  });
  const artifacts = [];
  for (let page = 1; page <= 20; page += 1) {
    const { artifacts: batch } = await api(`repos/${repo}/actions/artifacts?per_page=100&page=${page}`);
    artifacts.push(...batch.filter((a) => a.name.startsWith('unreliable') && !a.expired && a.created_at >= since));
    if (batch.length < 100 || batch.at(-1).created_at < since) break;
  }
  const dir = mkdtempSync(join(tmpdir(), 'weekly-usage-'));
  const unreliable = [];
  try {
    for (const a of artifacts) {
      const zip = join(dir, `${a.id}.zip`);
      const { stdout } = await run('gh', ['api', `repos/${repo}/actions/artifacts/${a.id}/zip`], { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 });
      writeFileSync(zip, stdout);
      const text = (await run('unzip', ['-p', zip])).stdout;
      const url = `https://github.com/${repo}/actions/runs/${a.workflow_run?.id ?? ''}`;
      for (const line of unreliableLines(text)) unreliable.push({ line, url, at: a.created_at });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  unreliable.sort((a, b) => (a.at < b.at ? 1 : -1));
  return { runs, jobs, unreliable };
}

async function main(args) {
  const value = (name, fallback) => { const i = args.indexOf(name); return i === -1 ? fallback : args[i + 1]; };
  const days = Number(value('--days', '7'));
  if (!Number.isInteger(days) || days < 1 || days > 90) throw new Error('--days takes a whole number from 1 to 90.');
  const repo = value('--repo', process.env.GITHUB_REPOSITORY || DEFAULT_REPO);
  const since = new Date(Date.now() - days * 86_400_000).toISOString().replace(/\.\d+Z$/, 'Z');
  const page = summarize({ ...(await collect({ repo, since })), days, since });
  process.stdout.write(page);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, page);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
