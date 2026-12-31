// Every call the pages make to the server (contract: API.md).
export class ReaderError extends Error { constructor(code, info = {}) { super(code); this.code = code; this.info = info; } }
const strip = ({ cost, calls, ...r }) => r; // never handed to a screen
export const openQuestions = (h) => h.questions.filter((q) => q.answer === undefined);
export const homeState = (h) => (h.state === 'confirmed' || h.state === 'left_out' ? h.state : openQuestions(h).length ? 'needs_answer' : 'ready');

async function ask(path, opt) {
  let r;
  try { r = await fetch('/api' + path, opt); } catch { throw new ReaderError('no_connection'); }
  if (!r.ok) { const b = await r.json().catch(() => ({})); throw new ReaderError(b.code || 'failed', b); }
  return r;
}
const get = (p) => ask(p).then((r) => r.json());
const post = (p, body) => ask(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }).then((r) => r.json());
export const api = {
  files: () => get('/files').then((b) => b.files),
  upload: (type, parts) => { const f = new FormData(); f.append('type', type); for (const [slot, files] of Object.entries(parts)) for (const x of [files].flat()) f.append(slot, x, x.name); return ask('/files', { method: 'POST', body: f }).then((r) => r.json()).then((b) => b.file); },
  file: (id) => get(`/files/${id}`).then((b) => b.file),
  stop: (id) => post(`/files/${id}/stop`).then((b) => b.file),
  readAgain: (id) => post(`/files/${id}/read`).then((b) => b.file),
  remove: (id) => ask(`/files/${id}`, { method: 'DELETE' }).then(() => null),
  result: (id) => get(`/files/${id}/result`).then((b) => strip(b.record)),
  answer: (id, home, question, value) => post(`/files/${id}/answer`, { home, question, value }).then((b) => strip(b.record)),
  setHome: (id, home, change) => post(`/files/${id}/homes/${home}`, change).then((b) => b.home),
  confirmAll: (id) => post(`/files/${id}/confirm-all`).then((b) => strip(b.record)),
  save: (id, format) => ask(`/files/${id}/save?format=${format}`).then((r) => r.blob()),
};
