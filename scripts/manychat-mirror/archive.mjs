import { mkdirSync, openSync, closeSync, writeFileSync, fsyncSync, renameSync, readFileSync, readdirSync, existsSync, unlinkSync, realpathSync } from 'node:fs';
import { resolve, join, relative, isAbsolute, sep } from 'node:path';
import { randomUUID } from 'node:crypto';

export function atomicWrite(path, text) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  const fd = openSync(temporary, 'wx', 0o600);
  try { writeFileSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(temporary, path);
}

export function assertOutsideCheckout(output, checkout) {
  mkdirSync(output, { recursive: true, mode: 0o700 });
  const rel = relative(realpathSync(checkout), realpathSync(output));
  if (!rel || (!(rel === '..' || rel.startsWith(`..${sep}`)) && !isAbsolute(rel))) throw new Error('Archive must be outside the Git checkout.');
}

export function mergeSnapshots(snapshots) {
  const messages = new Map();
  let unidentifiedObservations = 0;
  for (const snapshot of snapshots) {
    for (const block of snapshot.blocks) {
      // Missing IDs are deliberately retained only in raw observations. Identical
      // text and minute timestamps do not establish message/event identity.
      if (!block.sourceId) { unidentifiedObservations++; continue; }
      const key = JSON.stringify([snapshot.accountId, snapshot.conversationId, snapshot.channel, block.sourceId]);
      const previous = messages.get(key);
      const { html: _html, ordinal: _ordinal, ...content } = block;
      const message = { key, accountId: snapshot.accountId, conversationId: snapshot.conversationId,
        channel: snapshot.channel, ...content, timestampUtc: null, timestampPrecision: 'minute_or_unknown',
        timezone: snapshot.timezone || null, firstSeenAt: previous?.firstSeenAt || snapshot.observedAt,
        lastSeenAt: snapshot.observedAt, mediaBytesArchived: false };
      messages.set(key, message);
    }
  }
  return { messages: [...messages.values()], unidentifiedObservations };
}

export class Archive {
  constructor(output, accountId) {
    if (!/^\d+$/.test(accountId)) throw new Error('Invalid account ID.');
    this.output = resolve(output); this.accountId = accountId;
    mkdirSync(join(this.output, 'raw'), { recursive: true, mode: 0o700 });
    this.lockPath = join(this.output, '.collector.lock');
    try {
      this.lockFd = openSync(this.lockPath, 'wx', 0o600);
      writeFileSync(this.lockFd, JSON.stringify({ pid: process.pid, accountId, startedAt: new Date().toISOString() }));
    } catch { throw new Error('Archive collector lock is held. Inspect its owner; do not remove an active lock.'); }
    try {
      const manifestPath = join(this.output, 'manifest.json');
      this.manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : {
        version: 1, accountId, startedAt: new Date().toISOString(), conversations: {}, runs: [],
      };
      if (this.manifest.accountId !== accountId) throw new Error('Archive belongs to another account.');
      this.flush();
    } catch (error) { this.close(); throw error; }
  }
  flush() { atomicWrite(join(this.output, 'manifest.json'), JSON.stringify(this.manifest, null, 2) + '\n'); }
  save(snapshot) {
    if (snapshot.accountId !== this.accountId || !/^\d+$/.test(snapshot.conversationId)) throw new Error('Archive account/conversation mismatch.');
    // Raw evidence is durable before advancing the checkpoint. A crash before
    // manifest update is recovered by reading all immutable chunks at export.
    const filename = `${snapshot.conversationId}-${randomUUID()}.jsonl`;
    atomicWrite(join(this.output, 'raw', filename), JSON.stringify(snapshot) + '\n');
    const old = this.manifest.conversations[snapshot.conversationId] || {};
    this.manifest.conversations[snapshot.conversationId] = {
      ...old, lastCapturedAt: snapshot.observedAt, checkpoint: {
        channel: snapshot.channel, oldestVisibleId: snapshot.blocks.find(b => b.sourceId)?.sourceId || null,
        boundary: 'in_progress', fullHistoryVerified: false,
      },
    };
    this.flush();
  }
  boundary(id, channel, detail) {
    const entry = this.manifest.conversations[id] ||= {};
    entry.channels ||= {};
    entry.channels[channel] = { ...detail, fullHistoryVerified: false };
    this.flush();
  }
  knownIds(id, channel) {
    const ids = new Set();
    for (const file of readdirSync(join(this.output, 'raw')).filter(f => f.startsWith(`${id}-`) && f.endsWith('.jsonl'))) {
      for (const line of readFileSync(join(this.output, 'raw', file), 'utf8').trim().split('\n')) {
        const snapshot = JSON.parse(line);
        if (snapshot.channel === channel) for (const block of snapshot.blocks) if (block.sourceId) ids.add(block.sourceId);
      }
    }
    return ids;
  }
  export() {
    const snapshots = readdirSync(join(this.output, 'raw')).filter(f => f.endsWith('.jsonl')).flatMap(f =>
      readFileSync(join(this.output, 'raw', f), 'utf8').trim().split('\n').map(line => JSON.parse(line)));
    snapshots.sort((a, b) => a.observedAt.localeCompare(b.observedAt) || a.sequence - b.sequence);
    if (snapshots.some(s => s.accountId !== this.accountId)) throw new Error('Foreign account found in raw archive.');
    const merged = mergeSnapshots(snapshots);
    atomicWrite(join(this.output, 'messages.jsonl'), merged.messages.map(m => JSON.stringify(m) + '\n').join(''));
    const receipt = { accountId: this.accountId, generatedAt: new Date().toISOString(),
      conversationsObserved: Object.keys(this.manifest.conversations).length,
      uniqueMessages: merged.messages.length, rawSnapshots: snapshots.length,
      unidentifiedObservations: merged.unidentifiedObservations, fullHistoryVerified: false,
      mediaBytesArchived: false, importToAppPerformed: false, runs: this.manifest.runs, inventory: this.manifest.inventory || null,
      conversations: this.manifest.conversations };
    atomicWrite(join(this.output, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
    return receipt;
  }
  close() {
    if (this.lockFd !== undefined) { closeSync(this.lockFd); this.lockFd = undefined; unlinkSync(this.lockPath); }
  }
}
