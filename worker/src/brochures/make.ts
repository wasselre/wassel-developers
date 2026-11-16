/**
 * brochure_make: a brochure for one of the company's projects (plan AI-24, ported from the source system
 * through scripts/product/neutralize.mjs). In order:
 *
 *   1. the facts: the project's verified facts and its available unit types (studioWriter/facts.ts);
 *   2. the pictures: the project's own pictures, each read once (what it shows, its light, its quality), plus
 *      each unit type's floor plan; pictures with words or a logo on them are never used;
 *   3. the plan: the profile's pages (one unit page per available unit type), written and pictured in one call:
 *      the writer fills each page's words from the facts only and picks its pictures by what the page wants;
 *      a page the facts or pictures cannot fill is left out (only optional pages);
 *   4. the numbers check: every number on every page must be in the facts; a page with one that is not goes
 *      back to the writer once, and what is still unverified is dropped;
 *   5. the drawing: Chromium draws the pages into a vector PDF (render.ts) in the company's brand, its logo
 *      and colours from Brand; the back cover's credit and contact lines come from the company profile
 *      (product rule 4), never from code;
 *   6. the PDF is saved in the project's Files, internal only: nothing sends it until a person holding
 *      studio.brochure_release releases it (migration 20261112500009).
 *
 * Left out of the port: the source system's street map (it calls a map provider this product has no reviewed
 * capability for) and its editable-document path (that editor is not in this product).
 */
import { randomUUID, createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ICON_KEYS, iconForFeature, isIconKey, paletteFromBrand } from '../studioDesigner/core/index.js';
import { PICTURE_KINDS, type PictureRead } from '../studioDesigner/ai.js';
import { downloadFile, shownDomain } from '../studioDesigner/context.js';
import { dHash, getSharp, hamming, smallJpeg, toJpeg } from '../studioDesigner/img.js';
import { listProjectPictures, type ProjectPicture } from '../studioDesigner/pictures.js';
import { studioModel } from '../ai/studioModels.js';
import { factsCatalog, loadProjectFacts, type ProjectFacts } from '../studioWriter/facts.js';
import { loadCompanyFacts } from '../studioWriter/context.js';
import { companyLabel, fillCompany, resolveBrand, WRITER_RULES, type BrandSettings } from '../studioWriter/core/index.js';
import { ALL_PROJECTS_MODEL_ID, loadProjectRecord, resolveLookupName } from '../marketing/script/facts.js';
import { ask, askCost, JobCancelled, loadSettings, type JobCtx } from './context.js';
import { LAYOUTS, lookFor, type BrochureLook, type PageCopy, type PageItem, type RenderPage } from './layouts.js';
import { renderBrochure } from './render.js';
import { cleanSpec, DEFAULT_SPEC, MAX_UNIT_PAGES, type BrochureSpec, type PagePlan } from './spec.js';

/** Which designer made a brochure, stamped in its plan. A brochure below the API's MIN_SENDABLE_MAKER cannot be released. */
export const MAKER_VERSION = 1;
/** The bucket every files row keeps its bytes in (the column's default). */
const FILES_BUCKET = 'wassel-files';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const str = { type: 'string' } as const;
const strArr = { type: 'array', items: str } as const;
const obj = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false } as Record<string, unknown>);

interface BrochureRow {
  id: string; brochure_no: number; project_id: string; profile_id: string | null; profile_version: number | null;
  orientation: 'portrait' | 'landscape'; language: 'ar' | 'ar_en'; note: string | null; status: string; requested_by_user_id: string | null;
  is_sample: boolean; cost_usd: number | null;
}

/* ── the company ──────────────────────────────────────────────────────── */

export interface CompanyProfile { display_name_ar?: string; display_name_en?: string; website?: string; support_phone?: string; support_email?: string; address_ar?: string }

/** The back cover's lines, from the company profile only: who made it, then how to reach the company. */
export function backCover(company: string, profile: CompanyProfile | null, developer: string | null): { credit: string | null; contact: string[]; domain: string } {
  const dev = (developer ?? '').trim();
  const credit = company ? (dev && dev !== company ? `تطوير: ${dev} · تسويق: ${company}` : `تطوير وتسويق: ${company}`) : null;
  const contact = [profile?.support_phone, profile?.support_email, profile?.address_ar]
    .map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean).slice(0, 4);
  return { credit, contact, domain: shownDomain(profile?.website ?? '') };
}

/** Who the brochure is for: the company's name, its tones from Brand and its logo as the file is. */
async function companyLook(sb: SupabaseClient): Promise<{ look: BrochureLook; company: string; profile: CompanyProfile | null }> {
  const b = await sb.from('app_marketing_brand').select('*').eq('id', true).maybeSingle();
  if (b.error) throw new Error(`brand read failed: ${b.error.message}`);
  const settings = b.data as Partial<BrandSettings> | null;
  const profile = (await loadCompanyFacts(sb)) as CompanyProfile | null;
  const brand = resolveBrand(settings, profile);
  const company = brand.nameAr || brand.nameEn;
  if (!company) throw new Error('set the company name in the Studio\'s Brand page first');
  let logo: BrochureLook['logo'] = null;
  if (settings?.logo_file_id) {
    try {
      const f = await downloadFile(sb, settings.logo_file_id);
      const sharp = await getSharp();
      const m = await sharp(f.bytes).metadata();
      const mime = f.mime === 'image/svg+xml' || f.mime === 'image/png' || f.mime === 'image/webp' ? f.mime : 'image/png';
      const bytes = mime === f.mime ? f.bytes : await sharp(f.bytes).png().toBuffer();
      logo = { dataUri: `data:${mime};base64,${bytes.toString('base64')}`, aspect: m.width && m.height ? m.width / m.height : 2.5 };
    } catch (e) {
      // The brochure prints the company's name instead; the person sees the brochure and can fix the logo.
      console.error('[brochures] the company logo could not be read; the name is printed instead:', e instanceof Error ? e.message : String(e));
    }
  }
  return { look: lookFor(paletteFromBrand(settings?.colors ?? []), logo, company), company, profile };
}

