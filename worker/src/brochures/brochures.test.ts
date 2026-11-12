/**
 * The brochure designer (AI-24), ported from the source system's brochures tests. Dropped with the code they
 * covered: the street map (not ported) and the lane's failure writer (now app_private.brochure_job_gave_up,
 * covered by scripts/brochures/test-database.mjs). Added: the company's own look and back cover, the units
 * record type from the model grants, and the lane's capability. No network, no database.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { pagesToRead } from './learn.js';
import { brochureHtml, DEFAULT_THEME, lookFor, palettesFor, type RenderPage } from './layouts.js';
import { allowedNumbers, backCover, brochureTitle, dropUnverified, expandPages, fallbackLayout, hidePrices, numbersIn, patch, pictureCatalog, plainReason, unitsModelId, unverified, writeSystem, type PlannedPage, type WrittenPage } from './make.js';
import { JobCancelled } from './context.js';
import { profileSystem } from './profile.js';
import { cleanLayer, pageWords } from './read.js';
import { cleanSpec, DEFAULT_SPEC } from './spec.js';
import { brochuresAllows, validateBrochuresEnvironment } from './capability.js';
import { orientationOf } from './library.js';
import type { ProjectFacts } from '../studioWriter/facts.js';
import type { ProjectPicture } from '../studioDesigner/pictures.js';
import { BRAND_COLORS } from '../studioDesigner/core/index.js';

const written = (over: Partial<WrittenPage> = {}): WrittenPage => ({
  key: 'p', skip: false, skip_reason: '', pictures: [], eyebrow: '', headline: '', headline_en: '', body: '', body_en: '', bullets: [], items: [], captions: [],
  table: { head: [], rows: [] }, facts_used: [], ...over,
});

const facts = (list: { key: string; rendered: string; value: unknown }[]): ProjectFacts => ({
  projectId: 'x', projectName: 'مشروع 25', readiness: 'ready',
  facts: list.map((f, i) => ({ id: `F${i + 1}`, claimable: true, source_field: 'x', ...f })),
  warnings: [],
});

describe('which pages of a brochure are read', () => {
  it('reads every page of a short brochure', () => {
    expect(pagesToRead(12, 30)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
  });
  it('keeps the first three, the last three and an even spread of a long one, within the cap', () => {
    const p = pagesToRead(87, 30);
    expect(p.length).toBeLessThanOrEqual(30);
    expect(p.slice(0, 3)).toEqual([1, 2, 3]);
    expect(p.slice(-3)).toEqual([85, 86, 87]);
    expect(new Set(p).size).toBe(p.length);
    expect(p.every((n) => n >= 1 && n <= 87)).toBe(true);
  });
});

describe('the stored text and the words read', () => {
  it('drops stretch strokes and folds presentation forms, nothing else', () => {
    expect(cleanLayer('آبـــــه\n\n\nﺗﻜﻴﻴﻒ')).toBe('آبه\nتكييف');
  });
  it('joins the read blocks in reading order', () => {
    expect(pageWords({ blocks: [{ kind: 'headline', text: ' مميزات المشروع ', size: 'large', where: '' }, { kind: 'label', text: 'مواقف قبو', size: 'small', where: '' }] })).toBe('مميزات المشروع\nمواقف قبو');
  });
});

describe('a profile plan', () => {
  it('drops unknown layouts and keeps one repeating unit page', () => {
    const s = cleanSpec({ design: { pages: [{ key: 'cover', layout: 'cover' }, { key: 'x', layout: 'poster' }, { key: 'u', layout: 'unit', repeat: 'unit_types' }, { key: 'n', layout: 'numbers', repeat: 'unit_types' }] } });
    expect(s.design.pages.map((p) => p.layout)).toEqual(['cover', 'unit', 'numbers']);
    expect(s.design.pages[1]!.repeat).toBe('unit_types');
    expect(s.design.pages[2]!.repeat).toBeUndefined();
  });
  it('falls back to the standard brochure when a plan has no page we can draw', () => {
    expect(cleanSpec({ design: { pages: [{ layout: 'poster' }] } }).design.pages).toEqual(DEFAULT_SPEC.design.pages);
  });
  it('keeps only our fonts, palettes and settings', () => {
    const s = cleanSpec({ design: { theme: { palette: 'neon', headline_font: 'Futura', decoration: 'triangles' }, pages: [{ layout: 'split', params: { picture: 'top', picture_share: 0.99, tone: 'dark', junk: 1 } }] } });
    expect(s.design.theme.palette).toBe('light');
    expect(s.design.theme.headline_font).toBe('Amiri');
    expect(s.design.theme.decoration).toBe('triangles');
    expect(s.design.pages[0]!.params).toEqual({ picture: 'top', picture_share: 0.65, tone: 'dark' });
  });
  it('makes one unit page per available unit type', () => {
    const pages = expandPages(DEFAULT_SPEC, ['شقة', 'فيلا']);
    const units = pages.filter((p) => p.layout === 'unit');
    expect(units.map((p) => p.unitType)).toEqual(['شقة', 'فيلا']);
    expect(new Set(pages.map((p) => p.key)).size).toBe(pages.length);
  });
  it('turns a required full-picture page with no fresh picture into a statement page', () => {
    const plan: PlannedPage = { key: 'design', name_ar: 'التصميم', name_en: 'Design', layout: 'full_picture', section: '', params: {}, picture_note: '', required: true };
    expect(fallbackLayout(plan, 0, 1)).toMatchObject({ layout: 'statement', params: {} });
    expect(fallbackLayout(plan, 1, 1)).toBeNull();
  });
});

describe('the numbers check', () => {
  const f = facts([
    { key: 'price_from', rendered: 'تبدأ من 1,050,000 ر.س', value: 1050000 },
    { key: 'unit:شقة', rendered: 'شقة: 11 متاحة · مساحات من 191 إلى 220 م²', value: { areas: [191, 220], beds: [1, 3] } },
  ]);
  const allowed = allowedNumbers(f, ['مشروع 25']);
  it('reads numbers in Arabic and Latin digits, with and without commas', () => {
    expect(numbersIn('من ١٩١ إلى 220 م² بسعر 1,050,000')).toEqual(['191', '220', '1050000']);
  });
  it('passes numbers that are in the facts or the project name', () => {
    expect(unverified(written({ headline: 'مشروع 25', body: 'مساحات من 191 إلى 220 م²، تبدأ من 1,050,000' }), allowed)).toEqual([]);
  });
  it('catches a number the facts do not have, and drops only its line', () => {
    const p = written({ body: 'مساحات من 191 م². على بعد 7 دقائق من المطار.', bullets: ['3 غرف', '9 مواقف'], items: [{ label: 'مواقف', value: '9' }, { label: 'غرف', value: '3' }] });
    expect(unverified(p, allowed).sort()).toEqual(['7', '9']);
    const d = dropUnverified(p, allowed);
    expect(d.body).toBe('مساحات من 191 م².');
    expect(d.bullets).toEqual(['3 غرف']);
    expect(d.items).toEqual([{ label: 'غرف', value: '3' }]);
    expect(unverified(d, allowed)).toEqual([]);
  });
});

describe('a profile that prints no prices', () => {
  it('takes every price out of the facts, so the numbers check drops one the writer adds', () => {
    const f = facts([
      { key: 'price_from', rendered: 'تبدأ من 1,050,000 ر.س', value: 1050000 },
      { key: 'unit:شقة', rendered: 'شقة: 11 متاحة · تبدأ من 980,000 ر.س (حتى 1,200,000) · مساحات من 191 إلى 220 م²', value: { price_from: 980000, price_to: 1200000, areas: [191, 220] } },
      { key: 'down_payment_percent', rendered: 'دفعة أولى 10٪', value: 10 },
    ]);
    hidePrices(f);
    expect(f.facts.map((x) => x.key)).toEqual(['unit:شقة', 'down_payment_percent']);
    expect(f.facts[0]!.rendered).toBe('شقة: 11 متاحة · مساحات من 191 إلى 220 م²');
    const allowed = allowedNumbers(f, []);
    expect(allowed.has('980000')).toBe(false);
    expect(allowed.has('1050000')).toBe(false);
    expect(allowed.has('10')).toBe(true);
    expect(unverified(written({ body: 'تبدأ الأسعار من 980,000 ر.س' }), allowed)).toEqual(['980000']);
  });
  it('is read from the plan, printing prices unless it says not to', () => {
    expect(cleanSpec({ writing: { prices: 'hide' } }).writing.prices).toBe('hide');
    expect(cleanSpec({ writing: { prices: 'maybe' } }).writing.prices).toBe('show');
    expect(DEFAULT_SPEC.writing.prices).toBe('show');
  });
});

describe('the title in Files', () => {
  it('reads apart from the project\'s other brochures', () => {
    expect(brochureTitle('برج 8', 9, true, new Date('2026-11-04T05:00:00Z'))).toBe('بروشور برج 8 · رقم 9 · نموذج ملف · 4 نوفمبر');
    expect(brochureTitle('مشروع 25', 12, false, new Date('2026-11-04T22:30:00Z'))).toBe('بروشور مشروع 25 · رقم 12 · 5 نوفمبر');
  });
});

describe('notes for the person', () => {
  it('drops the writer\'s fact and picture ids from a reason', () => {
    expect(plainReason('حقائق الضمانات (F74–F85) للسياق فقط.')).toBe('حقائق الضمانات للسياق فقط.');
    expect(plainReason('الصورة I8 تكرر صورة الغلاف I7 والمخطط PL2')).toBe('الصورة تكرر صورة الغلاف والمخطط');
    expect(plainReason('لا توجد خطة سداد في المعلومات.')).toBe('لا توجد خطة سداد في المعلومات.');
  });
});

describe('writing to a brochure being made', () => {
  const fake = (rows: unknown[]) => {
    const seen: { live: string[] }[] = [];
    const sb = { from: () => ({ update: () => ({ eq: () => ({ in: (_c: string, live: string[]) => ({ select: async () => { seen.push({ live }); return { data: rows, error: null }; } }) }) }) }) };
    return { sb, seen };
  };
  it('writes only to a brochure still queued or running', async () => {
    const f = fake([{ id: 'b' }]);
    await patch(f.sb as never, 'b', { stage: 'drawing' });
    expect(f.seen).toEqual([{ live: ['queued', 'running'] }]);
  });
  it('stops with JobCancelled when a person cancelled it meanwhile, so it stays cancelled', async () => {
    await expect(patch(fake([]).sb as never, 'b', { status: 'ready' })).rejects.toBeInstanceOf(JobCancelled);
  });
});

describe('the pictures a brochure may use', () => {
  const pic = (id: string, read: Partial<NonNullable<ProjectPicture['read']>> | null): ProjectPicture => ({
    fileId: id, role: 'gallery_image', width: 2000, height: 1300,
    read: read === null ? null : { kind: 'exterior', subject: 's', light: 'day', has_text: false, has_logo: false, is_finished_ad: false, quality: 4, building_complete: true, bright: true, note: '', ...read },
  });
  it('never offers a picture with words or a logo on it, a finished ad, or an unread one', () => {
    const c = pictureCatalog([pic('a', {}), pic('b', { has_text: true }), pic('c', { has_logo: true }), pic('d', { is_finished_ad: true }), pic('e', null)], [{ unitType: 'شقة', fileId: 'plan1' }]);
    expect(c.map((x) => x.fileId)).toEqual(['a', 'plan1']);
    expect(c[0]!.line).toContain('landscape');
    expect(c[1]).toMatchObject({ ref: 'PL1', kind: 'plan', unitType: 'شقة' });
  });
});

describe('drawing the pages', () => {
  const page = (layout: RenderPage['layout'], copy: RenderPage['copy'] = {}): RenderPage => ({ layout, params: {}, copy, pictures: layout === 'cover' ? ['data:image/jpeg;base64,AAAA'] : [], fixed: { project: 'مشروع 25', domain: 'example.test' } });
  it('draws one page per page, right to left, with our fonts', () => {
    const html = brochureHtml([page('cover', { headline: 'بيت عائلتك' }), page('statement', { headline: 'قصة', body: 'نص' }), page('closing', { headline: 'زورونا' })], DEFAULT_THEME, 'portrait');
    expect(html.match(/<section class="page"/g)?.length).toBe(3);
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("font-family:'Amiri'");
    expect(html).toContain('width:794px;height:1123px');
  });
  it('escapes the words', () => {
    const html = brochureHtml([page('statement', { headline: '<script>x</script>' })], DEFAULT_THEME, 'landscape');
    expect(html).not.toContain('<script>x');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('the company\'s own brochure (product rule 4)', () => {
  const closing = (pictures: string[] = []): RenderPage => ({
    layout: 'closing', params: {}, copy: { headline: 'زورونا' }, pictures,
    fixed: { project: 'مشروع 25', domain: 'synthetic.example', credit: 'تطوير وتسويق: شركة تجريبية', contact: ['+966 5x xxx xxxx'] },
  });
  it('prints the credit and contact lines it is given, and no vendor name', () => {
    const html = brochureHtml([closing()], DEFAULT_THEME, 'portrait', lookFor(BRAND_COLORS, null, 'شركة تجريبية'));
    expect(html).toContain('تطوير وتسويق: شركة تجريبية');
    expect(html).toContain('+966 5x xxx xxxx');
    expect(html).toContain('synthetic.example');
    expect(html).not.toMatch(/وصل|Wassel|wassel\.re/);
  });
  it('draws the company\'s logo, or its name when Brand has none', () => {
    const logo = { dataUri: 'data:image/png;base64,QUJD', aspect: 2 };
    expect(brochureHtml([closing()], DEFAULT_THEME, 'portrait', lookFor(BRAND_COLORS, logo, 'شركة تجريبية'))).toContain('data:image/png;base64,QUJD');
    expect(brochureHtml([closing()], DEFAULT_THEME, 'portrait', lookFor(BRAND_COLORS, null, 'شركة تجريبية'))).toContain('class="logo-name"');
  });
  it('makes its page tones from the company\'s colours', () => {
    const p = { ...BRAND_COLORS, light: '#FFFAF0', dark: '#101820', accent: '#C0392B' };
    const t = palettesFor(p);
    expect(t.light).toMatchObject({ bg: '#FFFAF0', fg: '#101820', accent: '#C0392B' });
    expect(brochureHtml([closing()], { ...DEFAULT_THEME, palette: 'light' }, 'portrait', lookFor(p, null, 'x'))).toContain('--bg:#FFFAF0');
  });
  it('builds the back cover from the company profile only', () => {
    expect(backCover('شركة تجريبية', { support_phone: ' 920000000 ', support_email: 'hello@synthetic.example', website: 'https://www.synthetic.example/' }, null))
      .toEqual({ credit: 'تطوير وتسويق: شركة تجريبية', contact: ['920000000', 'hello@synthetic.example'], domain: 'synthetic.example' });
    expect(backCover('شركة تجريبية', null, 'مطور آخر').credit).toBe('تطوير: مطور آخر · تسويق: شركة تجريبية');
    expect(backCover('شركة تجريبية', null, null).contact).toEqual([]);
  });
  it('writes its prompts for the company, never for a vendor', () => {
    for (const text of [writeSystem('Synthetic Co'), profileSystem('Synthetic Co')]) {
      expect(text).toContain('Synthetic Co');
      expect(text).not.toMatch(/وصل|Wassel/);
    }
  });
});

describe('the units record type', () => {
  const fake = (grant: unknown, model: unknown) => ({
    from: (table: string) => ({ select: () => ({ eq: (_c: string, v: string) => ({ maybeSingle: async () => ({ data: table === 'app_model_grants' ? grant : (v === 'units' ? model : null), error: null }) }) }) }),
  });
  it('comes from the model grants, never a fixed id', async () => {
    expect(await unitsModelId(fake({ model_name: 'units' }, { id: 'model-1' }) as never)).toBe('model-1');
    expect(await unitsModelId(fake(null, { id: 'model-1' }) as never)).toBeNull();
  });
});

describe('the library and the lane', () => {
  it('tells a page\'s shape', () => {
    expect(orientationOf(794, 1123)).toBe('portrait');
    expect(orientationOf(1123, 794)).toBe('landscape');
    expect(orientationOf(100, 100)).toBe('square');
    expect(orientationOf(0, 10)).toBeNull();
  });
  it('runs only when switched on, against its own project, and reaches only the AI provider', () => {
    const ref = 'faketestproject00000';
    const origin = `https://${ref}.supabase.co`;
    const key = `x.${Buffer.from(JSON.stringify({ ref, role: 'service_role' })).toString('base64url')}.y`;
    const env = { APP_PROJECT_REF: ref, SUPABASE_URL: origin, SUPABASE_SERVICE_ROLE_KEY: key, APP_ANTHROPIC_API_KEY: 'test' };
    const on = { application: 'wassel-developers', activation: { enabled: true, scope: 'brochures-only' }, credentials: { providerKey: 'ANTHROPIC_API_KEY' } };
    expect(validateBrochuresEnvironment(env, on, { application: 'wassel-developers' }).SUPABASE_URL).toBe(origin);
    expect(() => validateBrochuresEnvironment(env, { ...on, activation: { enabled: false, scope: 'brochures-only' } }, { application: 'wassel-developers' })).toThrow(/not approved/);
    expect(brochuresAllows(new URL('https://api.anthropic.com/v1/messages'), origin)).toBe(true);
    expect(brochuresAllows(new URL('https://queue.fal.run/x'), origin)).toBe(false);
    expect(brochuresAllows(new URL('https://services.arcgisonline.com/x'), origin)).toBe(false);
  });
});

describe('the brochure designer names no company', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
  const sources = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir) : []).flatMap((name) => {
    const file = join(dir, name);
    if (statSync(file).isDirectory()) return sources(file);
    return /\.tsx?$/.test(name) && !name.endsWith('.test.ts') ? [file] : [];
  });
  it.each(['worker/src/brochures', 'src/pages/Marketing/studio/brochures', 'src/lib/studioBrochures'])('in %s', (dir) => {
    // The product's application id and its storage bucket are the product's own names.
    const banned = /wassel(?!-developers|-files)|وصل|Najdi|#F8F5E9|#6B4226/i;
    for (const file of sources(join(root, dir))) expect(readFileSync(file, 'utf8'), file).not.toMatch(banned);
  });
});
