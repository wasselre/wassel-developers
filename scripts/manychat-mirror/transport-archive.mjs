import { mkdirSync, existsSync, readFileSync, readdirSync, openSync, closeSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicWrite } from './archive.mjs';
import { ACCOUNT_ID } from './collector.mjs';
import { normalizeEvents, validatePage, threadChanged } from './transport.mjs';

export function historyCompleteForThread(thread, checkpoint) {
  const channels = thread?.channels?.filter(channel => channel.enabled).map(channel => channel.type) || [];
  return !!checkpoint?.profileSaved && channels.length > 0 && channels.every(channel => checkpoint.channels?.[channel]?.retainedHistoryComplete === true);
}

export class TransportArchive {
  constructor(output) {
    this.output = output;
    this.eventIds = new Map();
    for (const folder of ['raw-transport', 'profiles']) mkdirSync(join(output, folder), { recursive: true, mode: 0o700 });
    this.lockPath = join(output, '.transport.lock');
    try { this.lock = openSync(this.lockPath, 'wx', 0o600); }
    catch { throw new Error('Transport archive lock held; inspect its owner.'); }
    writeFileSync(this.lock, JSON.stringify({ pid: process.pid, accountId: ACCOUNT_ID, startedAt: new Date().toISOString() }));
    try {
      this.manifest = existsSync(join(output, 'manifest.json')) ? JSON.parse(readFileSync(join(output, 'manifest.json'), 'utf8')) :
        { version: 2, accountId: ACCOUNT_ID, transport: 'authenticated_internal_inbox_reads', inventory: { complete: false, cursor: null }, threads: {}, conversations: {}, runs: [] };
      if (this.manifest.accountId !== ACCOUNT_ID || this.manifest.version !== 2) throw new Error('Transport archive account/format mismatch.');
      this.appliedFiles = new Set(this.manifest.appliedRawFiles || []);
      this.messageFiles = new Map();
      this.loadedEventIds = new Set();
      this.recover();
    } catch (error) { this.close(); throw error; }
  }
  flush(force = false) {
    // Each raw page is already fsynced before its checkpoint changes. Avoid
    // rewriting the account-wide index (thousands of contacts) on every page.
    if (!force && this.lastFlushAt && Date.now() - this.lastFlushAt < 5000) return;
    this.manifest.appliedRawFiles = [...this.appliedFiles];
    atomicWrite(join(this.output, 'manifest.json'), JSON.stringify(this.manifest) + '\n'); this.lastFlushAt = Date.now();
  }
  save(kind, response, { contactId, channel, previousCursor = null, historicalCheckpoint, inventoryCheckpoint } = {}) {
    validatePage(kind, response, contactId);
    const snapshot = { accountId: ACCOUNT_ID, kind, contactId, channel, previousCursor, historicalCheckpoint, inventoryCheckpoint, observedAt: new Date().toISOString(), response };
    const file = `${kind}-${contactId || 'inventory'}-${randomUUID()}.json`;
    atomicWrite(join(this.output, 'raw-transport', file), JSON.stringify(snapshot) + '\n');
    this.apply(snapshot); this.appliedFiles.add(file);
    if (kind === 'messages') this.indexMessageFile(file);
    this.flush();
  }
  markReconciled(contactId) {
    if (!/^\d+$/.test(contactId) || !this.manifest.threads[contactId]) throw new Error('Transport reconciliation identity missing.');
    const snapshot = { accountId: ACCOUNT_ID, kind: 'reconciled', contactId, observedAt: new Date().toISOString() };
    const file = `reconciled-${contactId}-${randomUUID()}.json`;
    atomicWrite(join(this.output, 'raw-transport', file), JSON.stringify(snapshot) + '\n');
    this.apply(snapshot); this.appliedFiles.add(file); this.flush();
  }
  apply(snapshot) {
    if (snapshot.accountId !== ACCOUNT_ID) throw new Error('Foreign account in transport archive.');
    const { kind, response, contactId, channel, observedAt } = snapshot;
    if (kind === 'reconciled') {
      if (!/^\d+$/.test(contactId) || !this.manifest.threads[contactId]) throw new Error('Transport reconciliation identity missing.');
      const entry = this.manifest.conversations[contactId] ||= {};
      entry.reconciliationPending = false; entry.reconciledAt = observedAt; return;
    }
    validatePage(kind, response, contactId);
    if (kind === 'threads') {
      for (const thread of response.threads) {
        // Discovery must not acknowledge unseen activity. Keep a durable queue
        // until all required message windows have actually been saved.
        if (snapshot.inventoryCheckpoint && threadChanged(this.manifest.threads[thread.user_id], thread)) (this.manifest.conversations[thread.user_id] ||= {}).reconciliationPending = true;
        this.manifest.threads[thread.user_id] = { page_id: thread.page_id, user_id: thread.user_id,
        channels: thread.channels.filter(channel => channel.enabled), sort_id: thread.sort_id, timestamp: thread.timestamp,
        last_lc_event: { message_id: thread.last_lc_event?.message_id } };
      }
      this.manifest.inventory = { complete: response.limiter === null, cursor: response.limiter, observedAt,
        boundary: response.limiter === null ? 'source_terminal_cursor' : 'in_progress', contactInventoryReconciled: false };
      if (snapshot.inventoryCheckpoint) this.manifest.inventory = snapshot.inventoryCheckpoint;
    } else if (kind === 'details') {
      atomicWrite(join(this.output, 'profiles', `${contactId}.json`), JSON.stringify(response.user) + '\n');
      (this.manifest.conversations[contactId] ||= {}).profileSaved = true;
      this.manifest.conversations[contactId].profileObservedAt = observedAt;
    } else {
      const identity = JSON.stringify([contactId, channel]);
      const ids = this.eventIds.get(identity) || new Set();
      for (const event of response.messages) ids.add(String(event.message_id));
      this.eventIds.set(identity, ids);
      const entry = this.manifest.conversations[contactId] ||= {};
      entry.channels ||= {};
      entry.channels[channel] = { cursor: response.limiter, retainedHistoryComplete: response.limiter === null,
        boundary: response.limiter === null ? 'source_terminal_cursor' : 'in_progress', observedAt };
      if (snapshot.historicalCheckpoint?.retainedHistoryComplete) entry.channels[channel] = { ...snapshot.historicalCheckpoint, reconciledAt: observedAt };
    }
  }
  recover() {
    // If raw bytes survived a crash before checkpoint, apply them in observation
    // order. Restart identity is source event/message ID, never text/date hashes.
    const files = readdirSync(join(this.output, 'raw-transport')).filter(f => f.endsWith('.json'));
    for (const file of files) this.indexMessageFile(file);
    const pending = files.filter(file => !this.appliedFiles.has(file)).map(file => ({ file, snapshot: JSON.parse(readFileSync(join(this.output, 'raw-transport', file), 'utf8')) }))
      .sort((a, b) => a.snapshot.observedAt.localeCompare(b.snapshot.observedAt) || (a.snapshot.kind === 'reconciled' ? 1 : 0) - (b.snapshot.kind === 'reconciled' ? 1 : 0));
    for (const { file, snapshot } of pending) { this.apply(snapshot); this.appliedFiles.add(file); }
    this.flush(true);
  }
  indexMessageFile(file) {
    const id = /^messages-(\d+)-/.exec(file)?.[1];
    if (id) { const files = this.messageFiles.get(id) || []; files.push(file); this.messageFiles.set(id, files); }
  }
  snapshots() {
    return readdirSync(join(this.output, 'raw-transport')).filter(f => f.endsWith('.json'))
      .map(f => JSON.parse(readFileSync(join(this.output, 'raw-transport', f), 'utf8')));
  }
  knownEvents(contactId, channel) {
    const identity = JSON.stringify([contactId, channel]);
    if (!this.loadedEventIds.has(identity)) {
      const ids = this.eventIds.get(identity) || new Set();
      for (const file of this.messageFiles.get(contactId) || []) {
        const snapshot = JSON.parse(readFileSync(join(this.output, 'raw-transport', file), 'utf8'));
        if (snapshot.accountId !== ACCOUNT_ID || snapshot.contactId !== contactId) throw new Error('Transport event cache scope mismatch.');
        if (snapshot.channel !== channel) continue;
        validatePage('messages', snapshot.response, contactId);
        for (const event of snapshot.response.messages) ids.add(String(event.message_id));
      }
      this.eventIds.set(identity, ids); this.loadedEventIds.add(identity);
    }
    return new Set(this.eventIds.get(identity) || []);
  }
  export() {
    const messages = new Map(), events = new Map();
    const snapshots = this.snapshots().sort((a, b) => a.observedAt.localeCompare(b.observedAt));
    for (const snapshot of snapshots.filter(s => s.kind === 'messages')) {
      const normalized = normalizeEvents(snapshot.response.messages, snapshot.channel);
      for (const message of normalized.messages) messages.set(message.key, { ...message, observedAt: snapshot.observedAt });
      for (const event of normalized.system) events.set(event.key, { ...event, observedAt: snapshot.observedAt });
    }
    const writeRows = (name, rows) => atomicWrite(join(this.output, name), rows.map(r => JSON.stringify(r) + '\n').join(''));
    writeRows('messages.jsonl', [...messages.values()].sort((a, b) => a.timestampSourceSeconds - b.timestampSourceSeconds || a.sortId - b.sortId));
    writeRows('system-events.jsonl', [...events.values()].sort((a, b) => a.sortId - b.sortId));
    const threads = new Map();
    for (const snapshot of snapshots.filter(s => s.kind === 'threads')) for (const thread of snapshot.response.threads) threads.set(thread.user_id, thread);
    writeRows('conversations.jsonl', [...threads.values()]);
    const profiles = readdirSync(join(this.output, 'profiles')).filter(f => /^\d+\.json$/.test(f)).map(f => JSON.parse(readFileSync(join(this.output, 'profiles', f), 'utf8')));
    writeRows('contacts.jsonl', profiles);
    const completed = Object.entries(this.manifest.threads).filter(([id, thread]) => historyCompleteForThread(thread, this.manifest.conversations[id])).length;
    const receipt = { accountId: ACCOUNT_ID, generatedAt: new Date().toISOString(), conversationsDiscovered: Object.keys(this.manifest.threads).length,
      conversationsCompleted: completed, uniqueMessages: messages.size, systemEvents: events.size, profiles: profiles.length,
      pendingReconciliations: Object.values(this.manifest.conversations).filter(c => c.reconciliationPending).length,
      sourceInventoryTerminal: this.manifest.inventory.complete, retainedHistoryCompleteForInboxInventory: this.manifest.inventory.complete && completed === Object.keys(this.manifest.threads).length,
      fullAccountHistoryVerified: false, contactInventoryReconciled: false, mediaOriginalsArchived: false, appFeedActive: false,
      limitations: ['Internal UI transport may change; not a public ManyChat API.', 'Only history retained/exposed by connected Inbox channels.',
        'Inbox inventory has not been reconciled with every contact.', 'Attachment references are preserved; consult the separate media index for downloaded originals.',
        'Opening bootstrap closed thread may affect read state; history reads do not replay acknowledgement/send endpoints.'], runs: this.manifest.runs };
    atomicWrite(join(this.output, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
    return receipt;
  }
  close() { if (this.lock !== undefined) { closeSync(this.lock); this.lock = undefined; unlinkSync(this.lockPath); } }
}