/* ── pictures ─────────────────────────────────────────────────────────── */

const PICTURE_SCHEMA = obj({
  kind: { type: 'string', enum: [...PICTURE_KINDS] },
  subject: str,
  light: { type: 'string', enum: ['day', 'golden', 'dusk', 'night', 'indoor', 'unknown'] },
  has_text: { type: 'boolean' }, has_logo: { type: 'boolean' }, is_finished_ad: { type: 'boolean' }, quality: { type: 'number' },
  building_complete: { type: 'boolean' }, bright: { type: 'boolean' }, note: str,
});

/**
 * Reads up to `max` pictures not read yet, under the brochure feature, into the same per-file cache the
 * designer keeps (mos_design_picture_reads). One unreadable picture never stops the rest.
 */
async function ensureReads(ctx: JobCtx, model: string, projectId: string, pics: ProjectPicture[], max: number): Promise<void> {
  let n = 0;
  for (const p of pics) {
    if (p.read || n >= max) continue;
    n += 1;
    try {
      const f = await downloadFile(ctx.sb, p.fileId);
      p.read = await ask<PictureRead>(ctx, {
        model, operation: 'picture_read', maxTokens: 800, effort: 'low', images: [await smallJpeg(f.bytes, 1024)], schema: PICTURE_SCHEMA,
        system: 'You classify real-estate project pictures for a designer. Be literal: describe only what is visible. quality is 1 (unusable) to 5 (excellent, sharp, well lit). is_finished_ad = the picture is already a designed post or ad with typography. bright = full daylight, no dark sky.',
        user: 'Classify this picture.',
      });
      const up = await ctx.sb.from('mos_design_picture_reads').upsert({ file_id: p.fileId, project_id: projectId, read: p.read, model: studioModel('brochures', 'picture_read', model), updated_at: new Date().toISOString() });
      if (up.error) console.error(`[brochures] picture read cache write failed for ${p.fileId}: ${up.error.message}`);
    } catch (e) {
      // A refused budget stops the job (the lane waits); any other failure leaves the picture out.
      if (e instanceof Error && e.message.startsWith('ai_budget_refused:')) throw e;
      console.error(`[brochures] picture ${p.fileId} could not be read:`, e instanceof Error ? e.message : e);
    }
  }
}

export interface Pic { ref: string; fileId: string; line: string; kind: string; unitType?: string }

/** The project's pictures the brochure may use, as numbered lines for the writer. */
export function pictureCatalog(pics: ProjectPicture[], plans: { unitType: string; fileId: string }[]): Pic[] {
  const out: Pic[] = [];
  let i = 0;
  for (const p of pics) {
    const r = p.read;
    if (!r || r.is_finished_ad || r.has_text || r.has_logo) continue;
    const shape = p.width && p.height ? (p.width / p.height > 1.15 ? 'landscape' : p.width / p.height < 0.87 ? 'portrait' : 'square') : 'unknown shape';
    out.push({
      ref: `I${++i}`, fileId: p.fileId, kind: r.kind,
      line: `${r.kind} | ${r.subject} | light ${r.light} | quality ${r.quality} | ${shape}${r.building_complete ? ' | whole building' : ''}${r.bright ? ' | bright' : ''}`,
    });
  }
  plans.forEach((p, k) => out.push({ ref: `PL${k + 1}`, fileId: p.fileId, kind: 'plan', unitType: p.unitType, line: `floor plan of unit type «${p.unitType}»` }));
  return out;
}

/**
 * The units record type, as the model grants know it (app_model_grants, AGENTS.md "record types"): the record
 * type granted under the name 'units', never a fixed id.
 */
export async function unitsModelId(sb: SupabaseClient): Promise<string | null> {
  const g = await sb.from('app_model_grants').select('model_name').eq('model_name', 'units').maybeSingle();
  if (g.error) throw new Error(`units grant read failed: ${g.error.message}`);
  const name = (g.data as { model_name?: string } | null)?.model_name;
  if (!name) return null;
  const m = await sb.from('models').select('id').eq('name', name).maybeSingle();
  if (m.error) throw new Error(`units model read failed: ${m.error.message}`);
  return (m.data as { id?: string } | null)?.id ?? null;
}

