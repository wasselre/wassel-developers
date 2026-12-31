// The Reader's own last steps, in a process of their own (the switches in settings.mjs are read at load). node last-steps.mjs <reader folder> list|price|floors|cut <run folder> [..]
import fs from 'node:fs'; import { pathToFileURL } from 'node:url';
const [reader, what, run, ...more] = process.argv.slice(2), from = (f) => import(pathToFileURL(reader + f).href), read = (f) => JSON.parse(fs.readFileSync(`${run}/${f}`, 'utf8')), write = (f, x) => fs.writeFileSync(`${run}/${f}`, JSON.stringify(x, null, 1));
if (what === 'list') write('lists.json', (await from('lists/after.mjs')).listOut(read('read-lists.json')));
if (what === 'price') { const { afterPages } = await from('lists/after.mjs'); write('read-price.json', Object.fromEntries(Object.entries(read('read-set-price.json')).map(([id, P]) => [id, afterPages(P)]))); }
if (what === 'floors') { const { decide } = await from('floors/compare.mjs'), AB = read('AB.json'), C = read('C.json');
  write('floors.json', Object.fromEntries(Object.entries(AB).map(([id, r]) => [id, { w: r.w, h: r.h, flats_reading_A: r.A.flats.length, flats_reading_B: r.B.flats.length, printed_text_read: !!C[id]?.C, flats: decide(r.A.flats, r.B.flats, C[id]?.C ?? null) }]))); }
if (what === 'cut') { const { crop } = await from('project/lib.mjs'); for (const c of read('cuts.json')) await crop(more[0], c.page, c.box, 2300, c.out); } // SET_FILES = folder of the PDF
