import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { expectedCopies } from '../../../scripts/sync-designer-core.mjs';
import { readSettingsJson, type GroupedType } from './ai.js';
import { designerFetch, validateDesignerEnvironment } from './capability.js';
import { shownDomain, spentUsd } from './context.js';
import { copyFor, profileCard } from './draw.js';
import { expandWithFal } from './fal.js';
import { placeEveryDesign } from './learn.js';
import { picturesFor, type ProjectPicture } from './pictures.js';
import { retryable } from './runner.js';
import { cleanDesignSettings, paletteFromBrand } from './core/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');

const key = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;
const ref = 'faketestproject00000';
const env = () => ({ APP_PROJECT_REF: ref, SUPABASE_URL: `https://${ref}.supabase.co`, SUPABASE_SERVICE_ROLE_KEY: key({ ref, role: 'service_role' }), ANTHROPIC_API_KEY: 'synthetic' });
const profile = (enabled = true) => ({ application: 'wassel-developers', activation: { enabled, scope: 'designer-only' }, credentials: { providerKey: 'ANTHROPIC_API_KEY', pictureEditKey: 'FAL_KEY' }, egress: [] });
const isolation = { application: 'wassel-developers' };

describe('the designer capability', () => {
  it('runs only when switched on, against its own project', () => {
    expect(validateDesignerEnvironment(env(), profile(), isolation).SUPABASE_URL).toBe(`https://${ref}.supabase.co`);
    expect(() => validateDesignerEnvironment(env(), profile(false), isolation)).toThrow(/not approved/);
    expect(() => validateDesignerEnvironment(env(), { ...profile(), activation: { enabled: true, scope: 'writer-only' } }, isolation)).toThrow(/not approved/);
    expect(() => validateDesignerEnvironment({ ...env(), SUPABASE_URL: 'https://otherproject000000000.supabase.co' }, profile(), isolation)).toThrow(/must match/);
    expect(() => validateDesignerEnvironment({ ...env(), ANTHROPIC_API_KEY: ' ' }, profile(), isolation)).toThrow(/ANTHROPIC_API_KEY/);
    expect(() => validateDesignerEnvironment({ ...env(), SUPABASE_SERVICE_ROLE_KEY: key({ ref, role: 'anon' }) }, profile(), isolation)).toThrow(/Wrong/);
  });

  it('reaches its project, the AI provider and fal\'s picture edit, and nothing else', async () => {
    const base = vi.fn(async () => new Response('{}'));
    const guarded = designerFetch(base as unknown as typeof fetch, `https://${ref}.supabase.co`);
    await guarded(`https://${ref}.supabase.co/storage/v1/object/x`);
    await guarded('https://api.anthropic.com/v1/messages', { method: 'POST' });
    await guarded('https://queue.fal.run/fal-ai/bria/expand', { method: 'POST' });
    await guarded('https://v3b.fal.media/files/x.jpg');
    expect(base).toHaveBeenCalledTimes(4);
    expect(base.mock.calls[1]).toEqual(['https://api.anthropic.com/v1/messages', { method: 'POST', redirect: 'error' }]);
    for (const bad of ['https://example.com/', 'https://fal.media.example.com/x', 'https://api.anthropic.com@example.com/', 'https://otherproject000000000.supabase.co/x', 'http://v3.fal.media/x']) {
      expect(() => guarded(bad), bad).toThrow(/not approved/);
    }
  });

  it('never reaches the generic worker, which throws on import', () => {
    const seen = new Set<string>();
    const walk = (file: string) => {
      if (seen.has(file) || !existsSync(file)) return;
      seen.add(file);
      for (const [, spec] of readFileSync(file, 'utf8').matchAll(/from '(\.[^']+)'/g)) walk(resolve(dirname(file), spec!.replace(/\.js$/, '.ts')));
    };
    walk(join(root, 'worker/src/studioDesigner.ts'));
    expect(seen.size).toBeGreaterThan(15);
    for (const file of seen) expect(file.replaceAll('\\', '/')).not.toMatch(/worker\/src\/(index|isolation|imageGen)\.ts$/);
  });

  it('keeps its copy of the shared core in step', () => {
    const copies = expectedCopies();
    expect(copies.some((c: { file: string }) => c.file === 'fontData.ts')).toBe(true);
    for (const { file, text } of copies) expect(readFileSync(join(here, 'core', file), 'utf8').replaceAll('\r\n', '\n'), file).toBe(text);
  });

  it('retries a hiccup, never a refusal or a quota', () => {
    expect(retryable('provider: 529 overloaded')).toBe(true);
    expect(retryable('page.screenshot: Target closed')).toBe(true);
    expect(retryable('Your credit balance is too low')).toBe(false);
    expect(retryable('this project has no pictures. Add pictures to the project first.')).toBe(false);
  });
});

