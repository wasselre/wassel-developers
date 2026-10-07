import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { assertOutsideCheckout } from './archive.mjs';
import { BrowserbaseConnection, configurationFromFiles } from './browserbase.mjs';
import { ACCOUNT_ID } from './collector.mjs';
import { InboxTransport, advanceCursor, threadChanged } from './transport.mjs';
import { TransportArchive, historyCompleteForThread } from './transport-archive.mjs';

const [command, ...args] = process.argv.slice(2);
const options = {};
for (let n = 0; n < args.length; n += 2) {
  if (!['--output', '--browserbase-config', '--state', '--ids'].includes(args[n]) || !args[n + 1] || options[args[n]]) throw new Error('Invalid transport command options.');
  options[args[n]] = args[n + 1];
}
if (!['backfill', 'pilot', 'export', 'watch'].includes(command) || !options['--output']) throw new Error('Use backfill, pilot, watch, export with --output.');
if (command !== 'export' && (!options['--browserbase-config'] || !options['--state'])) throw new Error('Browserbase configuration/state required.');
const ids = options['--ids']?.split(',');
if (ids && (!ids.every(id => /^\d+$/.test(id)) || ids.length > 10 || command !== 'pilot')) throw new Error('Pilot IDs must be at most ten numeric IDs.');
const output = resolve(options['--output']);
assertOutsideCheckout(output, resolve(dirname(fileURLToPath(import.meta.url)), '../..'));
const archive = new TransportArchive(output);
const connection = command === 'export' ? null : new BrowserbaseConnection(configurationFromFiles(options['--browserbase-config'], options['--state'], ACCOUNT_ID));
const run = { command, startedAt: new Date().toISOString(), status: 'in_progress' };
archive.manifest.runs.push(run); archive.flush(true);
let stop = false, failure, phase = 'connect';
process.on('SIGINT', () => { stop = true; });
process.on('SIGTERM', () => { stop = true; });
const deadline = Date.now() + 17 * 60 * 1000;
const bounded = () => stop || existsSync(join(output, '.stop-request')) || Date.now() >= deadline;
const progress = data => console.log(JSON.stringify(data));
try {
  if (connection) {
    if (bounded()) throw new Error('ManyChat stop request is present; remove it only when resuming this collector.');
    const browser = await connection.connect();
    const page = await browser.contexts()[0].newPage();
    const transport = new InboxTransport(page, { intervalMs: 100 });
    phase = 'initialize';
    await transport.initialize();
    progress({ stage: 'authenticated' });
    phase = 'inventory';
    if (!['watch', 'pilot'].includes(command) && !archive.manifest.inventory.complete) {
      let cursor = archive.manifest.inventory.cursor;
      for (let n = 0; n < 2000 && !bounded(); n++) {
        const response = await transport.read('threads', cursor ? { limiter: String(cursor), limiter_type: 'early' } : {});
        const next = advanceCursor(cursor, response.limiter);
        archive.save('threads', response, { previousCursor: cursor });
        cursor = next.cursor;
        if (n % 10 === 0 || next.complete) progress({ stage: 'inventory', conversations: Object.keys(archive.manifest.threads).length, terminal: next.complete });
        if (next.complete) break;
      }
    }
    let rows = Object.values(archive.manifest.threads);
    if (command === 'pilot') {
      rows = (ids || ['395533224']).map(id => archive.manifest.threads[id]).filter(Boolean);
      if (!rows.length || (ids && rows.length !== ids.length)) throw new Error('ManyChat pilot IDs are not in the saved source inventory.');
    }
    if (command === 'watch') {
      // Scan newest pages until the previous baseline overlaps; compare source
      // activity IDs instead of relative-time preview strings. New account-level
      // contacts, deletions and older edits still need broader reconciliation.
      rows = []; let cursor = null;
      for (let n = 0; n < 100 && !bounded(); n++) {
        const response = await transport.read('threads', cursor ? { limiter: String(cursor), limiter_type: 'early' } : {});
        const next = advanceCursor(cursor, response.limiter);
        const changed = response.threads.filter(thread => threadChanged(archive.manifest.threads[thread.user_id], thread));
        rows.push(...changed);
        archive.save('threads', response, { previousCursor: cursor, inventoryCheckpoint: { ...archive.manifest.inventory } });
        cursor = next.cursor;
        // A whole unchanged page provides a stronger overlap than one unchanged
        // item among many changed items. Preserve every changed item on this page.
        if (next.complete || changed.length === 0) break;
      }
      // Earlier interrupted runs may have discovered activity farther down the
      // list. Reconcile that queue even if today's newest page is unchanged.
      rows.push(...Object.entries(archive.manifest.conversations).filter(([, c]) => c.reconciliationPending).map(([id]) => archive.manifest.threads[id]).filter(Boolean));
      rows = [...new Map(rows.map(thread => [String(thread.user_id), thread])).values()];
    }
    phase = 'history';
    let index = 0, finished = 0;
    const outcomes = await Promise.allSettled(Array.from({ length: command === 'pilot' ? 1 : command === 'watch' ? 3 : 24 }, async () => {
      while (index < rows.length && !bounded()) {
        const thread = rows[index++], id = String(thread.user_id);
        const checkpoint = archive.manifest.conversations[id] || {};
        const channels = thread.channels.filter(c => c.enabled).map(c => c.type);
        if (!channels.length) { archive.manifest.conversations[id] = { ...checkpoint, failure: 'No enabled Inbox channel' }; archive.flush(); continue; }
        if (command !== 'watch' && historyCompleteForThread(thread, checkpoint)) { finished++; continue; }
        try {
          let windowsComplete = true;
          if (!checkpoint.profileSaved || command === 'watch') archive.save('details', await transport.read('details', { user_id: id }), { contactId: id });
          for (const channel of channels) {
            const old = archive.manifest.conversations[id]?.channels?.[channel];
            if (command !== 'watch' && old?.retainedHistoryComplete) continue;
            const known = command === 'watch' ? archive.knownEvents(id, channel) : null;
            let cursor = command === 'watch' ? null : old?.cursor || null;
            let windowComplete = false;
            for (let n = 0; n < 10000 && !bounded(); n++) {
              const response = await transport.read('messages', { user_id: id, limit: '50', type: channel,
                ...(cursor ? { limiter: String(cursor), limiter_type: 'early' } : {}) });
              const next = advanceCursor(cursor, response.limiter);
              // Watch snapshots retain the historical checkpoint, not the newer
              // window's nonterminal cursor. Missing IDs are appended at export.
              const retained = command === 'watch' ? { ...archive.manifest.conversations[id].channels?.[channel] } : null;
              archive.save('messages', response, { contactId: id, channel, previousCursor: cursor, historicalCheckpoint: retained });
              cursor = next.cursor;
              if (next.complete || (known && response.messages.some(e => known.has(String(e.message_id))))) { windowComplete = true; break; }
            }
            windowsComplete &&= windowComplete;
          }
          if (command === 'watch' && windowsComplete) archive.markReconciled(id);
          finished++; delete archive.manifest.conversations[id].failure; archive.flush();
          if (finished % 50 === 0 || command === 'pilot' || command === 'watch') progress({ stage: 'history', completedThisRun: finished, queued: rows.length });
        } catch (error) {
          archive.manifest.conversations[id] ||= {};
          archive.manifest.conversations[id].failure = 'Read failed; inspect authenticated source'; archive.flush();
          // Fail the whole run on schema/auth failures rather than silently
          // producing a seemingly complete backfill with foreign/missing data.
          stop = true; throw error;
        }
      }
    }));
    const rejected = outcomes.find(o => o.status === 'rejected');
    if (rejected) throw rejected.reason;
    run.status = bounded() ? 'checkpointed_session_limit_or_stop' : 'finished';
  } else run.status = 'finished';
} catch (error) {
  const reason = /timeout|timed out/i.test(error.message) ? 'timeout' : /closed|disconnected/i.test(error.message) ? 'browser disconnected' : /net::|network/i.test(error.message) ? 'network error' : 'unexpected browser error';
  failure = /^ManyChat|^Browserbase|^Unapproved|^Invalid|^Transport/.test(error.message) ? error : new Error(`ManyChat ${phase} failed (${reason}); saved checkpoint retained.`);
  run.status = 'failed'; run.failurePhase = phase;
}
finally {
  if (connection) { try { await connection.close(); } catch { failure ||= new Error('Browserbase release unconfirmed.'); run.releaseUnconfirmed = true; } }
  run.finishedAt = new Date().toISOString();
  try { archive.flush(true); progress(archive.export()); } finally { archive.close(); }
}
if (failure) { console.error(/^ManyChat|^Browserbase|^Unapproved|^Invalid|^Transport/.test(failure.message) ? failure.message : 'Transport failed; sensitive error details withheld.'); process.exitCode = 1; }
