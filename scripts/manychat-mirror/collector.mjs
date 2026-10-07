import { readHistoryDom, readConversationLinks } from './extract.mjs';

export const ACCOUNT_ID = '1569714';
export const HISTORY = '[data-test-id="chat-messages-list"]';
export function assertSourceUrl(url, conversationId) {
  const parsed = new URL(url);
  const expected = `/fb${ACCOUNT_ID}/chat/${conversationId}`;
  const validPath = conversationId ? parsed.pathname === expected : new RegExp(`^/fb${ACCOUNT_ID}/chat(?:/\\d+)?/?$`).test(parsed.pathname);
  if (parsed.origin !== 'https://app.manychat.com' || !validPath) throw new Error('ManyChat login expired or source account/page changed.');
}

function scrollList({ accountId }) {
  const anchor = Array.from(document.querySelectorAll('a[href]')).find(e => new RegExp(`^/fb${accountId}/chat/\\d+$`).test(new URL(e.href).pathname));
  let parent = anchor?.parentElement;
  while (parent && parent !== document.body) {
    if (parent.scrollHeight > parent.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(parent).overflowY)) {
      parent.scrollTop += Math.max(100, parent.clientHeight * 0.8);
      return { scrolled: true, top: parent.scrollTop };
    }
    parent = parent.parentElement;
  }
  return { scrolled: false };
}

export async function selectAllChats(page) {
  assertSourceUrl(page.url());
  const status = page.getByRole('combobox', { name: 'Status', exact: true });
  const button = status.getByRole('button');
  if ((await button.innerText()).trim().toLowerCase() !== 'all chats') {
    await button.click();
    await page.getByRole('menuitem', { name: 'All chats', exact: true }).click();
    await page.waitForTimeout(1500);
  }
  if ((await button.innerText()).trim().toLowerCase() !== 'all chats') throw new Error('All chats filter was not selected.');
  const sorting = page.getByRole('combobox', { name: 'Sorting', exact: true });
  if (!(await sorting.innerText()).includes('Newest')) throw new Error('Select Sort: Newest before activity collection.');
  const channelFilter = page.getByRole('combobox', { name: 'All channels', exact: true });
  if (await channelFilter.count() !== 1) throw new Error('Inbox channel filter must be All channels.');
}