/** One floor plan per available unit type: the first unit of the type that has a plan picture. */
async function unitPlans(sb: SupabaseClient, projectId: string): Promise<{ unitType: string; fileId: string }[]> {
  const model = await unitsModelId(sb);
  if (!model) return [];
  const rows: { data: Record<string, unknown> }[] = [];
  for (let from = 0; ; from += 500) {
    const r = await sb.from('records').select('id, data').eq('model_id', model).eq('data->>project_id', projectId)
      .eq('data->>unit_status', 'available').order('id').range(from, from + 499);
    if (r.error) throw new Error(`units of ${projectId} read failed: ${r.error.message}`);
    rows.push(...(r.data as { data: Record<string, unknown> }[]));
    if (r.data.length < 500) break;
  }
  const byType = new Map<string, string>();
  for (const u of rows) {
    const t = typeof u.data.unit_type === 'string' && u.data.unit_type.trim() ? u.data.unit_type.trim() : 'وحدة';
    const plan = typeof u.data.unit_plan === 'string' ? u.data.unit_plan.trim() : '';
    if (!byType.has(t) && UUID_RE.test(plan)) byType.set(t, plan);
  }
  if (!byType.size) return [];
  const files = await sb.from('files').select('id, mime_type, archived_at').in('id', [...byType.values()]);
  if (files.error) throw new Error(`plan files read failed: ${files.error.message}`);
  const ok = new Set((files.data as { id: string; mime_type: string; archived_at: string | null }[]).filter((f) => f.mime_type?.startsWith('image/') && !f.archived_at).map((f) => f.id));
  return [...byType].filter(([, id]) => ok.has(id)).map(([unitType, fileId]) => ({ unitType, fileId }));
}

/** The plans whose picture carries no logo (read once, cached with the project's other picture reads). */
async function cleanPlans(ctx: JobCtx, model: string, projectId: string, plans: { unitType: string; fileId: string }[]): Promise<{ unitType: string; fileId: string }[]> {
  if (!plans.length) return [];
  const cached = await ctx.sb.from('mos_design_picture_reads').select('file_id, read').in('file_id', plans.map((p) => p.fileId));
  if (cached.error) throw new Error(`plan reads read failed: ${cached.error.message}`);
  const readOf = new Map((cached.data as { file_id: string; read: PictureRead }[]).map((r) => [r.file_id, r.read]));
  const pics: ProjectPicture[] = plans.map((p) => ({ fileId: p.fileId, role: 'unit_plan', width: null, height: null, read: readOf.get(p.fileId) ?? null }));
  await ensureReads(ctx, model, projectId, pics, plans.length);
  return plans.filter((_p, i) => pics[i]!.read && !pics[i]!.read!.has_logo && !pics[i]!.read!.is_finished_ad);
}

/* ── the plan ─────────────────────────────────────────────────────────── */

export interface PlannedPage extends PagePlan { unitType?: string }

/** The profile's pages with one unit page per available unit type (up to MAX_UNIT_PAGES). */
export function expandPages(spec: BrochureSpec, unitTypes: string[]): PlannedPage[] {
  const out: PlannedPage[] = [];
  for (const p of spec.design.pages) {
    if (p.repeat === 'unit_types') {
      const types = unitTypes.slice(0, MAX_UNIT_PAGES);
      types.forEach((t, i) => out.push({ ...p, key: `${p.key}_${i + 1}`, unitType: t }));
      continue;
    }
    out.push(p);
  }
  return out;
}

/** A required picture page whose pictures are all repeats becomes words, never a repeated photo. */
export function fallbackLayout(plan: PlannedPage, freshCount: number, lo: number): PlannedPage | null {
  if (freshCount || lo < 1 || !plan.required || (plan.layout !== 'full_picture' && plan.layout !== 'split')) return null;
  return { ...plan, layout: 'statement', params: {} };
}

/** The writer and picture editor's brief, written for one company. */
export function writeSystem(company: string): string {
  return `You are ${company}'s brochure writer and picture editor. You write a printed project brochure for one of ${company}'s projects, page by page, and choose each page's pictures from the project's own pictures. The brochure goes to buyers: every word must be true.

THE FIXED RULES (a profile can never drop one):
${WRITER_RULES.map((r) => `- ${fillCompany(r.en, company)}`).join('\n')}
- Brochure words are Arabic. When the brochure is bilingual, each page also gets a short English headline_en and, where the page has body text, a faithful English body_en.
- The project's name is drawn by the code on the cover; do not repeat it in every headline.
- No phone numbers and no links in the words: the code prints the company's contact lines on the back cover.
- Who builds the project is the developer, named only as the facts give it; never claim more about who builds, designs or hands over the homes than the facts say.
- The back cover (the closing layout) prints, by itself, the credit line and the company's contact lines. Write only its invitation (a headline and at most one short line); never write a role, a phone number, a website or an address there, whatever a profile's part asks.
- A unit count is the units on record, which may be only the release on sale now: say it as units offered or available («24 وحدة متاحة»), never as the project's total size, unless a fact says it is the total.
- A distance is printed only from a fact, as «نحو X كم», never as minutes; never claim a place is close without one.

HOW YOU WORK, PAGE BY PAGE:
- You get the brochure's pages in order. Each page has a layout (what it can draw and roughly how many words), the writing part it carries, and what picture it wants.
- Fill only the fields its layout uses; leave the rest empty ("" or []). Stay inside the layout's word counts: a printed page that overflows is cut.
- items: for features, numbers, location, unit and payment pages. Each item has label (short), value (a number or short value taken from the facts, or ""), and icon: one of ${ICON_KEYS.join(', ')}.
- table: only on a units_table page: head (column names) and rows (one per available unit type, every cell from the facts).
- pictures: the picture refs this page uses, in order, as many as its layout takes. Pick by what the page wants and by quality; a cover wants the best picture of the whole building; never use one picture on two pages unless there are not enough pictures; a unit page takes the floor plan of ITS unit type (PL…) first, then optionally one interior; a page that wants no picture gets [].
- skip: true when a page cannot be filled truthfully (no payment facts for a payment page, too few pictures for a gallery, nothing for a location list): give skip_reason as ONE short plain Arabic sentence for the marketing manager, with no fact or picture ids (no F12, I3, PL1) and no page keys; call the facts «معلومات المشروع», never «الحقائق». A page marked REQUIRED is never skipped; fill it with what the facts do say.
- facts_used: the fact ids (and U… unit ids) every number and claim on the page comes from.
- Numbers: write them the way the facts render them, without trailing zeros (191, not 191.00); a range is «من 191 إلى 427 م²», never "191 - 427"; prices with thousands separators and «ر.س».`;
}

