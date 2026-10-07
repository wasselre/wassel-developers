// Manual login handoff in the owner's existing Browserbase project. Imports only
// Browserbase settings from the explicitly authorized file; no environment copy.
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { resolve, dirname, join } from 'node:path';
import { BrowserbaseConnection } from './browserbase.mjs';
import { Archive, atomicWrite, assertOutsideCheckout } from './archive.mjs';
import { ACCOUNT_ID, runPilot } from './collector.mjs';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const options = {};
for (let i = 0; i < args.length; i += 2) {
  if (!['--browserbase-config', '--state', '--output'].includes(args[i]) || !args[i + 1]) throw new Error('Provide --browserbase-config, --state and --output paths.');
  options[args[i]] = args[i + 1];
}
if (Object.keys(options).length !== 3) throw new Error('Provide --browserbase-config, --state and --output paths.');
const statePath = resolve(options['--state']);
const output = resolve(options['--output']);
const checkout = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
assertOutsideCheckout(output, checkout);
assertOutsideCheckout(dirname(statePath), checkout);
const source = parseEnv(readFileSync(options['--browserbase-config'], 'utf8'));
const config = { apiKey: source.BROWSERBASE_API_KEY, projectId: source.BROWSERBASE_PROJECT_ID };
if (!config.apiKey || !config.projectId) throw new Error('Authorized file has no Browserbase settings.');
const connection = new BrowserbaseConnection(config);
let archive;
let sessionStarted = false;
async function main() {
  mkdirSync(dirname(statePath), { recursive: true, mode: 0o700 });
  let state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : null;
  if (state && (state.accountId !== ACCOUNT_ID || state.projectId !== config.projectId)) throw new Error('Existing state account/project mismatch.');
  if (!state) {
    const context = await connection.api('contexts', 'POST', {
      projectId: config.projectId, name: `alkhoyool-manychat-${ACCOUNT_ID}`,
    });
    // Create response returns encryption fields and ID, not projectId. The
    // connection retrieves the Context separately to verify project ownership.
    if (!context.id) throw new Error('Context identity invalid.');
    state = { accountId: ACCOUNT_ID, projectId: config.projectId, contextId: context.id, createdAt: new Date().toISOString() };
    atomicWrite(statePath, JSON.stringify(state, null, 2) + '\n');
  }
  connection.config.contextId = state.contextId;
  const browser = await connection.connect({ persist: true, keepAlive: true });
  sessionStarted = true;
  const browserContext = browser.contexts()[0];
  let page = browserContext.pages()[0] || await browserContext.newPage();
  await page.goto(`https://app.manychat.com/fb${ACCOUNT_ID}/chat`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  const live = await connection.api(`sessions/${encodeURIComponent(connection.session.id)}/debug`);
  const pageView = live.pages?.find(entry => entry.url === page.url());
  atomicWrite(join(dirname(statePath), 'manychat-login-view.json'), JSON.stringify({
    sessionId: connection.session.id, debuggerFullscreenUrl: pageView?.debuggerFullscreenUrl || live.debuggerFullscreenUrl,
    expiresAt: connection.session.expiresAt,
  }, null, 2) + '\n');
  await page.screenshot({ path: join(dirname(statePath), 'manychat-login.png') });
  console.log(JSON.stringify({ status: 'waiting_for_manual_manychat_login',
    dashboardUrl: `https://www.browserbase.com/sessions/${connection.session.id}`, statePath,
    loginPersistence: 'ManyChat-only Context in existing Browserbase project',
    expiresAt: connection.session.expiresAt }));
  // The user performs login/MFA/CAPTCHA directly. No credentials or OTPs are read.
  const deadline = Date.now() + 16 * 60 * 1000;
  while (Date.now() < deadline) {
    // OAuth can finish in a different popup. Inspect only rendered account UI;
    // never assume the original opener received the authenticated redirect.
    for (const candidate of browserContext.pages()) {
      if (candidate.isClosed()) continue;
      const candidateUrl = new URL(candidate.url());
      if (candidateUrl.origin === 'https://app.manychat.com' && candidateUrl.pathname.startsWith(`/fb${ACCOUNT_ID}/`) &&
          await candidate.getByRole('combobox', { name: 'Status', exact: true }).isVisible()) {
        page = candidate;
        break;
      }
    }
    if (page.isClosed()) {
      await new Promise(resolve => setTimeout(resolve, 10000));
      continue;
    }
    const url = new URL(page.url());
    if (url.origin === 'https://app.manychat.com' && url.pathname.startsWith(`/fb${ACCOUNT_ID}/`)) {
      if (await page.getByRole('combobox', { name: 'Status', exact: true }).isVisible()) {
        archive = new Archive(output, ACCOUNT_ID);
        const run = { command: 'manual-login-pilot', startedAt: new Date().toISOString(), status: 'in_progress' };
        archive.manifest.runs.push(run); archive.flush();
        try {
          await runPilot(page, archive, { ids: ['395533224','2074784253','1950101966','2047783702','48758175','663929225','1005882718','1090014167','2056710813','745433747'],
            onResult: result => console.log(JSON.stringify(result)) });
          run.status = 'finished_with_unverified_history_boundaries';
        } catch (error) { run.status = 'failed'; throw error; }
        finally { run.finishedAt = new Date().toISOString(); archive.flush(); }
        const receipt = archive.export();
        console.log(JSON.stringify({ status: 'pilot_finished', uniqueMessages: receipt.uniqueMessages,
          conversations: receipt.conversationsObserved, output, fullHistoryVerified: false }));
        return;
      }
    }
    await new Promise(resolve => setTimeout(resolve, 10000));
  }
  throw new Error('Manual login wait expired; rerun using the saved ManyChat Context.');
}
main().catch(error => {
  const message = error.message || '';
  const safe = /^(Browserbase |Context identity invalid|Existing state |Manual login wait|Cannot connect)/.test(message);
  console.error(safe ? message : 'Manual login/pilot did not finish. Sensitive browser errors withheld; inspect the private receipt and Browserbase session.');
  process.exitCode = 1;
}).finally(async () => {
  try { if (archive) archive.export(); }
  finally {
    archive?.close();
    try { await connection.close(); } catch { console.error('Browserbase session release unconfirmed; inspect dashboard.'); process.exitCode = 1; }
    if (sessionStarted) console.log('Browserbase session closed; the ManyChat Context can be reused.');
  }
});
