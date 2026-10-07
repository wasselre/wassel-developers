import { spawn } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { atomicWrite } from './archive.mjs';
import { parseEnv } from 'node:util';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publishArchive, targetConfiguration } from './publish.mjs';

// Dedicated read collector only. Does not start the app's general worker,
// forward messages into operational ingest, or send customer replies.
const [output, browserbaseConfig, statePath, independentTargetConfig] = process.argv.slice(2);
if (!output || !browserbaseConfig || !statePath || !independentTargetConfig) throw new Error('Use runtime.mjs <private-archive> <authorized-Browserbase-config> <saved-ManyChat-state> <independent-target-config>.');
const env = parseEnv(readFileSync(independentTargetConfig, 'utf8'));
if (env.MANYCHAT_MIRROR_COLLECTOR_ENABLED !== 'true') throw new Error('ManyChat continuing collector is disabled pending scoped release.');
targetConfiguration(env, JSON.parse(readFileSync(new URL('../../config/isolation.json', import.meta.url), 'utf8')));
let stopped = false, child;
const requestStop = () => { stopped = true; atomicWrite(join(output, '.stop-request'), 'stop\n'); };
process.on('SIGINT', requestStop);
process.on('SIGTERM', requestStop);
const script = fileURLToPath(new URL('./transport-cli.mjs', import.meta.url));
try {
  while (!stopped) {
    const receipt = JSON.parse(readFileSync(join(output, 'receipt.json'), 'utf8'));
    const command = receipt.retainedHistoryCompleteForInboxInventory ? 'watch' : 'backfill';
    const result = await new Promise((resolve, reject) => {
      child = spawn(process.execPath, [script, command, '--output', output, '--browserbase-config', browserbaseConfig, '--state', statePath], { stdio: 'inherit', windowsHide: true });
      child.once('error', reject); child.once('exit', (code, signal) => resolve({ code, signal }));
    });
    child = null;
    if (stopped || existsSync(join(output, '.stop-request'))) break;
    if (result.code !== 0) throw new Error('ManyChat collector failed; continuing sync stopped with its checkpoint saved.');
    console.log(JSON.stringify(await publishArchive(output, independentTargetConfig, { dryRun: false })));
    if (command === 'watch') await new Promise(resolve => setTimeout(resolve, 30000));
  }
} catch (error) {
  console.error(/^ManyChat|^Independent/.test(error.message) ? error.message : 'ManyChat runtime stopped; sensitive details withheld.');
  process.exitCode = 1;
}
