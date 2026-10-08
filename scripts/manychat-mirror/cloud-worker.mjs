import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { CollectorStore } from './cloud-store.mjs';
import { runCollectorOnce } from './cloud-runner.mjs';
const config = JSON.parse(readFileSync(new URL('../../config/manychat-collector.json', import.meta.url), 'utf8'));
const [mode = 'watch', file] = process.argv.slice(2);
const env = file ? parseEnv(readFileSync(file, 'utf8')) : process.env;
if (!['once', 'watch'].includes(mode) || config.application !== 'alkhoyool-os' || config.accountId !== '1569714' ||
  config.supabaseProjectRef !== 'bcarvwvdwybriatohjoz' || !config.collectorEnabled ||
  env.MANYCHAT_MIRROR_COLLECTOR_ENABLED !== 'true' || env.MANYCHAT_MIRROR_WRITE_ENABLED !== 'true' ||
  env.MANYCHAT_BROWSER_LEASE_PROTOCOL !== 'postgres-v1') throw new Error('Dedicated ManyChat collector is disabled or its independent binding is invalid.');
const store = new CollectorStore(env); let stopped = false, wake;
process.on('SIGTERM', () => { stopped = true; wake?.(); });
process.on('SIGINT', () => { stopped = true; wake?.(); });
try {
  do {
    const result = await runCollectorOnce(store, env, config, { stopped: () => stopped });
    console.log(JSON.stringify({ application: 'alkhoyool-os', accountId: '1569714', at: new Date().toISOString(), ...result }));
    if (result.status === 'disabled') break;
    if (mode === 'watch' && !stopped) await new Promise(resolve => { const timer = setTimeout(resolve, config.pollIntervalMs); wake = () => { clearTimeout(timer); resolve(); }; });
  } while (mode === 'watch' && !stopped);
} catch (error) {
  const code = ['database_unavailable', 'lease_lost', 'browser_release_unconfirmed'].includes(error.message) ? error.message : 'source_unavailable';
  await store.failed(code).catch(() => {});
  console.error(JSON.stringify({ status: 'stopped', code, at: new Date().toISOString() }));
  process.exitCode = 1;
}
