/*
 * Device record cache — correctness scenarios in a signed-in browser tab.
 *
 * Paste this file into the console of a signed-in tab of the app (or run it
 * with a browser automation tool). It defines `window.rcc`. Every scenario
 * only tampers with THIS browser's own IndexedDB copy, then you reload and
 * call the matching verify; nothing is written to the server. Run with the
 * cache forced on for this device: `rcc.forceOn()`, then reload twice — the
 * first boot loads from the network and verifies once (a copy is painted only
 * where a verification succeeded), the second paints from the copy. Re-paste
 * after every reload (a reload clears `window.rcc`).
 *
 *   await rcc.forceOn()                       per-device override '1'
 *   await rcc.summary()                       the copy: models, rows, cursor
 *   await rcc.tamper('deleted')   → reload →  await rcc.verify('deleted')
 *   await rcc.tamper('stale')     → reload →  await rcc.verify('stale')
 *   await rcc.tamper('model')     → reload →  await rcc.verify('model')
 *   await rcc.tamper('permission')→ reload →  await rcc.verify('permission')
 *   await rcc.tamper('otherUser') → reload →  await rcc.verify('otherUser')
 *   await rcc.deviceOff()         → reload →  await rcc.verify('off')   (override '0': wipes, as sign-out does)
 *   await rcc.clearOverride()                 back to the server flag
 *
 * Results are counts and pass/fail only — no record contents are printed.
 */
