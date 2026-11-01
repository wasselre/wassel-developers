import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { CollectorStore } from './cloud-store.mjs';
import { runCollectorOnce } from './cloud-runner.mjs';
import { superviseCollector } from './cloud-retry.mjs';
const config = JSON.parse(readFileSync(new URL('../../config/manychat-collector.json', import.meta.url), 'utf8'));
const [mode = 'watch', file] = process.argv.slice(2);
const env = file ? parseEnv(readFileSync(file, 'utf8')) : process.env;
if (!['once', 'watch'].includes(mode) || config.application !== 'wassel-developers' || config.accountId !== '1569714' ||
  config.supabaseProjectRef !== 'bcarvwvdwybriatohjoz' || !config.collectorEnabled ||
  env.MANYCHAT_MIRROR_COLLECTOR_ENABLED !== 'true' || env.MANYCHAT_MIRROR_WRITE_ENABLED !== 'true' ||
  env.MANYCHAT_BROWSER_LEASE_PROTOCOL !== 'postgres-v1') throw new Error('Dedicated ManyChat collector is disabled or its independent binding is invalid.');
const store = new CollectorStore(env); let stopped = false, wake;
const stop = () => { stopped = true; wake?.(); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
const sleep = ms => new Promise(resolve => {
  if (stopped) return resolve();
  const timer = setTimeout(resolve, ms); wake = () => { clearTimeout(timer); resolve(); };
});
const result = await superviseCollector({ mode, store, sleep, pollIntervalMs: config.pollIntervalMs, stopped: () => stopped,
  runOnce: () => runCollectorOnce(store, env, config, { stopped: () => stopped }),
  log: entry => (entry.status === 'stopped' || entry.status === 'retrying' ? console.error : console.log)(
    JSON.stringify({ application: 'wassel-developers', accountId: '1569714', at: new Date().toISOString(), ...entry })) });
if (result.status === 'stopped') process.exitCode = 1;
