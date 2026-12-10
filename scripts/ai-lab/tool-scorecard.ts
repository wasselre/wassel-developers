/**
 * Stage 3 harness, part 3 (9 Dec 2026): the per-tool scorecard. Every gold question (gold-questions.mjs) is run
 * through the agent's own tool code (TurnTools.execute) on the real catalogue (real-catalog.mjs), with no model,
 * and marked right or wrong against the answer taken from the records. No AI, no network. Local files only.
 *
 * Run: node node_modules/esbuild/bin/esbuild scripts/ai-lab/tool-scorecard.ts --bundle --platform=node --format=esm --outfile=<tmp>/s.mjs
 *      node <tmp>/s.mjs <catalog.json> <gold.json> <out-dir>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { TurnTools } from '../../api/_lib/appAgent/tools';
import { fittingUnits, validateCriteria } from '../../api/_lib/appAgent/catalog';
import { monthYear } from '../../api/_lib/appAgent/dates';
import type { AgentContext } from '../../src/lib/whatsappAgent/types';

const [catalogFile, goldFile, outDir] = process.argv.slice(2);
if (!catalogFile || !goldFile || !outDir) throw new Error('usage: <catalog.json> <gold.json> <out-dir>');
const catalog = JSON.parse(readFileSync(catalogFile, 'utf8'));
const gold = JSON.parse(readFileSync(goldFile, 'utf8')).questions as Array<{
  id: string; topic: string; question: string; tool: string; input: Record<string, unknown>; expect: string; facts: Record<string, any>; why: string;
}>;

const context = (question: string): AgentContext => ({
  session: 'lab', chat_wid: 'lab', client_id: 'lab', now: new Date().toISOString(), language: 'ar',
  messages: [{ id: 'm1', role: 'customer', text: question, at: new Date().toISOString() }],
  calls: [], profiles: [], main_project: null, original_attribution: {}, commitments: [], asked: [], sent_projects: [], pending_questions: [],
  answered_questions: [], projects: catalog.projects, units: catalog.units, unavailable_units: catalog.unavailable_units ?? [], appointments: [],
} as unknown as AgentContext);

type Verdict = { ok: boolean | null; got: string };
const ids = (x: unknown) => new Set(((x as any[]) ?? []).map((u) => u.id));
const near = (a: unknown, b: unknown) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.005);

function judge(q: (typeof gold)[number], out: any, error: string | null): Verdict {
  const f = q.facts ?? {};
  if (q.tool === 'search') {
    if (q.expect === 'clarify') return { ok: null, got: 'model step (ask which project first)' };
    if (q.topic === 'view' && !error) {
      // A view question is answered by the units' view/facing values, not by a count.
      const seen = (out.units ?? []).filter((u: any) => u.view || u.facing).length;
      return q.expect === 'known' ? { ok: seen > 0, got: `${seen} units shown with a view or facing` } : { ok: seen === 0, got: `${seen} units shown with a view or facing` };
    }
    if (error) return { ok: q.expect !== 'known', got: `refused: ${error.slice(0, 120)}` };
    const total = out.total_units as number;
    if (q.expect === 'known') {
      const all = ids(fittingUnits(context(q.question), validateCriteria(stripName(q.input))).matched);
      const must = (f.must_include_unit_ids ?? []) as string[];
      const missing = must.filter((id) => !all.has(id));
      const ok = total === f.fit_count && !missing.length;
      return { ok, got: `${total} units (gold ${f.fit_count})${missing.length ? `, missing ${missing.length} expected` : ''}` };
    }
    // not_offered (board step 4-6): no fitting unit, AND the unit's status (reserved/sold) so the assistant can say why.
    if (q.expect === 'not_offered') return { ok: total === 0 && out.unit_status?.status === f.unit_status, got: `${total} units, status ${out.unit_status?.status ?? '-'} (gold ${f.unit_status}), ${out.unit_status?.similar_available?.length ?? 0} similar` };
    // unknown / no_match: the tool must return no fitting unit, never a near miss as a match.
    return { ok: total === 0, got: `${total} units` };
  }
  if (error) return { ok: false, got: `refused: ${error.slice(0, 120)}` };
  switch (q.tool) {
    case 'payment_plans': {
      if (q.expect === 'unknown') return { ok: !out.plans?.length && !out.approved_text, got: `${out.plans?.length ?? 0} plans` };
      const want = (f.plans ?? []) as any[];
      const got = (out.plans ?? []) as any[];
      const match = want.every((w) => got.some((g) => near(g.down, w.down) && near(g.on_handover, w.on_handover)));
      return { ok: got.length === want.length && match, got: `${got.length} plans (gold ${want.length})${match ? '' : ', percentages differ'}` };
    }
    case 'project_buildings': {
      const h = out.project_handover ?? null;
      if (q.expect === 'unknown') return { ok: !h && !out.buildings?.length, got: `handover ${h}` };
      // Tools show dates as month and year (replay C015, 9 Dec); the gold keeps the stored date.
      return { ok: h === f.handover_date || (!!h && h === monthYear(f.handover_date, 'ar')), got: `handover ${h} (gold ${f.handover_date})` };
    }
    case 'project_location': {
      const ok = out.location_link === f.location_link || (!!out.location_link && !!f.location_link && sameCoords(out.location_link, f.location_link));
      const placeOk = (!f.city || out.city === f.city) && (!f.district || out.district === f.district);
      return { ok: ok && placeOk, got: `link ${ok ? 'ok' : out.location_link}; city ${out.city ?? '-'} / district ${out.district ?? '-'} (gold ${f.city ?? '-'} / ${f.district ?? '-'})` };
    }
    case 'project_media': {
      const photos = out.photo_count ?? 0; const videos = out.video_links?.length ?? 0; const bro = out.brochure_link ?? null;
      const ok = (photos > 0) === (f.photo_count > 0) && (!!bro) === (!!f.brochure_link) && (videos > 0) === ((f.video_count ?? 0) > 0);
      return { ok, got: `photos ${photos} (gold ${f.photo_count}), videos ${videos} (gold ${f.video_count ?? 0}), brochure ${bro ? 'yes' : 'no'} (gold ${f.brochure_link ? 'yes' : 'no'})` };
    }
    case 'check_unit_plans': {
      const n = out.units_with_plan_image;
      return { ok: n === f.units_with_plan, got: `units with a plan ${n} (gold ${f.units_with_plan})` };
    }
    case 'get_project_facts': {
      // What the model sees: the count, and at most 30 units (so their price range).
      const count = out.available_units as number; const units = (out.units ?? []) as any[];
      const pr = out.ranges?.price; const prices = pr ? [pr.min, pr.max] : units.map((u) => u.price).filter((p) => typeof p === 'number');
      const ok = count === f.offered_units && (!f.price_range || (near(Math.min(...prices), f.price_range.min) && near(Math.max(...prices), f.price_range.max)));
      return { ok, got: `${count} units, ${units.length} shown (gold ${f.offered_units}), price shown ${prices.length ? `${Math.min(...prices)}–${Math.max(...prices)}` : '-'} (gold ${f.price_range ? `${f.price_range.min}–${f.price_range.max}` : '-'})` };
    }
  }
  return { ok: null, got: 'no judge for this tool' };
}
const sameCoords = (a: string, b: string) => { const n = (s: string) => (s.match(/-?\d+\.\d+/g) ?? []).map((x) => Number(x).toFixed(4)).join(','); return n(a) !== '' && n(a) === n(b); };
const stripName = (input: Record<string, unknown>) => { const { project_name: _n, ...rest } = input; return rest; };

const rows: Array<Record<string, unknown>> = [];
for (const q of gold) {
  const tools = new TurnTools(context(q.question));
  let out: unknown = null; let error: string | null = null;
  try { out = await tools.execute(q.tool, q.input); } catch (e) { error = (e as Error).message; }
  const v = judge(q, out, error);
  rows.push({ id: q.id, topic: q.topic, tool: q.tool, expect: q.expect, ok: v.ok, got: v.got, why: q.why, question: q.question.slice(0, 140) });
}
const byTool: Record<string, { right: number; wrong: number; model_step: number }> = {};
for (const r of rows) { const t = (byTool[r.tool as string] ??= { right: 0, wrong: 0, model_step: 0 }); if (r.ok === true) t.right++; else if (r.ok === false) t.wrong++; else t.model_step++; }
writeFileSync(`${outDir}/scorecard.json`, JSON.stringify({ byTool, rows }, null, 1));
const scored = rows.filter((r) => r.ok !== null);
console.log(JSON.stringify({ questions: rows.length, scored: scored.length, right: scored.filter((r) => r.ok).length, byTool }, null, 1));