(() => {
  const ns = Object.keys(localStorage).find((k) => k.endsWith(':auth'))?.slice(0, -'auth'.length);
  if (!ns) throw new Error('no signed-in session in this tab');
  const DB = ns + 'record-cache';
  const SS = 'rcc_scenario';
  // Never create the app's database: opening a name that does not exist would
  // create it empty at version 1, and the app (which creates its stores while
  // upgrading to version 1) could then never use it. Abort such an upgrade.
  const open = () => new Promise((resolve, reject) => {
    const req = indexedDB.open(DB);
    req.onupgradeneeded = () => req.transaction.abort();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const done = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
  const tx = async (stores, mode, fn) => {
    const db = await open();
    try {
      const t = db.transaction(stores, mode);
      const out = await fn(t);
      await new Promise((resolve, reject) => { t.oncomplete = resolve; t.onerror = () => reject(t.error); t.onabort = () => reject(t.error); });
      return out;
    } finally { db.close(); }
  };
  const exists = async () => (await indexedDB.databases()).some((d) => d.name === DB);
  const metas = async () => ((await exists()) ? tx(['meta'], 'readonly', (t) => done(t.objectStore('meta').getAll())) : []);
  const buckets = async (scope) => ((await exists()) ? tx(['buckets'], 'readonly', (t) => done(t.objectStore('buckets').getAll(IDBKeyRange.bound([scope], [scope, []])))) : []);
  const remember = (v) => sessionStorage.setItem(SS, JSON.stringify(v));
  const recall = () => JSON.parse(sessionStorage.getItem(SS) || 'null');
  const stats = () => (globalThis.__wasselRecordCache ? globalThis.__wasselRecordCache() : null);
  const waitVerified = async (ms = 60000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const s = stats();
      if (s && (s.state === 'stopped' || (s.lastSync && !s.lastSync.error && performance.getEntriesByName('wassell:cache:verified').length))) return s;
      if (s && s.state === 'running' && s.plannedCached === 0 && performance.getEntriesByName('wassell:cache:verified').length) return s;
      await new Promise((r) => setTimeout(r, 250));
    }
    return stats();
  };
  /** The biggest model in the copy (the one tampered with). */
  const pickModel = async () => {
    const [m] = await metas();
    if (!m) throw new Error('no device copy yet: forceOn() and reload first');
    const all = await buckets(m.scope);
    const byModel = new Map();
    for (const b of all) byModel.set(b.modelId, (byModel.get(b.modelId) || 0) + b.rows.length);
    const [modelId] = [...byModel.entries()].sort((a, b) => b[1] - a[1])[0];
    return { meta: m, all, modelId };
  };
  const put = (rows) => tx(['buckets'], 'readwrite', (t) => { for (const b of rows) t.objectStore('buckets').put(b); });
  const putMeta = (m) => tx(['meta'], 'readwrite', (t) => { t.objectStore('meta').put(m); });
  const digest = () => (globalThis.__wasselRecordDigest ? globalThis.__wasselRecordDigest() : {});

  window.rcc = {
    async forceOn() { localStorage.setItem(ns + 'wassell_record_cache', '1'); return 'override 1 set: reload'; },
    async deviceOff() { localStorage.setItem(ns + 'wassell_record_cache', '0'); remember({ scenario: 'off' }); return 'override 0 set: reload'; },
    async clearOverride() { localStorage.removeItem(ns + 'wassell_record_cache'); return 'override removed'; },
    async summary() {
      const ms = await metas();
      const out = [];
      for (const m of ms) {
        const bs = await buckets(m.scope);
        out.push({ scopes: ms.length, models: Object.keys(m.models).length, rows: bs.reduce((a, b) => a + b.rows.length, 0), cursor: m.cursor && m.cursor.ts, ageS: Math.round((Date.now() - m.writtenAt) / 1000) });
      }
      return { stats: stats(), copies: out };
    },
    async tamper(kind) {
      const { meta, all, modelId } = await pickModel();
      const mine = all.filter((b) => b.modelId === modelId && b.rows.length > 0);
      if (kind === 'deleted') {
        const b = mine[0];
        const ghost = { ...b.rows[0], id: b.b + '0000000-dead-4bad-8bad-' + Date.now().toString(16).padStart(12, '0').slice(-12), version: 1 };
        b.rows = [...b.rows, ghost];
        await put([b]);
        remember({ scenario: kind, modelId, id: ghost.id });
      } else if (kind === 'stale') {
        const b = mine[0];
        const row = b.rows[0];
        const before = row.version;
        b.rows = [{ ...row, version: Math.max(0, (row.version || 1) - 1), data: { ...row.data, __rcc_marker: true } }, ...b.rows.slice(1)];
        await put([b]);
        remember({ scenario: kind, modelId, id: row.id, version: before });
      } else if (kind === 'model') {
        meta.models[modelId].fp = 'tampered';
        await putMeta(meta);
        remember({ scenario: kind, modelId });
      } else if (kind === 'permission') {
        meta.uf = 'tampered';
        await putMeta(meta);
        remember({ scenario: kind });
      } else if (kind === 'otherUser') {
        const other = '00000000-0000-4000-8000-0000000000ff';
        await putMeta({ ...meta, scope: other, userId: 'someone-else' });
        await put([{ ...mine[0], scope: other }]);
        remember({ scenario: kind, other });
      } else throw new Error('unknown scenario ' + kind);
      return `tampered (${kind}): reload, re-paste, then rcc.verify('${kind}')`;
    },
    async verify(kind) {
      const memo = recall();
      if (!memo || memo.scenario !== kind) throw new Error('tamper first');
      // With the device switched off there is no session to wait for.
      const s = kind === 'off' ? stats() : await waitVerified();
      const res = { scenario: kind, state: s && s.state, plannedCached: s && s.plannedCached, lastSync: s && s.lastSync && { mismatched: s.lastSync.mismatched.length, repaired: s.lastSync.repairedRows, removed: s.lastSync.removedRows, error: s.lastSync.error } };
      if (kind === 'deleted') {
        await new Promise((r) => setTimeout(r, 4000));
        const bs = await buckets((await metas())[0].scope);
        res.ghostInCopy = bs.some((b) => b.rows.some((r) => r.id === memo.id));
        res.pass = !res.ghostInCopy && (res.lastSync ? res.lastSync.removed >= 1 : false);
      } else if (kind === 'stale') {
        await new Promise((r) => setTimeout(r, 4000));
        const bs = await buckets((await metas())[0].scope);
        const row = bs.flatMap((b) => b.rows).find((r) => r.id === memo.id);
        res.copyVersion = row && row.version;
        res.markerGone = !!row && !row.data.__rcc_marker;
        res.pass = !!row && res.markerGone && row.version >= memo.version && (res.lastSync ? res.lastSync.repaired >= 1 : false);
      } else if (kind === 'model') {
        const m = (await metas())[0];
        res.modelRewritten = m.models[memo.modelId] && m.models[memo.modelId].fp !== 'tampered';
        res.paintedOthers = s && s.plannedCached > 0;
        res.pass = !!res.modelRewritten && !!res.paintedOthers;
      } else if (kind === 'permission') {
        const m = (await metas())[0];
        res.discarded = s && s.plannedCached === 0;
        res.rewritten = !!m && m.uf !== 'tampered';
        res.pass = !!res.discarded && res.rewritten;
      } else if (kind === 'otherUser') {
        const ms = await metas();
        const bs = await buckets(memo.other);
        res.otherMeta = ms.some((m) => m.scope === memo.other);
        res.otherBuckets = bs.length;
        res.pass = !res.otherMeta && res.otherBuckets === 0;
      } else if (kind === 'off') {
        await new Promise((r) => setTimeout(r, 2000));
        const ms = await metas();
        res.copies = ms.length;
        res.pass = ms.length === 0;
      }
      res.digestModels = Object.keys(digest()).length;
      return res;
    },
  };
  return 'rcc ready';
})();
