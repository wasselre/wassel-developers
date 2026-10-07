import { spawn } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWrite } from './archive.mjs';

// One finite export job, with fresh browser sessions as the 17-minute batches
// expire. This does not schedule continuing operation or publish to the app.
const [output, configPath, statePath] = process.argv.slice(2);
if (!output || !configPath || !statePath) throw new Error('Use backfill-all.mjs <private-archive> <authorized-Browserbase-config> <saved-ManyChat-state>.');
const script = fileURLToPath(new URL('./transport-cli.mjs', import.meta.url));
let stopped = false, failures = 0;
const stop = () => { stopped = true; atomicWrite(join(output, '.stop-request'), 'stop\n'); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
for (let batch = 1; batch <= 12 && !stopped && !existsSync(join(output, '.stop-request')); batch++) {
  const before = JSON.parse(readFileSync(join(output, 'receipt.json'), 'utf8'));
  if (before.retainedHistoryCompleteForInboxInventory) break;
  console.log(JSON.stringify({ stage: 'backfill_batch', batch, completed: before.conversationsCompleted, discovered: before.conversationsDiscovered }));
  const code = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, 'backfill', '--output', output, '--browserbase-config', configPath, '--state', statePath], { stdio: 'inherit', windowsHide: true });
    child.once('error', reject); child.once('exit', resolve);
  });
  if (stopped || existsSync(join(output, '.stop-request'))) break;
  const after = JSON.parse(readFileSync(join(output, 'receipt.json'), 'utf8'));
  if (after.retainedHistoryCompleteForInboxInventory) { console.log(JSON.stringify({ stage: 'backfill_complete', conversations: after.conversationsCompleted, messages: after.uniqueMessages })); break; }
  failures = after.conversationsCompleted > before.conversationsCompleted ? 0 : failures + 1;
  if (after.runs.at(-1)?.releaseUnconfirmed || failures >= 3) { console.error('ManyChat backfill stopped after repeated failures or uncertain browser release; checkpoint retained.'); process.exitCode = 1; break; }
  if (code !== 0) await new Promise(resolve => setTimeout(resolve, 15000));
}
const final = JSON.parse(readFileSync(join(output, 'receipt.json'), 'utf8'));
if (!final.retainedHistoryCompleteForInboxInventory && !stopped && !existsSync(join(output, '.stop-request'))) {
  console.error('ManyChat finite backfill ended before all retained histories were verified; inspect receipt and checkpoints.');
  process.exitCode = 1;
}