const PAGE_OUT = obj({
  key: str, skip: { type: 'boolean' }, skip_reason: str, pictures: strArr,
  eyebrow: str, headline: str, headline_en: str, body: str, body_en: str, bullets: strArr,
  items: { type: 'array', items: obj({ icon: str, value: str, label: str }) },
  captions: strArr,
  table: obj({ head: strArr, rows: { type: 'array', items: strArr } }),
  facts_used: strArr,
});
export const WRITE_SCHEMA = obj({ pages: { type: 'array', items: PAGE_OUT } });

export interface WrittenPage {
  key: string; skip: boolean; skip_reason: string; pictures: string[];
  eyebrow: string; headline: string; headline_en: string; body: string; body_en: string; bullets: string[];
  items: PageItem[]; captions: string[]; table: { head: string[]; rows: string[][] }; facts_used: string[];
}

function writingBrief(spec: BrochureSpec): string {
  const w = spec.writing;
  return [
    `THE PROFILE'S WAY OF WRITING:`,
    w.voice && `Voice: ${w.voice}`,
    w.headline_rule && `Headlines: ${w.headline_rule}`,
    w.facts_rule && `Facts and numbers: ${w.facts_rule}`,
    ...w.rules.map((r) => `Rule: ${r}`),
    w.sections.length ? `The parts: ${w.sections.map((x) => `[${x.key}] ${x.name_en}: ${x.purpose} Carries: ${x.content}. Style: ${x.style}. About ${x.words} words.`).join('\n')}` : '',
    w.examples.length ? `Lines from the brochures this profile was learned from (the way of writing only; never reuse a word, number or name from them):\n${w.examples.map((e) => `- ${e}`).join('\n')}` : '',
  ].filter(Boolean).join('\n');
}

function pagesBrief(pages: PlannedPage[]): string {
  return pages.map((p, i) => {
    const l = LAYOUTS[p.layout];
    return `PAGE ${i + 1} key=${p.key} layout=${p.layout}${p.required ? ' REQUIRED' : ''}${p.unitType ? ` unit type=«${p.unitType}»` : ''}
  carries part: ${p.section || '-'}
  the layout: ${l.use}; pictures ${l.pictures[0]}-${l.pictures[1]}; words: ${l.words}
  picture wanted: ${p.picture_note || (l.pictures[1] ? 'the best fitting picture' : 'none')}`;
  }).join('\n');
}

/* ── notes for the person ─────────────────────────────────────────────── */

/** A note on the brochure: which page (by its name, never its internal key) and why, in plain words. */
export interface Issue { page: number | null; kind: 'skipped' | 'unverified_number' | 'missing_page' | 'overflow' | 'no_contact'; name_ar: string; name_en: string; note: string }
const nameOf = (p: Pick<PagePlan, 'name_ar' | 'name_en'> | undefined) => ({ name_ar: p?.name_ar ?? '', name_en: p?.name_en ?? '' });
/** The writer's reason without the ids it works with (F12, I3, PL1, U2…), which mean nothing to a person. */
export function plainReason(t: string): string {
  const id = String.raw`(?:F|I|PL|U)\d+`;
  return t
    // A bracket holding only ids: "(F74–F85)", "(I8 = I7)".
    .replace(new RegExp(String.raw`\(\s*${id}(?:\s*(?:[–\-,،=]|\sو\s|\sor\s|\sand\s)\s*${id})*\s*\)`, 'g'), ' ')
    // An id on its own, or a range of them.
    .replace(new RegExp(String.raw`\b${id}(?:\s*[–\-]\s*${id})?\b`, 'g'), ' ')
    .replace(/\s{2,}/g, ' ').replace(/\s+([.،,؛])/g, '$1').trim();
}

/* ── the numbers check ────────────────────────────────────────────────── */