describe('the designer names no company', () => {
  const sources = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') && !p.endsWith('fontData.ts') && !p.endsWith('.test.ts') ? [p] : [];
  });
  it('has no company name, address or palette in its code', () => {
    for (const file of [...sources(here), ...sources(join(root, 'src/lib/studioDesigner'))]) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/wassel\.re|وصل العقارية|Wassel Real Estate|Najdi|#F8F5E9|#6B4226/i);
    }
  });
});

describe('the words a design draws', () => {
  const facts = {
    projectId: 'p1', projectName: 'مشروع النخيل', readiness: 'off_plan' as const, warnings: [],
    facts: [
      { id: 'F1', key: 'price_from', value: 950000, rendered: 'تبدأ من 950,000 ر.س', claimable: true, source_field: 'x' },
      { id: 'F2', key: 'location', value: { district: 'حي الياسمين', city: 'الرياض' }, rendered: 'حي الياسمين، الرياض', claimable: true, source_field: 'x' },
      { id: 'F3', key: 'area_range', value: { min: 120, max: 180 }, rendered: 'x', claimable: true, source_field: 'x' },
      { id: 'F4', key: 'price_to', value: 2, rendered: 'x', claimable: false, source_field: 'x' },
    ],
  };
  const brand = { nameAr: 'شركة', nameEn: 'Co', website: 'https://www.example.test/', ctas: [{ ar: 'احجز زيارتك', en: 'Book' }], palette: paletteFromBrand([]), logo: null };

  it('draws the approved words, with the facts around them', () => {
    const c = copyFor(brand, facts, { headline: 'سكنك القادم', sub: 'شقق عائلية', benefits: ['مواقف خاصة'], caption: 'نص' });
    expect([c.headline, c.sub, c.project, c.status, c.location, c.price, c.currency, c.cta, c.domain]).toEqual(
      ['سكنك القادم', 'شقق عائلية', 'مشروع النخيل', 'على الخارطة', 'حي الياسمين، الرياض', '950,000', 'ر.س', 'احجز زيارتك', 'example.test']);
    expect(c.facts?.some((f) => f.kind === 'area')).toBe(true);
  });

  it('falls back to the project\'s name, never invents a line', () => {
    const c = copyFor(brand, { ...facts, facts: [] }, null);
    expect(c.headline).toBe('مشروع النخيل');
    expect(c.sub).toBeUndefined();
    expect(c.price).toBeUndefined();
  });

  it('shows the website as an address', () => {
    expect(shownDomain('https://www.example.test/')).toBe('example.test');
    expect(shownDomain('')).toBe('');
  });

  it('turns a profile version into a card the composer reads', () => {
    const card = profileCard({ profile_id: 'x', version: 2, settings: cleanDesignSettings({ details: { features_slide: true } }), directions: { mood: { ar: 'هادئ', en: 'Calm' } }, summary_ar: '', summary_en: '' }, { ar: 'أ', en: 'A' });
    expect(card.layouts.length).toBe(2);
    expect(card.parts.mood.direction_en).toBe('Calm');
  });
});

describe('learning', () => {
  const t = (key: string, designs: string[]): GroupedType => ({ key, name_en: key, name_ar: key, definition_en: '', definition_ar: '', how_to_tell: '', typical_layout: '', use_tag: 'drawable', designs });

  it('puts every design in exactly one type, and what is left in "other"', () => {
    const out = placeEveryDesign([t('Sky Text', ['D1', 'D2', 'D9']), t('sky_text', ['D2', 'D3']), t('empty', ['D9'])], ['D4'], ['D1', 'D2', 'D3', 'D4', 'D5']);
    expect(out.map((x) => [x.key, x.designs])).toEqual([['sky_text', ['D1', 'D2']], ['sky_text_2', ['D3']], ['other', ['D4', 'D5']]]);
  });

  it('reads settings the AI wrote with fences or chatter around them', () => {
    expect(readSettingsJson('```json\n{"words":{"anchor":"top"}}\n```')).toEqual({ words: { anchor: 'top' } });
    expect(readSettingsJson('Here: {"a":1} done')).toEqual({ a: 1 });
    expect(readSettingsJson('not json')).toBeNull();
  });

  it('says unknown, never zero, when a price is missing', () => {
    expect(spentUsd({ usd: 0, unknown: 2 })).toBeNull();
    expect(spentUsd({ usd: 0.123456, unknown: 1 })).toBe(0.1235);
  });
});

