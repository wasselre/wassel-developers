// Money guard of the paid check of the instruction changes (27 Dec 2026). HARD CAP $3.00 (the developer, 27 Dec) for everything together, starting from $0. Every ai.mjs asks this before each call.
// It counts the one ledger of this check, always. BOOK (a trial folder) can only ADD a ledger, never hide the real one. An open call counts with its worst case.
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const usd = Number(process.env.READER_CAP_USD); export const CAP_ALL = Number.isFinite(usd) && usd > 0 ? usd : 0; // dollars for everything in the run folder. READER_CAP_USD missing or not a number = 0 = no paid call
export const RUN = process.env.BOOK = process.env.DIR = path.resolve(process.env.READER_RUN_DIR || path.join(os.tmpdir(), 'reader-demo-run')); // ledger, kept answers, pictures: outside this folder. BOOK and DIR are always this same folder, so the cap counts every call
const same = (p) => process.platform !== 'win32' ? p : p.replace(/\\/g, '/').replace(/\/+$/, '').replace(/^\/([a-z])\//i, '$1:/').toLowerCase();
export const LEDGERS = [...new Set([RUN, process.env.BOOK].filter(Boolean).map(same))].map((d) => `${d}/ledger.json`);
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Windows refuses to read or replace a file for a moment while another process has it open: try again, so that no paid answer is lost */
export const steady = (f) => { for (let i = 0; ; i++) try { return f(); } catch (x) { if (i > 40 || !['EPERM', 'EBUSY', 'EACCES', 'ENOENT'].includes(x.code)) throw x; nap(50); } };
/** dollars spent (and held) in this check */
export const spentAll = () => LEDGERS.reduce((s, f) => s + (fs.existsSync(f) ? steady(() => JSON.parse(fs.readFileSync(f, 'utf8'))).reduce((a, x) => a + (x.cost ?? 0), 0) : 0), 0);
/** throws when this call could pass the cap */
export const guardAll = (worst) => { const t = spentAll(); if (!(worst >= 0) || !(t + worst <= CAP_ALL)) throw new Error(`cap of the instruction check: $${t.toFixed(2)} spent or held, this call could cost $${Number(worst).toFixed(2)}, cap $${CAP_ALL.toFixed(2)}`); };
