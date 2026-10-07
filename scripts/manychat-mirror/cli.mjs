import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Archive, assertOutsideCheckout } from './archive.mjs';
import { BrowserbaseConnection, configuration, configurationFromFiles } from './browserbase.mjs';
import { ACCOUNT_ID, runPilot, runWatch, discover } from './collector.mjs';

const checkout = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const [command = 'help', ...args] = process.argv.slice(2);
const help = `ManyChat mirror prototype (source account ${ACCOUNT_ID})
  node scripts/manychat-mirror/cli.mjs check
  node --env-file=<local-config> scripts/manychat-mirror/cli.mjs pilot --output <private-directory> [--ids <comma-separated IDs>]
  node --env-file=<local-config> scripts/manychat-mirror/cli.mjs watch --output <private-directory> [--cycles 3]
  node scripts/manychat-mirror/cli.mjs export --output <private-directory>
  node scripts/manychat-mirror/cli.mjs inventory --output <private-directory> --browserbase-config <authorized-file> --state <saved-ManyChat-state>
Uses the existing Browserbase project; creates no project or login Context.
Set BROWSERBASE_API_KEY, BROWSERBASE_PROJECT_ID, MANYCHAT_BROWSERBASE_CONTEXT_ID.
Or pass --browserbase-config <authorized-file> --state <saved-ManyChat-state>.
Pilot reads at most ten conversations. Watch is a bounded probe, not a daemon.
Raw archives contain private message content and media links; keep the directory private.
No database writes, customer sends, deployments or production capability changes.`;

async function main() {
  if (command === 'help') { console.log(help); return; }
  if (command === 'check') {
    configuration(); console.log('Configuration present. Project/context/login still require live verification.'); return;
  }
  if (!['pilot', 'watch', 'export', 'inventory'].includes(command)) throw new Error('Unknown command. Run help.');
  const options = {};
  for (let n = 0; n < args.length; n += 2) {
    if (!['--output', '--ids', '--cycles', '--browserbase-config', '--state'].includes(args[n]) || !args[n + 1] || args[n + 1].startsWith('--')) throw new Error('Use --output, --ids, --cycles, --browserbase-config, --state with values.');
    if (options[args[n]]) throw new Error('Duplicate option.');
    options[args[n]] = args[n + 1];
  }
  if (!options['--output']) throw new Error('Specify a private output directory outside the checkout.');
  const ids = options['--ids']?.split(',');
  if (ids && (!['pilot', 'watch'].includes(command) || ids.length > 10 || !ids.every(id => /^\d+$/.test(id)))) throw new Error('Pilot --ids accepts at most ten numeric IDs.');
  const cycles = Number(options['--cycles'] || 3);
  if (!Number.isInteger(cycles) || cycles < 1 || cycles > 3) throw new Error('Watch probe supports one to three cycles.');
  if (Boolean(options['--browserbase-config']) !== Boolean(options['--state'])) throw new Error('Use --browserbase-config and --state together.');
  const config = command === 'export' ? null : options['--state'] ?
    configurationFromFiles(options['--browserbase-config'], options['--state'], ACCOUNT_ID) : configuration();
  const output = resolve(options['--output']);
  assertOutsideCheckout(output, checkout);
  const archive = new Archive(output, ACCOUNT_ID);
  const connection = config ? new BrowserbaseConnection(config) : null;
  const run = { command, startedAt: new Date().toISOString(), status: 'in_progress' };
  if (connection) { archive.manifest.runs.push(run); archive.flush(); }
  let failure;
  try {
    if (connection) {
      const browser = await connection.connect();
      const context = browser.contexts()[0];
      if (!context) throw new Error('Browserbase browser has no context.');
      const page = await context.newPage();
      page.setDefaultTimeout(20000);
      // Emit only operational counts/status: never message bodies, secrets or signed URLs.
      const onResult = result => console.log(JSON.stringify(result));
      if (command === 'pilot') await runPilot(page, archive, { ids, onResult });
      else if (command === 'watch') await runWatch(page, archive, { cycles, ids, onResult });
      else {
        archive.manifest.inventory = await discover(page, { limit: 15000, maxPages: 200,
          onProgress: progress => {
            archive.manifest.inventory = { ...progress, boundary: 'in_progress', checkedAt: new Date().toISOString() };
            archive.flush();
            onResult({ status: 'inventory_progress', conversations: progress.rows.length, pages: progress.pages });
          } });
        archive.manifest.inventory.checkedAt = new Date().toISOString(); archive.flush();
        onResult({ status: 'inventory_finished', conversations: archive.manifest.inventory.rows.length,
          boundary: archive.manifest.inventory.boundary, complete: archive.manifest.inventory.complete });
      }
      run.status = 'finished_with_unverified_history_boundaries';
    }
  } catch (error) { run.status = 'failed'; failure = error; }
  finally {
    run.finishedAt = new Date().toISOString();
    if (connection) { try { await connection.close(); } catch (error) { failure ||= error; run.sessionReleaseUnconfirmed = true; } }
    try {
      archive.flush();
      const receipt = archive.export();
      console.log(JSON.stringify({ output, uniqueMessages: receipt.uniqueMessages,
        conversationsObserved: receipt.conversationsObserved, fullHistoryVerified: false,
        mediaBytesArchived: false, importToAppPerformed: false }));
    } finally { archive.close(); }
  }
  if (failure) throw failure;
}

main().catch(error => {
  // Playwright errors can embed DOM text or CDP URLs; only our sanitized errors
  // are shown verbatim. Other failures are deliberately summarized.
  const message = error.message || '';
  const safe = /^(Missing Browserbase|Specify |Use --|Unknown command|Duplicate option|Pilot --ids|Watch probe|Archive |Foreign account|Invalid |Browserbase |Cannot connect|ManyChat login|No conversation|Conversation channel|All chats filter|Select Sort:|Inbox channel)/.test(message);
  console.error(safe ? message : 'Collector failed. Inspect private archive receipt and Browserbase dashboard; sensitive error details withheld.');
  process.exitCode = 1;
});
