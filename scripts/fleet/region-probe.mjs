#!/usr/bin/env node
/**
 * Measures unauthenticated application and Supabase round trips with an injected fetch and clock.
 * HTTPS is required, no credentials are sent, and no requests run unless --live is explicit.
 */
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { hostedOrigin } from './lib/supabase.mjs';

const HELP = `Usage: node scripts/fleet/region-probe.mjs --origin <https://...> [options]

Times public endpoints without credentials. The default is dry-run; --live sends GET requests.

Options:
  --origin <https://...>  Application origin; /api/version is measured
  --supabase-ref <ref>    Also measure auth health, without an API key
  --function <name>       Also measure this Edge Function, without an API key
  --count 10              Requests per endpoint (default: 10)
  --live                  Send the unauthenticated requests
  --help                  Show this help

A 401 is a useful round-trip measurement and is recorded as the HTTP status.
`;

function normalizeOrigin(origin) {
  let url;
  try {
    url = new URL(origin);
  } catch {
    throw new Error('--origin must be a valid HTTPS URL.');
  }
  if (url.protocol !== 'https:') throw new Error('--origin must use HTTPS.');
  if (url.username || url.password) throw new Error('--origin must not contain credentials.');
  if (url.search || url.hash) throw new Error('--origin must not contain a query or fragment.');
  return origin.replace(/\/+$/, '');
}

function normalizeRef(ref) {
  if (ref === undefined || ref === null) return null;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(ref)) throw new Error('--supabase-ref contains unsupported characters.');
  return ref;
}

function normalizeFunctionName(name) {
  if (name === undefined || name === null) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new Error('--function contains unsupported characters.');
  return name;
}

function normalizeCount(count) {
  if (!Number.isInteger(count) || count < 1 || count > 100) throw new Error('--count must be an integer from 1 to 100.');
  return count;
}

function targetsFor({ origin, supabaseRef, functionName }) {
  const base = normalizeOrigin(origin);
  const ref = normalizeRef(supabaseRef);
  const edgeFunction = normalizeFunctionName(functionName);
  if (edgeFunction && !ref) throw new Error('--function also needs --supabase-ref.');
  const targets = [{ label: 'App version', url: `${base}/api/version` }];
  if (ref) targets.push({ label: 'Supabase auth health', url: `${hostedOrigin(ref)}/auth/v1/health` });
  if (edgeFunction) targets.push({ label: `Edge Function ${edgeFunction}`, url: `${hostedOrigin(ref)}/functions/v1/${encodeURIComponent(edgeFunction)}` });
  return targets;
}

function summarize(durations) {
  const sorted = [...durations].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const medianMs = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  const p90Ms = sorted[Math.ceil(sorted.length * 0.9) - 1];
  return { medianMs, p90Ms };
}

async function measure(target, count, fetchImpl, now) {
  const durations = [];
  const statuses = {};
  for (let request = 0; request < count; request += 1) {
    const started = now();
    let response;
    let status = 'request error';
    try {
      response = await fetchImpl(target.url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        redirect: 'error',
      });
      status = String(response.status);
    } catch {
      // A failed round trip stays in the timings; provider error bodies are never read or printed.
    }
    durations.push(Math.max(0, now() - started));
    statuses[status] = (statuses[status] ?? 0) + 1;
    if (response?.body && typeof response.body.cancel === 'function') {
      try { await response.body.cancel(); } catch { /* the headers already supplied the round trip */ }
    }
  }
  return { ...target, requests: count, statuses, ...summarize(durations) };
}

/** Measures each target sequentially. With the default live=false it only returns the plan. */
export async function probeRegions({
  origin,
  supabaseRef = null,
  functionName = null,
  count = 10,
  live = false,
  fetchImpl = globalThis.fetch,
  now = () => performance.now(),
} = {}) {
  const targets = targetsFor({ origin, supabaseRef, functionName });
  normalizeCount(count);
  if (!live) return targets.map((target) => ({ ...target, requests: 0, statuses: {}, medianMs: null, p90Ms: null }));
  if (typeof fetchImpl !== 'function') throw new Error('A fetch implementation is required for a live probe.');
  const results = [];
  for (const target of targets) results.push(await measure(target, count, fetchImpl, now));
  return results;
}

function cell(value) {
  return String(value ?? '—').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
}

/** Prints one Markdown table; response bodies and error details are deliberately absent. */
export function probeMarkdown({ origin, live = false, results }) {
  const lines = [
    '# Region probe',
    '',
    `Origin: ${normalizeOrigin(origin)}`,
    '',
    live ? 'Live unauthenticated GET requests; no credentials were sent.' : 'Dry run; no requests were sent. Pass --live to measure.',
    '',
    '| Check | Target | Requests | Median ms | p90 ms | HTTP status |',
    '| --- | --- | ---: | ---: | ---: | --- |',
  ];
  for (const result of results) {
    const statuses = Object.entries(result.statuses).map(([status, count]) => `${status} (${count})`).join(', ');
    lines.push(`| ${[
      result.label,
      result.url,
      result.requests,
      result.medianMs === null ? null : result.medianMs.toFixed(1),
      result.p90Ms === null ? null : result.p90Ms.toFixed(1),
      live ? statuses : 'not requested',
    ].map(cell).join(' | ')} |`);
  }
  lines.push('');
  return lines.join('\n');
}

function optionValue(args, index, flag) {
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${flag} needs a value.`);
  return value;
}

function parseArguments(args) {
  const options = { origin: null, supabaseRef: null, functionName: null, count: 10, live: false, help: false };
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === '--help') options.help = true;
    else if (flag === '--live') options.live = true;
    else if (['--origin', '--supabase-ref', '--function', '--count'].includes(flag)) {
      const value = optionValue(args, index, flag);
      if (flag === '--origin') options.origin = value;
      else if (flag === '--supabase-ref') options.supabaseRef = value;
      else if (flag === '--function') options.functionName = value;
      else {
        if (!/^\d+$/.test(value)) throw new Error('--count must be an integer from 1 to 100.');
        options.count = Number(value);
      }
      index += 1;
    } else throw new Error(`Unknown option: ${flag}`);
  }
  return options;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }
  if (!options.origin) throw new Error('Pass --origin <https://...>, or use --help.');
  normalizeCount(options.count);
  const results = await probeRegions(options);
  process.stdout.write(probeMarkdown({ ...options, results }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Region probe failed.');
    process.exitCode = 1;
  });
}