const DIGITS: Record<string, string> = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '٫': '.', '٬': ',' };
const toLatin = (t: string) => t.replace(/[٠-٩٫٬]/g, (c) => DIGITS[c] ?? c);
/** Every number in a text, written plainly (1,250,000 → 1250000; 1.50 → 1.5). */
export function numbersIn(text: string): string[] {
  return [...toLatin(text).matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => {
    const n = Number(m[0].replace(/,/g, ''));
    return Number.isFinite(n) ? String(n) : m[0];
  });
}
/** The numbers inside a fact's value, walked as data (JSON text would merge a list like [191,220] into one number). */
function valueNumbers(v: unknown, out: Set<string>): void {
  if (typeof v === 'number' && Number.isFinite(v)) out.add(String(v));
  else if (typeof v === 'string') for (const n of numbersIn(v)) out.add(n);
  else if (Array.isArray(v)) for (const x of v) valueNumbers(x, out);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) valueNumbers(x, out);
}
export function allowedNumbers(f: ProjectFacts, extra: string[]): Set<string> {
  const out = new Set<string>();
  for (const x of f.facts) {
    for (const n of numbersIn(x.rendered ?? '')) out.add(n);
    valueNumbers(x.value, out);
  }
  for (const t of extra) for (const n of numbersIn(t)) out.add(n);
  return out;
}
const pageText = (p: WrittenPage) => [p.eyebrow, p.headline, p.headline_en, p.body, p.body_en, ...p.bullets, ...p.items.flatMap((i) => [i.value, i.label]), ...p.captions, ...p.table.head, ...p.table.rows.flat()].join(' \n ');
export function unverified(p: WrittenPage, allowed: Set<string>): string[] {
  return [...new Set(numbersIn(pageText(p)).filter((n) => !allowed.has(n)))];
}
/** Last resort: drop the lines that still carry an unverified number. */
export function dropUnverified(p: WrittenPage, allowed: Set<string>): WrittenPage {
  const ok = (t: string) => numbersIn(t).every((n) => allowed.has(n));
  const sentences = (t: string) => t.split(/(?<=[.!؟?\n])\s+/).filter((x) => ok(x)).join(' ');
  return {
    ...p, eyebrow: ok(p.eyebrow) ? p.eyebrow : '', headline: ok(p.headline) ? p.headline : '', headline_en: ok(p.headline_en) ? p.headline_en : '',
    body: sentences(p.body), body_en: sentences(p.body_en), bullets: p.bullets.filter(ok),
    items: p.items.filter((i) => ok(i.value ?? "") && ok(i.label)), captions: p.captions.map((c) => (ok(c) ? c : '')),
    table: { head: p.table.head, rows: p.table.rows.filter((r) => r.every(ok)) },
  };
}

/* ── prices ───────────────────────────────────────────────────────────── */

const PRICE_KEYS = new Set(['price_from', 'price_to']);
/**
 * A profile that prints no prices: every price leaves the facts (the project's own and each unit type's), so the
 * writer cannot use one and the numbers check drops one it invents. Payment plans (percents) stay.
 */
export function hidePrices(f: ProjectFacts): void {
  f.facts = f.facts.filter((x) => !PRICE_KEYS.has(x.key)).map((x) => {
    if (!/^unit:[^:]+$/.test(x.key)) return x;
    const v = (x.value ?? {}) as Record<string, unknown>;
    return { ...x, value: { ...v, price_from: null, price_to: null }, rendered: (x.rendered ?? '').split(' · ').filter((part) => !/ر\.س/.test(part)).join(' · ') };
  });
}

/* ── saving ───────────────────────────────────────────────────────────── */

/** The PDF's title in Files: one brochure among several of a project reads apart («بروشور زنك 8 · رقم 9 · نموذج ملف · 4 نوفمبر»). */
export function brochureTitle(project: string, no: number, sample: boolean, at: Date): string {
  const day = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { day: 'numeric', month: 'long', timeZone: 'Asia/Riyadh' }).format(at);
  return [`بروشور ${project}`, `رقم ${no}`, sample ? 'نموذج ملف' : '', day].filter(Boolean).join(' · ');
}

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** The PDF in the project's Files, internal only: nothing can send it until it is released. */
async function storePdf(sb: SupabaseClient, args: { bytes: Buffer; projectId: string; ownerUserId: string; name: string; title: string; pages: number }): Promise<string> {
  const id = randomUUID();
  const path = `brochures/${args.projectId}/${id}.pdf`;
  const up = await sb.storage.from(FILES_BUCKET).upload(path, args.bytes, { contentType: 'application/pdf', upsert: false });
  if (up.error) throw new Error(`pdf upload failed: ${up.error.message}`);
  const ins = await sb.from('files').insert({
    id, uploaded_by_user_id: args.ownerUserId, original_name: args.name.slice(0, 480), title: args.title.slice(0, 480),
    mime_type: 'application/pdf', size_bytes: args.bytes.length, storage_bucket: FILES_BUCKET, storage_path: path, kind: 'pdf',
    origin: 'generated_document', file_class: 'business', confidentiality: 'internal', asset_nature: 'ai_generated',
    // Not sendable until a person holding studio.brochure_release releases it (trigger mos_brochure_rights_guard).
    usage_rights: 'internal_only', production_state: 'edited', acquisition_source: 'internal', primary_category: 'brochure', document_type: 'brochure',
    checksum_sha256: sha256(args.bytes), page_count: args.pages, model_id: ALL_PROJECTS_MODEL_ID, record_id: args.projectId,
    description: 'A brochure made by the AI brochure designer.',
  });
  if (ins.error) {
    const rm = await sb.storage.from(FILES_BUCKET).remove([path]);
    if (rm.error) console.error(`[brochures] orphan pdf cleanup failed: ${rm.error.message}`);
    throw new Error(`files insert failed: ${ins.error.message}`);
  }
  return id;
}

/** Writes to a brochure still being made; one a person cancelled meanwhile stays cancelled (JobCancelled). */
export async function patch(sb: SupabaseClient, id: string, p: Record<string, unknown>): Promise<void> {
  const r = await sb.from('mos_brochures').update({ ...p, updated_at: new Date().toISOString() }).eq('id', id).in('status', ['queued', 'running']).select('id');
  if (r.error) throw new Error(`brochure ${id} update failed: ${r.error.message}`);
  if (!(r.data ?? []).length) throw new JobCancelled();
}

