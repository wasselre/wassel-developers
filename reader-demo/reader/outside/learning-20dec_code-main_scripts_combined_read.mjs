// Combined reader, the AI half: one page at a time with a short note, every answer saved at once, a hard money stop.
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { z } from 'zod';
import { PageReadSchema, READ_SYSTEM } from './learning-20dec_code-main_api__lib_projectReader_prompts.ts';
export const Half = z.object({ building: z.string(), unit: z.string() }).nullable();
export const Schema = z.object({ note: z.object({ block: z.string(), column_titles: z.array(z.string()), last_unit: z.string() }), unfinished: Half, site_map: z.object({ block: z.string(), home_count: z.number() }).nullable(), ...PageReadSchema.shape });
export const SYSTEM = `${READ_SYSTEM}

This file is read one page at a time. With the page you get a short note from the pages before it: the block, building or section those pages were in, the column titles of the last table, the last unit read, and the unit cut off at the bottom of the page before, if any.
- If this page prints no block or building of its own, the units on it belong to the block in the note: put that block's number in building. If this page prints its own, use the page's.
- If the table on this page has no header row, read its columns by the column titles in the note.
- Return the note for the next page in note. Change block only when this page prints a new one, and keep everything else the page does not change. block is the number or letter alone.
- If the last card or row on this page is cut off by the page end, still return it with what this page shows, and put its building and unit in unfinished. Otherwise unfinished is null.
- If the note names an unfinished unit and this page starts with the rest of that card (a status, price, floor or area with no unit number above it), return it as the first entry, with the building and unit from the note and only what this page shows.
- If this page is a site map or block plan (numbered plots or villas drawn between streets, with no table of areas, prices or statuses), this rule comes before the floor plate rule: use document_type "other", return an empty units array, and fill site_map with the block and how many numbered homes are drawn, counting them one by one. Parks, mosques and services are not homes. On every other page site_map is null.`;
export const MAX_OUT = 16000, room = (f) => !f ? MAX_OUT : Math.min(32000, Math.max(8000, 6000 + 450 * Math.max(f.prices.length, f.statuses.length))), IN = 4e-6, OUTP = 20e-6, WORST_IN = 9000 * IN;

export function budget(limit, already = 0) { // pages of several files run side by side, so money is held before each call
  let spent = already, held = 0;
  return { get spent() { return spent; }, get held() { return held; }, hold(x) { if (spent + held + x > limit) return false; held += x; return true; }, settle(x, cost) { held -= x; spent += cost; } };
}
export async function realAsk() {
  const { default: Anthropic } = await import('@anthropic-ai/sdk'); const { zodOutputFormat } = await import('@anthropic-ai/sdk/helpers/zod');
  const client = new Anthropic({ maxRetries: 3, timeout: 600_000 }), format = zodOutputFormat(Schema);
  return async ({ image, given, max }) => {
    const r = await client.messages.create({ model: 'claude-opus-5-5', max_tokens: max, system: SYSTEM, output_config: { effort: 'high', format }, messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } }, { type: 'text', text: `Note from the earlier pages: ${given}\n\nRead this page.` }] }] });
    return { text: r.content.find((b) => b.type === 'text')?.text ?? '', stop: r.stop_reason, in: r.usage.input_tokens, out: r.usage.output_tokens };
  };
}
/** Reads one file. Saved answers are reused, never paid for twice. Returns the calls, one per page. */
export async function readFile({ name, pages, dir, ask, money, image, facts }) {
  mkdirSync(dir, { recursive: true }); const save = `${dir}/${name}.json`, calls = existsSync(save) ? JSON.parse(readFileSync(save, 'utf8')) : [];
  let note = { block: '', column_titles: [], last_unit: '', unfinished: null };
  for (let p = 1; p <= pages; p++) {
    const given = JSON.stringify(note); let c = calls.find((x) => x.page === p && x.stop);
    if (!c) {
      const max = room(facts?.[p - 1]), hold = WORST_IN + max * OUTP; let got;
      while (!(got = money.hold(hold)) && money.held > 1e-9) await new Promise((r) => setTimeout(r, 300)); // other pages may give money back
      if (!got) { calls.push({ page: p, error: 'money limit' }); break; }
      c = { page: p, given }; let cost = 0;
      try { const r = await ask({ name, page: p, image: image(name, p), given, max }); cost = r.in * IN + r.out * OUTP; Object.assign(c, r, { cost }); }
      catch (e) { c.error = `call failed: ${e.status ?? ''} ${String(e.message).slice(0, 160)}`; }
      money.settle(hold, cost); const old = calls.findIndex((x) => x.page === p); if (old >= 0) calls[old] = c; else calls.push(c);
      writeFileSync(save, JSON.stringify(calls, null, 1));
      if (c.error && /40[0-4]|credit/.test(c.error)) break; // a wrong key or no credit: stop, don't try 160 times
    }
    const a = parse(c); if (a.note) note = { ...a.note, unfinished: a.unfinished ?? null }; else note = { ...note, unfinished: null };
  }
  return calls.filter((x) => x.page <= pages).sort((a, b) => a.page - b.page);
}
export function parse(c) {
  if (c.error) return { error: c.error };
  if (c.stop === 'end_turn') try { const a = JSON.parse(c.text); if (a.site_map) a.units = []; return a; } catch { return { error: 'answer not readable' }; }
  const n = c.text?.match(/"note":(\{[^{}]*\})/), m = c.text?.match(/"site_map":(\{[^{}]*\})/); // the note comes first, so a cut answer still hands it on
  return { error: 'answer cut (' + c.stop + ')', note: n && JSON.parse(n[1]), site_map: m ? JSON.parse(m[1]) : null };
}
export const toPages = (calls, facts, total) => Array.from({ length: total }, (_, i) => { const c = calls.find((x) => x.page === i + 1), a = c ? parse(c) : { error: 'never reached' }; return { page: i + 1, units: a.units ?? [], facts: facts[i], site_map: a.site_map, unfinished: a.unfinished, error: a.error }; });