export async function discover(page, { limit = 10, maxPages = 20, onProgress = () => {} } = {}) {
  await page.goto(`https://app.manychat.com/fb${ACCOUNT_ID}/chat`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('combobox', { name: 'Status', exact: true }).waitFor({ timeout: 20000 });
  await selectAllChats(page);
  const found = new Map();
  let stable = 0;
  for (let n = 0; n < maxPages; n++) {
    assertSourceUrl(page.url());
    const rows = await page.evaluate(readConversationLinks, { accountId: ACCOUNT_ID });
    const before = found.size;
    for (const row of rows) found.set(row.id, row);
    if (found.size !== before) await onProgress({ rows: [...found.values()], pages: n + 1, complete: false });
    if (found.size >= limit) return { rows: [...found.values()].slice(0, limit), boundary: 'limit', complete: false };
    stable = found.size === before ? stable + 1 : 0;
    const scroll = await page.evaluate(scrollList, { accountId: ACCOUNT_ID });
    if ((!scroll.scrolled && found.size > 0) || stable >= 4) return { rows: [...found.values()], boundary: 'stalled_unverified', complete: false };
    await page.waitForTimeout(1500);
  }
  return { rows: [...found.values()], boundary: 'page_limit', complete: false };
}

export async function capture(page, archive, id, { maxPages = 60, stopOnOverlap = false, onSnapshot } = {}) {
  if (!/^\d+$/.test(id)) throw new Error('Invalid conversation ID.');
  await page.goto(`https://app.manychat.com/fb${ACCOUNT_ID}/chat/${id}`, { waitUntil: 'domcontentloaded' });
  await page.locator(HISTORY).waitFor({ state: 'visible', timeout: 20000 });
  assertSourceUrl(page.url(), id);
  const names = await page.getByRole('tab').allTextContents();
  const channels = [...new Set(names.map(s => s.trim()).filter(s => s && !['Reply', 'Note'].includes(s)))];
  if (!channels.length) throw new Error('No conversation channel tab found.');
  const results = [];
  for (const channel of channels) {
    const known = stopOnOverlap ? archive.knownIds(id, channel) : new Set();
    const tab = page.getByRole('tab', { name: channel, exact: true });
    if (await tab.getAttribute('aria-selected') !== 'true') {
      await tab.click();
      await page.waitForTimeout(1500);
    }
    if (await tab.getAttribute('aria-selected') !== 'true') throw new Error('Conversation channel selection failed.');
    let stable = 0, prior = '', boundary = 'page_limit', pages = 0;
    for (let n = 0; n < maxPages; n++) {
      assertSourceUrl(page.url(), id);
      const data = await page.locator(HISTORY).evaluate(readHistoryDom);
      const snapshot = { version: 1, accountId: ACCOUNT_ID, conversationId: id, channel,
        timezone: null, observedAt: new Date().toISOString(), sequence: n, ...data };
      archive.save(snapshot); pages++;
      if (onSnapshot) await onSnapshot(snapshot);
      if (stopOnOverlap && data.blocks.some(b => b.sourceId && known.has(b.sourceId))) {
        boundary = 'previous_message_overlap'; break;
      }
      const fingerprint = JSON.stringify([data.blocks.map(b => [b.sourceId, b.timestampRaw, b.text]), data.scroll.height]);
      stable = fingerprint === prior && data.scroll.top <= 2 && !data.loading ? stable + 1 : 0;
      if (stable >= 4) { boundary = 'stable_top_unverified'; break; }
      prior = fingerprint;
      // UI scroll only. No private network endpoints or page state inspection.
      await page.locator(HISTORY).evaluate(root => { root.firstElementChild.scrollTop = 0; });
      await page.waitForTimeout(1500);
    }
    const result = { boundary, pages, checkedAt: new Date().toISOString(), fullHistoryVerified: false };
    archive.boundary(id, channel, result);
    results.push({ channel, ...result });
  }
  return results;
}

export async function runPilot(page, archive, { ids, onResult = () => {} } = {}) {
  const inventory = ids ? { rows: ids.map(id => ({ id })), boundary: 'explicit_sample', complete: false } : await discover(page);
  if (inventory.rows.length > 10) throw new Error('Pilot maximum is ten conversations.');
  archive.manifest.inventory = { ...inventory, checkedAt: new Date().toISOString() }; archive.flush();
  let failures = 0;
  for (const row of inventory.rows) {
    try { onResult({ id: row.id, status: 'captured', channels: await capture(page, archive, row.id) }); }
    catch (error) {
      failures++;
      archive.manifest.conversations[row.id] ||= {};
      archive.manifest.conversations[row.id].failed = true; archive.flush();
      // Login/account errors stop the run. Other source failures are visible in receipt.
      assertSourceUrl(page.url());
      onResult({ id: row.id, status: 'failed' });
      if (error.message.includes('account')) throw error;
    }
  }
  if (failures) throw new Error(`ManyChat pilot has ${failures} failed conversations; inspect private receipt.`);
}

// Bounded watcher probe. Scrolls until a previously archived source ID overlaps.
// Production list coverage, virtualized page continuity and latency need live evidence.
export async function runWatch(page, archive, { cycles = 3, intervalMs = 30000, ids, onResult = () => {} } = {}) {
  if (ids && (ids.length > 10 || !ids.every(id => /^\d+$/.test(id)))) throw new Error('Invalid watcher conversation sample.');
  for (let cycle = 0; cycle < cycles; cycle++) {
    const inventory = ids ? { rows: ids.map(id => ({ id })) } : await discover(page);
    for (const row of inventory.rows) {
      await capture(page, archive, row.id, { stopOnOverlap: true });
      onResult({ cycle: cycle + 1, id: row.id, status: 'reconciled' });
    }
    const receipt = archive.export();
    archive.manifest.lastSuccessfulReconciliation = receipt.generatedAt; archive.flush();
    if (cycle + 1 < cycles) await page.waitForTimeout(intervalMs);
  }
}