describe('picking pictures', () => {
  const pic = (fileId: string, read: Partial<NonNullable<ProjectPicture['read']>>): ProjectPicture => ({
    fileId, role: 'project_images', width: 2000, height: 1500,
    read: { kind: 'exterior', subject: '', light: 'day', has_text: false, has_logo: false, is_finished_ad: false, quality: 4, building_complete: true, bright: true, note: '', ...read },
  });

  it('offers only the subjects a profile asks for, best first', () => {
    const pics = [pic('in', { kind: 'interior' }), pic('ad', { has_text: true, is_finished_ad: true }), pic('ext', {}), pic('dark', { light: 'night', bright: false })];
    expect(picturesFor(pics, ['exterior'], false).map((p) => p.fileId)).toEqual(['ext', 'dark', 'ad']);
    expect(picturesFor(pics, ['exterior'], true).map((p) => p.fileId)[0]).toBe('ext');
    expect(picturesFor(pics, ['interior'], false).map((p) => p.fileId)).toEqual(['in']);
    expect(picturesFor(pics, ['night'], false).map((p) => p.fileId)).toEqual(['dark']);
  });
});

describe('the picture edit', () => {
  it('refuses a picture outside its canvas before spending', async () => {
    const f = vi.fn();
    await expect(expandWithFal({ imageUrl: 'data:', canvas: { w: 100, h: 100 }, at: { x: 50, y: 0, w: 80, h: 80 }, prompt: '', negativePrompt: '', entityKind: 'design', entityId: 'x' }, f as unknown as typeof fetch)).rejects.toThrow(/not inside/);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('the AI budget', () => {
  it('puts a refused job back to wait, never fails it', async () => {
    const { AiBudgetRefusal } = await import('../lib/aiUsage.js');
    const { runOne } = await import('./runner.js');
    const calls: [string, Record<string, unknown>][] = [];
    const job = { id: 'job-1', kind: 'design_read', design_id: null, input: { run_id: 'run-1' }, attempts: 1, max_attempts: 3, requested_by_user_id: null };
    const sb = {
      rpc: async (name: string, args: Record<string, unknown>) => {
        calls.push([name, args]);
        return name === 'mos_design_job_claim' ? { data: [job], error: null } : { data: name === 'mos_design_job_wait' ? 'waiting' : true, error: null };
      },
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => { throw new AiBudgetRefusal('budget_reached', 'image_design', '2026-12-01T00:00:00Z'); } }) }) }),
    };
    expect(await runOne({ sb: sb as never, workerId: 'w1' })).toBe(true);
    expect(calls.map(([n]) => n)).toEqual(['mos_design_job_claim', 'mos_design_job_wait']);
    expect(calls[1]![1]).toMatchObject({ p_job_id: 'job-1', p_reason: 'budget_reached', p_until: '2026-12-01T00:00:00Z' });
  });

  it('permanently skips a job whose feature is not offered', async () => {
    const { AiBudgetRefusal } = await import('../lib/aiUsage.js');
    const { runOne } = await import('./runner.js');
    const calls: [string, Record<string, unknown>][] = [];
    const job = { id: 'job-1', kind: 'design_read', design_id: null, input: { run_id: 'run-1' }, attempts: 1, max_attempts: 3, requested_by_user_id: null };
    const sb = {
      rpc: async (name: string, args: Record<string, unknown>) => {
        calls.push([name, args]);
        return name === 'mos_design_job_claim' ? { data: [job], error: null } : { data: true, error: null };
      },
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => { throw new AiBudgetRefusal('feature_not_offered', 'image_design', null); } }) }) }),
    };
    expect(await runOne({ sb: sb as never, workerId: 'w1' })).toBe(true);
    expect(calls.map(([name]) => name)).toEqual(['mos_design_job_claim', 'mos_design_job_fail']);
    expect(calls[1]![1]).toMatchObject({ p_error_kind: 'feature_not_offered', p_retry: false });
    expect(calls[1]![1].p_error).toBe('Image design is not in your plan. Ask Wassel. / تصميم الصور ليس ضمن باقتك. تواصل مع وصل.');
    expect(String(calls[1]![1].p_error)).not.toContain('feature_not_offered');
  });

  it('names image design on every AI call', () => {
    expect(readFileSync(join(here, 'context.ts'), 'utf8')).toMatch(/trackFeature: 'image_design'/);
    expect(readFileSync(join(here, 'fal.ts'), 'utf8')).toMatch(/feature: 'image_design'/);
  });
});
