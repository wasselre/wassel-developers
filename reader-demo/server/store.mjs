// Files, their states, the person's answers: all on disk in the run folder, so a restart keeps the work.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { randomBytes } from 'node:crypto';
export const TYPES = ['price_list', 'unit_plan', 'floor_plan', 'project'];
export class Store {
  constructor(root = process.env.READER_RUN_DIR || path.join(os.tmpdir(), 'wassel-reader')) {
    this.root = path.resolve(root); fs.mkdirSync(path.join(this.root, 'files'), { recursive: true }); this.files = new Map();
    for (const id of fs.readdirSync(path.join(this.root, 'files'))) { const f = this.read(id, 'file.json'); if (!f) continue; if (f.state === 'reading') Object.assign(f, { state: 'waiting', pages_done: 0 }); this.files.set(id, f); }
    const t = path.join(this.root, 'page-token'); if (!fs.existsSync(t)) fs.writeFileSync(t, randomBytes(24).toString('hex'), { mode: 0o600 }); this.token = fs.readFileSync(t, 'utf8');
  }
  dir(id) { return path.join(this.root, 'files', id); }
  read(id, name) { try { return JSON.parse(fs.readFileSync(path.join(this.dir(id), name), 'utf8')); } catch { return null; } }
  write(id, name, x) { const to = path.join(this.dir(id), name); fs.writeFileSync(to + '.new', JSON.stringify(x, null, 1)); for (let i = 0; ; i++) try { fs.renameSync(to + '.new', to); return; } catch (e) { if (i > 40) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); } }
  save(f, change = {}) { Object.assign(f, change); if (this.files.has(f.id)) this.write(f.id, 'file.json', f); return f; }
  /** parts = [{slot, name, ext, bytes}]: kept under our own names; the person's file name is only a text */
  add(type, parts, pages) {
    const id = randomBytes(8).toString('hex'), up = path.join(this.dir(id), 'upload'); fs.mkdirSync(up, { recursive: true });
    const num = (p) => { const m = type === 'floor_plan' && /(?<!\d)(\d{1,4})\.\w+$/.exec(p.name); return m ? '-' + m[1] : ''; }; // the Reader tells the AI the page number at the end of this name
    const sent = parts.map((p, i) => { const to = path.join(up, `${p.slot}-${String(i + 1).padStart(2, '0')}${num(p)}.${p.ext}`); fs.writeFileSync(to, p.bytes); return { slot: p.slot, path: to }; }), last = Math.max(0, ...[...this.files.values()].map((f) => f.turn));
    const f = { id, name: [...new Set(parts.map((p) => p.name))].join(' + ').slice(0, 300), type, state: 'waiting', pages_done: 0, pages_total: pages, homes: 0, added_at: new Date().toISOString(), message: null, turn: last + 1, sent, pics: [] }; this.files.set(id, f); return this.save(f);
  }
  list() { return [...this.files.values()].sort((a, b) => (a.added_at < b.added_at ? 1 : a.added_at > b.added_at ? -1 : b.turn - a.turn)); }
  next() { return [...this.files.values()].filter((f) => f.state === 'waiting').sort((a, b) => a.turn - b.turn)[0]; }
  review(id) { return this.read(id, 'review.json') ?? { file: {}, homes: {} }; }
  ledger(id) { try { return JSON.parse(fs.readFileSync(path.join(this.dir(id), 'run', 'ledger.json'), 'utf8')).reduce((s, x) => s + (x.cost ?? 0), 0); } catch (e) { if (e.code === 'ENOENT') return 0; return Infinity; } } // cannot be read = nothing more is spent
  /** dollars spent or held by every reading of this run folder, also of files removed since */
  spent() { let gone = 0; try { gone = +fs.readFileSync(path.join(this.root, 'spent-removed'), 'utf8') || 0; } catch { /* none removed */ } return [...this.files.keys()].reduce((s, id) => s + this.ledger(id), gone); }
  /** the most the ledger of this file may reach. The Reader counts that ledger itself, so what it already holds is not taken off twice */
  left(id, cap) { return cap - this.spent() + this.ledger(id); }
  remove(id) { const l = this.ledger(id); if (l) { const t = path.join(this.root, 'spent-removed'); let g = 0; try { g = +fs.readFileSync(t, 'utf8') || 0; } catch { /* first */ } fs.writeFileSync(t, String(g + (Number.isFinite(l) ? l : 0))); } this.files.delete(id); fs.rmSync(this.dir(id), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}