export async function loadProfileSpec(sb: SupabaseClient, profileId: string | null, version: number | null): Promise<{ spec: BrochureSpec; version: number | null }> {
  if (!profileId) return { spec: DEFAULT_SPEC, version: null };
  const pr = await sb.from('mos_brochure_profiles').select('current_version, approved_version').eq('id', profileId).maybeSingle();
  if (pr.error) throw new Error(`profile read failed: ${pr.error.message}`);
  const prof = pr.data as { current_version: number | null; approved_version: number | null } | null;
  if (!prof) throw new Error(`brochure profile ${profileId} not found`);
  const v = version ?? prof.approved_version ?? prof.current_version;
  if (!v) throw new Error('this brochure profile has no version yet');
  const vr = await sb.from('mos_brochure_profile_versions').select('spec').eq('profile_id', profileId).eq('version', v).maybeSingle();
  if (vr.error) throw new Error(`profile version read failed: ${vr.error.message}`);
  if (!vr.data) throw new Error(`profile version ${v} not found`);
  return { spec: cleanSpec((vr.data as { spec: unknown }).spec), version: v };
}

/* ── the job ──────────────────────────────────────────────────────────── */

const SAME_PICTURE_BITS = 10;

export async function runBrochureMake(ctx: JobCtx): Promise<Record<string, unknown>> {
  const { sb, job } = ctx;
  const id = String(job.input.brochure_id ?? '');
  const br = await sb.from('mos_brochures').select('id, brochure_no, project_id, profile_id, profile_version, orientation, language, note, status, requested_by_user_id, is_sample, cost_usd').eq('id', id).maybeSingle();
  if (br.error) throw new Error(`brochure read failed: ${br.error.message}`);
  const row = br.data as BrochureRow | null;
  if (!row) throw new Error(`brochure ${id} not found`);
  if (row.status === 'cancelled') return { cancelled: true };
  const s = await loadSettings(sb);
  // A retried brochure carries what its earlier attempts paid; this attempt counts from its first cent.
  const earlier = Number(row.cost_usd) || 0;
  const startUsd = ctx.spend.usd;
  const spent = () => ctx.spend.usd - startUsd;
  const total = () => Math.round((earlier + spent()) * 10000) / 10000;
  const stage = async (name: string, progress: Record<string, unknown> = {}) => {
    await ctx.step(`brochure:${name}`);
    await patch(sb, id, { status: 'running', stage: name, error: null, progress: { ...progress, cost_usd: total() } });
  };

  try {
    await stage('facts');
    // Who owns the PDF in Files, settled before anything is paid for.
    if (!row.requested_by_user_id) throw new Error('the brochure has no requester to own its PDF in Files');
    const { spec, version } = await loadProfileSpec(sb, row.profile_id, row.profile_version);
    const { look, company, profile } = await companyLook(sb);
    const facts = await loadProjectFacts(sb, row.project_id);
    const record = await loadProjectRecord(sb, row.project_id);
    const developer = record ? await resolveLookupName(sb, record.developer) : null;
    // The units on record are often only the release on sale, never the project's whole size.
    for (const f of facts.facts) if (f.key === 'unit_count') f.rendered = `${f.rendered} مسجّلة لدينا (قد تكون المرحلة المطروحة فقط، لا كل المشروع)`;
    const cover = backCover(company, profile, developer);
    if (spec.writing.prices === 'hide') hidePrices(facts);
    const unitTypes = facts.facts.filter((f) => /^unit:[^:]+$/.test(f.key)).map((f) => f.key.slice(5));
    const location = facts.facts.find((f) => f.key === 'location')?.rendered ?? null;

    await stage('pictures');
    const pics = await listProjectPictures(sb, row.project_id, 60);
    await ensureReads(ctx, s.reader_model, row.project_id, pics, 24);
    // A plan sheet carrying a logo (often another company's, with its phone number) is never used.
    const plans = await cleanPlans(ctx, s.reader_model, row.project_id, await unitPlans(sb, row.project_id));
    const catalog = pictureCatalog(pics, plans);
    if (!catalog.some((p) => p.kind !== 'plan')) throw new Error('no_pictures: the project has no usable pictures (every picture is missing, unread, or carries words or a logo)');

    await stage('writing', { pictures: catalog.length, unit_types: unitTypes.length });
    const planned = expandPages(spec, unitTypes);
    const language = row.language;
    const user = [
      `PROJECT: ${facts.projectName}. Readiness: ${facts.readiness}. Location: ${location ?? 'unknown'}.`,
      `THE BROCHURE: ${row.orientation}, ${language === 'ar_en' ? 'Arabic with English (fill headline_en and body_en)' : 'Arabic only (leave headline_en and body_en empty)'}, ${planned.length} pages planned.`,
      row.note ? `THE TEAM'S NOTE (comes before the profile): ${row.note}` : '',
      spec.writing.prices === 'hide'
        ? 'PRICES: this brochure prints no price anywhere (the profile says so; the facts carry none). Where a page would show one, invite the reader to ask for the price list instead.'
        : 'PRICES: printed only as the facts give them (available units only).',
      writingBrief(spec),
      spec.design.picture_rules.length ? `PICTURE RULES: ${spec.design.picture_rules.join(' ')}` : '',
      `FACTS (the only truth):\n${factsCatalog(facts)}`,
      facts.warnings.length ? `WARNINGS: ${facts.warnings.join(' | ')}` : '',
      `THE PROJECT'S PICTURES:\n${catalog.map((p) => `${p.ref} | ${p.line}`).join('\n')}`,
      `THE PAGES:\n${pagesBrief(planned)}`,
      'Return one entry per page, in the same order, with the same key.',
    ].filter(Boolean).join('\n\n');
    const system = writeSystem(companyLabel({ nameAr: company, nameEn: '' }));
    const wr = await askCost<{ pages: WrittenPage[] }>(ctx, { model: s.writer_model, operation: 'write', maxTokens: 16000, effort: 'high', system, schema: WRITE_SCHEMA, user });
    const byKey = new Map(wr.output.pages.map((p) => [p.key, p]));

    // 4. The numbers check: back to the writer once, then drop what is still unverified.
    await stage('check');
    const allowed = allowedNumbers(facts, [facts.projectName, ...unitTypes]);
    const issues: Issue[] = [];
    const bad = [...byKey.values()].filter((p) => !p.skip && unverified(p, allowed).length);
    if (bad.length) {
      const fix = await askCost<{ pages: WrittenPage[] }>(ctx, {
        model: s.reader_model, operation: 'fix_numbers', maxTokens: 12000, effort: 'medium', system, schema: WRITE_SCHEMA,
        user: `These pages carry numbers that are NOT in the facts. Rewrite each page so that every number comes from the facts; remove what cannot be said. Keep everything else.\n\nFACTS:\n${factsCatalog(facts)}\n\n${bad.map((p) => `PAGE ${p.key}, unverified numbers: ${unverified(p, allowed).join(', ')}\n${JSON.stringify(p)}`).join('\n\n')}`,
      });
      for (const p of fix.output.pages) if (byKey.has(p.key)) byKey.set(p.key, p);
    }
    for (const [k, p] of byKey) {
      const left = unverified(p, allowed);
      if (!p.skip && left.length) {
        byKey.set(k, dropUnverified(p, allowed));
        issues.push({ page: null, kind: 'unverified_number', ...nameOf(planned.find((x) => x.key === k)), note: left.join('، ') });
      }
    }

    // 5. The pages to draw. "Already shown" is judged by a picture fingerprint (dHash), not by the file: a
    // project often holds the same render several times as separate files.
    await stage('drawing');
    const refOf = new Map(catalog.map((p) => [p.ref, p]));
    const used: { plan: PlannedPage; written: WrittenPage; refs: Pic[] }[] = [];
    const bytes = new Map<string, Buffer>();
    const hashes = new Map<string, string>();
    const fingerprint = async (p: Pic): Promise<string> => {
      let h = hashes.get(p.fileId);
      if (!h) {
        const f = await downloadFile(sb, p.fileId);
        bytes.set(p.fileId, f.bytes);
        h = await dHash(f.bytes);
        hashes.set(p.fileId, h);
      }
      return h;
    };
    const unusedPictures = (refs: Pic[]) => {
      const onPages = new Set(used.flatMap((u) => u.refs.map((p) => p.fileId)));
      return catalog.filter((p) => p.kind !== 'plan' && !refs.includes(p) && !onPages.has(p.fileId));
    };
    for (const plan of planned) {
      const w = byKey.get(plan.key);
      if (!w) { if (plan.required) issues.push({ page: null, kind: 'missing_page', ...nameOf(plan), note: '' }); continue; }
      if (w.skip && !plan.required) { issues.push({ page: null, kind: 'skipped', ...nameOf(plan), note: plainReason(w.skip_reason) }); continue; }
      const [lo, hi] = LAYOUTS[plan.layout].pictures;
      let refs = w.pictures.map((r) => refOf.get(r)).filter((p): p is Pic => Boolean(p)).slice(0, hi);
      if (plan.layout === 'unit' && plan.unitType) {
        const own = catalog.find((p) => p.kind === 'plan' && p.unitType === plan.unitType);
        refs = [...(own ? [own] : []), ...refs.filter((p) => p.kind !== 'plan')].slice(0, hi);
        if (!own && !refs.length) {
          const inside = catalog.find((p) => p.kind === 'interior' && !used.some((u) => u.refs.includes(p)));
          if (inside) refs = [inside];
        }
      } else refs = refs.filter((p) => p.kind !== 'plan' || plan.layout === 'gallery');
      if (refs.length < lo) {
        const spare = catalog.filter((p) => p.kind !== 'plan' && !used.some((u) => u.refs.includes(p)) && !refs.includes(p));
        refs = [...refs, ...spare].slice(0, Math.max(lo, refs.length));
      }
      if (refs.length < lo) { issues.push({ page: null, kind: 'skipped', ...nameOf(plan), note: 'لا توجد صور كافية لهذه الصفحة بين صور المشروع.' }); continue; }
      const shown = await Promise.all(used.flatMap((u) => u.refs.filter((p) => p.kind !== 'plan')).map(fingerprint));
      const isFresh: boolean[] = [];
      for (const p of refs) {
        if (p.kind === 'plan') { isFresh.push(true); continue; }
        const h = await fingerprint(p);
        const before = [...shown, ...(await Promise.all(refs.slice(0, isFresh.length).filter((q, k) => isFresh[k] && q.kind !== 'plan').map(fingerprint)))];
        isFresh.push(!before.some((x) => hamming(x, h) <= SAME_PICTURE_BITS));
      }
      let fresh = refs.filter((_, i) => isFresh[i]);
      if (!fresh.length && refs.length && lo >= 1 && plan.layout !== 'unit') {
        for (const spare of unusedPictures(refs).slice(0, 24)) {
          const h = await fingerprint(spare);
          if (!shown.some((x) => hamming(x, h) <= SAME_PICTURE_BITS)) { fresh = [spare]; refs = [spare]; break; }
        }
      }
      if (!fresh.length && refs.length && plan.layout !== 'unit') {
        if (lo >= 1 && !plan.required) { issues.push({ page: null, kind: 'skipped', ...nameOf(plan), note: 'كل صور المشروع المناسبة لهذه الصفحة ظهرت في صفحات قبلها.' }); continue; }
        const fallback = fallbackLayout(plan, fresh.length, lo);
        if (fallback) { used.push({ plan: fallback, written: w, refs: [] }); continue; }
        if (lo === 0) refs = [];
      } else if (plan.layout !== 'unit' && fresh.length >= lo) refs = fresh.slice(0, hi);
      if (plan.layout === 'unit') {
        const keep = refs.filter((p, i) => p.kind === 'plan' || isFresh[i]);
        if (!keep.length) {
          for (const spare of unusedPictures(refs).filter((p) => p.kind === 'interior').slice(0, 24)) {
            const h = await fingerprint(spare);
            if (!shown.some((x) => hamming(x, h) <= SAME_PICTURE_BITS)) { keep.push(spare); break; }
          }
        }
        refs = keep;
      }
      used.push({ plan, written: w, refs });
    }
    if (used.length < 3) throw new Error(`only ${used.length} pages could be filled; the project needs more facts or pictures`);

    const uris = new Map<string, string>();
    for (const u of used) for (const p of u.refs) {
      if (uris.has(p.fileId)) continue;
      const raw = bytes.get(p.fileId) ?? (await downloadFile(sb, p.fileId)).bytes;
      uris.set(p.fileId, `data:image/jpeg;base64,${(await toJpeg(raw, 86, 2200)).toString('base64')}`);
    }
    const pages: RenderPage[] = used.map(({ plan, written: w, refs }) => ({
      layout: plan.layout, params: plan.params,
      copy: {
        eyebrow: plan.layout === 'unit' && plan.unitType ? (w.eyebrow || plan.unitType) : w.eyebrow, headline: w.headline,
        headline_en: language === 'ar_en' ? w.headline_en : '', body: w.body, body_en: language === 'ar_en' ? w.body_en : '',
        bullets: w.bullets, captions: w.captions,
        items: w.items.map((it) => ({ ...it, icon: isIconKey(it.icon) ? it.icon : iconForFeature(it.label) })),
        table: w.table,
      },
      pictures: refs.map((p) => uris.get(p.fileId)!), kinds: refs.map((p) => p.kind),
      fixed: { project: facts.projectName, domain: cover.domain, credit: cover.credit, contact: cover.contact, locationLabel: location },
    }));
    const out = await renderBrochure(pages, spec.design.theme, row.orientation, look);
    if (!cover.contact.length) issues.push({ page: null, kind: 'no_contact', name_ar: 'الغلاف الأخير', name_en: 'Back cover', note: '' });
    for (const page of new Set(out.fit.filter((f) => f.over).map((f) => f.page))) issues.push({ page, kind: 'overflow', ...nameOf(used[page - 1]?.plan), note: '' });

    // 6. Save.
    await stage('saving');
    const name = `${facts.projectName} - بروشور ${row.brochure_no}.pdf`;
    const title = brochureTitle(facts.projectName, row.brochure_no, row.is_sample, new Date());
    const pdfId = await storePdf(sb, { bytes: out.pdf, projectId: row.project_id, ownerUserId: row.requested_by_user_id, name, title, pages: out.previews.length });
    const previews: { page: number; layout: string; key: string; path: string; pictures: string[]; kinds: string[]; copy: PageCopy }[] = [];
    for (let i = 0; i < out.previews.length; i++) {
      const path = `brochures/${row.project_id}/${row.id}/p${String(i + 1).padStart(2, '0')}.jpg`;
      const up = await sb.storage.from(FILES_BUCKET).upload(path, out.previews[i]!, { contentType: 'image/jpeg', upsert: true });
      if (up.error) throw new Error(`preview upload failed: ${up.error.message}`);
      const u = used[i]!;
      previews.push({ page: i + 1, layout: u.plan.layout, key: u.plan.key, path, pictures: u.refs.map((p) => p.fileId), kinds: u.refs.map((p) => p.kind), copy: pages[i]!.copy });
    }
    const now = new Date().toISOString();
    try {
      await patch(sb, id, {
        status: 'ready', stage: 'done', error: null, profile_version: version, pdf_file_id: pdfId, pages: previews, issues, finished_at: now, cost_usd: total(),
        plan: {
          maker: MAKER_VERSION, prices: spec.writing.prices,
          spec_pages: planned.map((p) => ({ key: p.key, layout: p.layout, unit_type: p.unitType ?? null })), pictures: catalog.length, model: wr.model,
        },
        progress: { pages: pages.length, cost_usd: total() },
      });
    } catch (e) {
      // Cancelled while saving: the PDF just stored leaves Files, so nothing half-made is left there.
      if (e instanceof JobCancelled) {
        const a = await sb.from('files').update({ archived_at: now, status: 'archived', updated_at: now }).eq('id', pdfId);
        if (a.error) console.error(`[brochures] could not archive the pdf of cancelled brochure ${id}: ${a.error.message}`);
      }
      throw e;
    }
    return { pages: pages.length, issues: issues.length };
  } catch (e) {
    // What this attempt paid is kept, a cancelled one's too.
    const r = await sb.from('mos_brochures').update({ cost_usd: total(), updated_at: new Date().toISOString() }).eq('id', id);
    if (r.error) console.error(`[brochures] could not record the spend of brochure ${id}: ${r.error.message}`);
    throw e;
  }
}
