// Run only after explicit approval for ManyChat cookies -> existing Browserbase
// Context and the owner's manual approval of Chrome remote debugging.
import { chromium } from 'playwright-core';
import { readFileSync, realpathSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { BrowserbaseConnection } from './browserbase.mjs';
import { Archive, assertOutsideCheckout } from './archive.mjs';
import { ACCOUNT_ID, assertSourceUrl, runPilot } from './collector.mjs';
import { MANYCHAT_COOKIE_URLS, scopedManyChatCookies, parseManyChatCookieExport } from './cookie-scope.mjs';

const options = {};
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 2) {
  if (!['--browserbase-config', '--state', '--output', '--cookie-file'].includes(args[i]) || !args[i + 1]) throw new Error('Provide --browserbase-config, --state and --output paths; optionally --cookie-file.');
  options[args[i]] = args[i + 1];
}
if (!['--browserbase-config', '--state', '--output'].every(name => options[name])) throw new Error('Provide --browserbase-config, --state and --output paths.');
const checkout = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const output = resolve(options['--output']);
assertOutsideCheckout(output, checkout);
const statePath = resolve(options['--state']);
assertOutsideCheckout(dirname(statePath), checkout);
const state = JSON.parse(readFileSync(statePath, 'utf8'));
const source = parseEnv(readFileSync(options['--browserbase-config'], 'utf8'));
if (!source.BROWSERBASE_API_KEY || !source.BROWSERBASE_PROJECT_ID || state.accountId !== ACCOUNT_ID ||
    state.projectId !== source.BROWSERBASE_PROJECT_ID || !state.contextId) throw new Error('Existing account/project configuration mismatch.');
const connection = new BrowserbaseConnection({ apiKey: source.BROWSERBASE_API_KEY, projectId: state.projectId, contextId: state.contextId });
let local, archive, stage = 'chrome_connection';
async function main() {
  let cookies;
  if (options['--cookie-file']) {
    stage = 'manychat_cookie_file_validation';
    const cookiePath = realpathSync(resolve(options['--cookie-file']));
    assertOutsideCheckout(dirname(cookiePath), checkout);
    cookies = parseManyChatCookieExport(readFileSync(cookiePath, 'utf8'));
  } else {
  // Read the endpoint Chrome actually published. The installed Playwright's
  // channel shortcut drops the second-line target ID and cannot connect here.
  // This does not relaunch Chrome or alter debugging settings.
  const portFile = join(process.env.LOCALAPPDATA || join(homedir(), 'AppData/Local'), 'Google/Chrome/User Data/DevToolsActivePort');
  const [port, target] = readFileSync(portFile, 'utf8').trim().split(/\r?\n/);
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535 || !/^\/devtools\/browser\/[a-z0-9-]+$/i.test(target || '')) throw new Error('Invalid Chrome debugging endpoint.');
  console.log(JSON.stringify({ status: 'waiting_for_chrome_debugging_approval' }));
  local = await chromium.connectOverCDP(`ws://127.0.0.1:${port}${target}`, { timeout: 180000, noDefaults: true });
  stage = 'source_account_validation';
  console.log(JSON.stringify({ status: 'chrome_connected' }));
  const sourceContext = local.contexts()[0];
  const sourcePage = sourceContext?.pages().find(page => {
    const url = new URL(page.url());
    return url.origin === 'https://app.manychat.com' && url.pathname.startsWith(`/fb${ACCOUNT_ID}/`);
  });
  if (!sourcePage) throw new Error('Open the source ManyChat account in the selected Chrome profile.');
  stage = 'manychat_cookie_read';
  cookies = scopedManyChatCookies(await sourceContext.cookies(MANYCHAT_COOKIE_URLS));
  // For an attached CDP browser, close() disconnects the transport. It does not
  // close the user's Chrome: verified against the installed Playwright code.
  await local.close(); local = undefined;
  }
  stage = 'browserbase_connection';
  const browser = await connection.connect({ persist: true });
  const remoteContext = browser.contexts()[0];
  stage = 'manychat_cookie_transfer';
  await remoteContext.addCookies(cookies);
  cookies.length = 0;
  stage = 'remote_account_validation';
  const page = remoteContext.pages()[0] || await remoteContext.newPage();
  await page.goto(`https://app.manychat.com/fb${ACCOUNT_ID}/chat`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  assertSourceUrl(page.url());
  await page.getByRole('combobox', { name: 'Status', exact: true }).waitFor({ timeout: 20000 });
  await page.screenshot({ path: join(dirname(statePath), 'manychat-cookie-login.png') });
  console.log(JSON.stringify({ status: 'manychat_session_transfer_verified', accountId: ACCOUNT_ID }));
  stage = 'history_pilot';
  archive = new Archive(output, ACCOUNT_ID);
  const run = { command: 'cookie-sync-pilot', startedAt: new Date().toISOString(), status: 'in_progress' };
  archive.manifest.runs.push(run); archive.flush();
  try {
    await runPilot(page, archive, { ids: ['395533224','2074784253','1950101966','2047783702','48758175','663929225','1005882718','1090014167','2056710813','745433747'],
      onResult: result => console.log(JSON.stringify(result)) });
    run.status = 'finished_with_unverified_history_boundaries';
  } catch (error) { run.status = 'failed'; throw error; }
  finally { run.finishedAt = new Date().toISOString(); archive.flush(); }
  const receipt = archive.export();
  console.log(JSON.stringify({ status: 'pilot_finished', uniqueMessages: receipt.uniqueMessages,
    conversations: receipt.conversationsObserved, fullHistoryVerified: false, output }));
}
main().catch(error => {
  console.error(JSON.stringify({ status: 'failed', stage, timedOut: error.name === 'TimeoutError' }));
  console.error('ManyChat session transfer/pilot did not finish. Cookie values and sensitive browser errors withheld. Check Chrome approval, account login and the private receipt.');
  process.exitCode = 1;
}).finally(async () => {
  try { if (archive) archive.export(); }
  finally {
    archive?.close();
    if (local) { try { await local.close(); } catch {} }
    try { await connection.close(); } catch { console.error('Browserbase release unconfirmed; inspect dashboard.'); process.exitCode = 1; }
  }
});
