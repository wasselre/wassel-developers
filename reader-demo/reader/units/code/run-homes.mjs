// PAID=1 node code/run-homes.mjs <homes.json> <picture root/> <phase> --cap <usd> [--only id,id]   from units/.
// Run again to resume: saved answers are reused, nothing is paid twice.
import { one } from './core.mjs';
import { makeAsk, read, write, NotPaid } from './ai.mjs';
const arg = process.argv.slice(2), opt = (k) => (arg.includes(k) ? arg[arg.indexOf(k) + 1] : null);
const [file, root, phase] = arg, cap = Number(opt('--cap')), only = opt('--only')?.split(',');
if (!file || !root || !phase || !(cap > 0)) throw new Error('use: run-homes.mjs <homes.json> <root/> <phase> --cap <usd>');
if (!process.env.BOOK) throw new Error('BOOK (the run folder) is not set'); const here = process.env.BOOK + '/';
const homes = read(file).filter((h) => !only || only.includes(h.id)), { ask, total } = makeAsk(here.slice(0, -1), phase, cap, 99);
const out = `${here}predictions-${phase}.json`, done = new Map(), queue = [...homes];
let stop = '', failed = 0; const fits = new Map(); // fits: what the size check saw, so that another limit can be scored free
const worker = async () => {
  while (queue.length && !stop) {
    const h = queue.shift();
    try { const { pred, floors } = await one(ask, h, root); done.set(h.id, pred); fits.set(h.id, floors.map((f) => f.fit ?? null)); console.log(h.id, `$${pred.cost}`); }
    catch (x) { if (x instanceof NotPaid) stop = x.message; else { failed++; console.log(h.id, 'ERROR', x.message); } }
    write(out, homes.filter((k) => done.has(k.id)).map((k) => done.get(k.id))); write(`${here}fit-${phase}.json`, homes.filter((k) => fits.has(k.id)).map((k) => ({ id: k.id, fit: fits.get(k.id) })));
  }
};
await Promise.all(Array.from({ length: Number(process.env.CALLS_AT_ONCE ?? 3) }, worker));
console.log(`${done.size} of ${homes.length} homes, ${failed} errors, ${phase} $${total(phase).toFixed(2)}, all $${total().toFixed(2)}${stop ? ` STOPPED ${stop}` : ''}`);
