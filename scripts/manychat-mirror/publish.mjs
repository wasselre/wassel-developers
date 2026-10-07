import { readFileSync, existsSync, openSync, writeFileSync, closeSync, unlinkSync, createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { parseEnv } from 'node:util';
import { atomicWrite } from './archive.mjs';
import { ACCOUNT_ID } from './collector.mjs';
import { historyCompleteForThread } from './transport-archive.mjs';

export function targetConfiguration(env, binding) {
  const origin = new URL(env.SUPABASE_URL || env.VITE_SUPABASE_URL || 'https://invalid');
  if (binding.supabaseProjectRef !== 'bcarvwvdwybriatohjoz' || origin.href !== `https://${binding.supabaseProjectRef}.supabase.co/`) throw new Error('ManyChat target must be the independent Alkhoyool project.');
  if (env.MANYCHAT_MIRROR_WRITE_ENABLED !== 'true') throw new Error('ManyChat mirror publishing is disabled pending the scoped release.');
  if (!env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('Independent Alkhoyool server credential missing.');
  return { origin: origin.origin, key: env.SUPABASE_SERVICE_ROLE_KEY };
}
export function itemRow(item, kind) {
  if (item.accountId !== ACCOUNT_ID || !/^\d+$/.test(item.conversationId) || !item.key || !Number.isSafeInteger(item.sortId)) throw new Error('Invalid mirror archive item.');
  return { account_id: ACCOUNT_ID, contact_id: item.conversationId, channel: item.channel,
    source_key: createHash('sha256').update(item.key).digest('hex'), item_kind: kind,
    source_message_id: item.sourceId || null, source_event_id: item.sourceEventId, part_index: item.partIndex || 0,
    direction: item.direction || null, sort_id: item.sortId, occurred_at: item.timestampUtc,
    text_content: item.text || '', payload: item, observed_at: item.observedAt };
}
async function* readRows(path) {
  const input = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity });
  try { for await (const line of input) if (line.trim()) yield JSON.parse(line); }
  finally { input.close(); }
}
export async function publishArchive(output, configPath, { dryRun = true, onProgress = () => {} } = {}) {
  // Hold the same exclusive lease as the collector for the entire snapshot and
  // publication, including dry runs. A concurrent collector must not replace
  // exports midway through a batch or invalidate the publication watermark.
  const lockPath = join(output, '.transport.lock');
  let lock;
  try { lock = openSync(lockPath, 'wx', 0o600); }
  catch { throw new Error('ManyChat archive is still being collected or published; inspect its owner.'); }
  try {
    writeFileSync(lock, JSON.stringify({ pid: process.pid, accountId: ACCOUNT_ID, purpose: 'publisher', startedAt: new Date().toISOString() }));
    return await publishCheckpoint(output, configPath, dryRun, onProgress);
  } finally { closeSync(lock); unlinkSync(lockPath); }
}
async function publishCheckpoint(output, configPath, dryRun, onProgress) {
  const manifest = JSON.parse(readFileSync(join(output, 'manifest.json'), 'utf8'));
  const receipt = JSON.parse(readFileSync(join(output, 'receipt.json'), 'utf8'));
  if (manifest.accountId !== ACCOUNT_ID || receipt.accountId !== ACCOUNT_ID || manifest.version !== 2) throw new Error('ManyChat archive binding mismatch.');
  const checkpoint = join(output, 'publish-checkpoint.json');
  const since = existsSync(checkpoint) ? JSON.parse(readFileSync(checkpoint, 'utf8')).observedThrough : '';
  const config = dryRun ? null : targetConfiguration(parseEnv(readFileSync(configPath, 'utf8')), JSON.parse(readFileSync(new URL('../../config/isolation.json', import.meta.url), 'utf8')));
  const contactRow = profile => {
    if (!/^\d+$/.test(profile.user_id)) throw new Error('Invalid mirror profile.');
    const thread = manifest.threads[profile.user_id], history = manifest.conversations[profile.user_id];
    return { account_id: ACCOUNT_ID, contact_id: profile.user_id, display_name: profile.name || profile.title || '',
      phone: profile.phone || null, whatsapp_id: profile.wa_id || null, profile,
      last_activity_at: thread?.timestamp ? new Date(thread.timestamp * 1000).toISOString() : null,
      last_source_event_id: thread?.last_lc_event?.message_id || null,
      history_complete: historyCompleteForThread(thread, history),
      updated_at: new Date().toISOString() };
  };
  const counts = { contacts: 0, items: 0 };
  const writeBatch = async (table, rows) => {
    if (!['contacts', 'items', 'sync'].includes(table)) throw new Error('Unapproved mirror table.');
    if (!dryRun) {
      let done = false;
      for (let attempt = 0; attempt < 4; attempt++) {
        let response;
        try { response = await fetch(`${config.origin}/rest/v1/alkhoyool_manychat_${table}`, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
          headers: { apikey: config.key, Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify(rows),
        }); } catch { if (attempt === 3) throw new Error('ManyChat mirror database request failed; publishing checkpoint was not advanced.'); }
        if (response?.ok) { done = true; break; }
        if (response && response.status !== 429 && response.status < 500) throw new Error(`ManyChat mirror database write failed (HTTP ${response.status}); checkpoint was not advanced.`);
        await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
      }
      if (!done) throw new Error('ManyChat mirror database retry limit reached.');
    }
  };
  // Stream the archive and retain at most four batches. A full export must not
  // materialize hundreds of thousands of native payloads in the Node heap.
  const writeStream = async (table, rows) => {
    let batch = [], group = [];
    const flushGroup = async () => {
      const outcomes = await Promise.allSettled(group.map(rows => writeBatch(table, rows)));
      const failed = outcomes.find(result => result.status === 'rejected');
      if (failed) throw failed.reason;
      counts[table] += group.reduce((n, rows) => n + rows.length, 0);
      group = []; onProgress({ phase: table, ...counts, dryRun });
    };
    for await (const row of rows) {
      batch.push(row);
      if (batch.length === 500) { group.push(batch); batch = []; }
      if (group.length === 4) await flushGroup();
    }
    if (batch.length) group.push(batch);
    if (group.length) await flushGroup();
  };
  async function* contacts() {
    for await (const profile of readRows(join(output, 'contacts.jsonl'))) {
      if (!since || manifest.conversations[profile.user_id]?.profileObservedAt > since) yield contactRow(profile);
    }
  }
  async function* items() {
    for (const [filename, kind] of [['messages.jsonl', 'message'], ['system-events.jsonl', 'system']]) {
      for await (const item of readRows(join(output, filename))) if (!since || item.observedAt > since) yield itemRow(item, kind);
    }
  }
  await writeStream('contacts', contacts());
  await writeStream('items', items());
  if (dryRun) return { dryRun: true, ...counts, targetProject: 'bcarvwvdwybriatohjoz', operationalIngestUsed: false };
  await writeBatch('sync', [{ account_id: ACCOUNT_ID, state: receipt.pendingReconciliations ? 'syncing' : receipt.retainedHistoryCompleteForInboxInventory ? 'ready' : 'incomplete',
    last_successful_at: new Date().toISOString(), conversations_discovered: receipt.conversationsDiscovered,
    conversations_completed: receipt.conversationsCompleted, unique_messages: receipt.uniqueMessages,
    source_inventory_terminal: receipt.sourceInventoryTerminal, retained_history_complete: receipt.retainedHistoryCompleteForInboxInventory,
    updated_at: new Date().toISOString() }]);
  // This watermark is advanced only after every idempotent upsert succeeds.
  atomicWrite(checkpoint, JSON.stringify({ accountId: ACCOUNT_ID, observedThrough: receipt.generatedAt, publishedAt: new Date().toISOString() }) + '\n');
  return { dryRun: false, ...counts };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [output, configPath, mode = 'dry-run'] = process.argv.slice(2);
  if (!output || !['dry-run', 'publish'].includes(mode)) throw new Error('Use publish.mjs <private-archive> <independent-target-config> [dry-run|publish].');
  publishArchive(output, configPath, { dryRun: mode === 'dry-run', onProgress: progress => console.log(JSON.stringify(progress)) }).then(result => console.log(JSON.stringify(result)))
    .catch(error => { console.error(/^ManyChat|^Independent|^Invalid|^Unapproved/.test(error.message) ? error.message : 'Mirror publication failed; sensitive details withheld.'); process.exitCode = 1; });
}
