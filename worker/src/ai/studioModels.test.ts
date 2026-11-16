/**
 * The Studio's model settings (Marketing V1 P5; ai-rethink RT-02, RT-04, RT-05): every call path sets
 * effort, holds are sized to the model used, switches are off and leave the current models, and a switch
 * turned on (here only) moves its operation to the mapped model. No model is called: the provider is a
 * fake and the budget hold is captured from fetch, which never leaves the test.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallRequest, CallResult, LlmProvider, RoleConfig } from './index.js';
import { priceFor } from './pricing.js';
import {
  CHARS_PER_TOKEN, IMAGE_TOKENS, LANE_CONFIG, STUDIO_EFFORT, cleanSwitches, holdEstimateUsd, resetStudioModelSwitches,
  setStudioModelSwitches, studioCall, studioModelSwitches, type StudioLane,
} from './studioModels.js';
import { studioBrochures, studioDesigner, studioWriter } from '../../../config/runtimeBindings.js';
import { ask as writerAsk, newSpend, type JobCtx as WriterCtx } from '../studioWriter/context.js';
import { checkWords } from '../studioWriter/write.js';
import { ask as designerAsk } from '../studioDesigner/context.js';
import { locateBuilding, readExample, readPicture } from '../studioDesigner/ai.js';
import { askCost as brochureAsk } from '../brochures/context.js';

const LANES: StudioLane[] = ['writer', 'designer', 'brochures'];
const file = (lane: StudioLane) => JSON.parse(readFileSync(new URL(`../../../config/${LANE_CONFIG[lane]}`, import.meta.url), 'utf8')) as {
  models: Record<string, string>; modelSwitches: Record<string, { enabled: boolean; operations: string[]; model: string; effort: string; approval: string }>;
};

/** A fake provider that keeps every role it was called with. */
function fakeAi(output: unknown = {}) {
  const roles: RoleConfig[] = [];
  const provider: LlmProvider = {
    kind: 'anthropic',
    async call<T>(role: RoleConfig, _req: CallRequest): Promise<CallResult<T>> {
      roles.push(role);
      return { output: output as T, usage: { in: 10, out: 10 }, cost_usd: 0.0001, provider: 'anthropic', model: role.model, version: null, latency_ms: 1 };
    },
  };
  return { roles, ai: { providers: { llm: { anthropic: provider } } } };
}

/** Captures the hold each call asks the database for; answers yes. */
function captureHolds() {
  const holds: { p_call_site: string; p_feature: string | null; p_estimate_usd: number | null }[] = [];
  vi.stubEnv('SUPABASE_URL', 'https://fakeabcdefghijklmno1.supabase.co');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'synthetic');
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith('/rpc/app_ai_reserve')) {
      holds.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ ok: true, hold_id: `h${holds.length}`, feature: 'x' }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  }));
  return holds;
}

const writerCtx = (ai: WriterCtx['ai']): WriterCtx => ({ sb: {} as never, job: {} as never, ai, spend: newSpend(), step: async () => {}, log: () => {} });
const schema = { type: 'object', properties: {}, additionalProperties: false } as const;
const image = { base64: 'AAAA', mime: 'image/jpeg' };

beforeEach(() => resetStudioModelSwitches());
afterEach(() => { resetStudioModelSwitches(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('the Studio model switches are prepared, all off', () => {
  it('names the proposed moves in each lane file, every one off and waiting for an approved test', () => {
    const names = Object.fromEntries(LANES.map((l) => [l, Object.keys(file(l).modelSwitches).sort()]));
    expect(names).toEqual({
      writer: ['factCheckOnHaiku'],
      designer: ['buildingCheckOnHaiku', 'pictureReadOnHaiku'],
      brochures: ['pageReadOnHaiku', 'writeOnOpusMedium'],
    });
    for (const lane of LANES) {
      for (const [name, s] of Object.entries(file(lane).modelSwitches)) {
        expect(s.enabled, `${lane}.${name}`).toBe(false);
        expect(s.approval, `${lane}.${name}`).toMatch(/owner approves its test \(R8\): docs\/ai-billing\.md, "Turning on a Studio model switch"/);
        expect(priceFor(s.model), `${lane}.${name} has a price, so its hold can be sized`).not.toBeNull();
        for (const op of s.operations) expect(STUDIO_EFFORT[lane][op], `${lane}.${name} moves a known operation`).toBeDefined();
      }
    }
  });

  it('maps them as ai-rethink.md proposes', () => {
    const w = file('writer').modelSwitches, d = file('designer').modelSwitches, b = file('brochures').modelSwitches;
    expect(w.factCheckOnHaiku).toMatchObject({ operations: ['fact_check'], model: 'claude-haiku-5-5', effort: 'low' });
    expect(d.pictureReadOnHaiku).toMatchObject({ operations: ['picture_read'], model: 'claude-haiku-5-5', effort: 'low' });
    expect(d.buildingCheckOnHaiku).toMatchObject({ operations: ['building_check'], model: 'claude-haiku-5-5', effort: 'low' });
    expect(b.pageReadOnHaiku).toMatchObject({ operations: ['page_read'], model: 'claude-haiku-5-5', effort: 'low' });
    expect(b.writeOnOpusMedium).toMatchObject({ operations: ['write'], model: 'claude-opus-5-5', effort: 'medium' });
  });

  it('keeps the generated bindings (the Vercel writer) equal to the files', () => {
    expect(studioWriter.modelSwitches).toEqual(file('writer').modelSwitches);
    expect(studioDesigner.modelSwitches).toEqual(file('designer').modelSwitches);
    expect(studioBrochures.modelSwitches).toEqual(file('brochures').modelSwitches);
  });

  it('reads the lane file when nothing is set, and leaves every current model while off', () => {
    for (const lane of LANES) {
      const sw = studioModelSwitches(lane);
      expect(Object.keys(sw).length).toBeGreaterThan(0);
      for (const op of Object.keys(STUDIO_EFFORT[lane])) {
        expect(studioCall(lane, op, 'claude-sonnet-5-5')).toEqual({ model: 'claude-sonnet-5-5', effort: STUDIO_EFFORT[lane][op], switchName: null });
      }
    }
  });

  it('treats a malformed entry as off', () => {
    expect(cleanSwitches({ a: { enabled: true, operations: ['x'], model: 'm', effort: 'max' }, b: null, c: { enabled: 'yes', operations: ['x'], model: 'm', effort: 'low' } }))
      .toEqual({ c: { enabled: false, operations: ['x'], model: 'm', effort: 'low' } });
    expect(cleanSwitches('nope')).toEqual({});
  });

  it('refuses an operation with no effort set', () => {
    expect(() => studioCall('writer', 'something_new', 'claude-opus-5-5')).toThrow(/no effort set/);
  });
});

describe('every Studio call path sets effort (RT-02)', () => {
  it('the writer: fact check low, write medium, through the shared ask', async () => {
    captureHolds();
    const { roles, ai } = fakeAi({ problems: [] });
    const brand = { nameAr: 'شركة', nameEn: 'Co' } as never;
    const facts = { projectName: 'P', readiness: 'ready', facts: [], warnings: [] } as never;
    await checkWords(writerCtx(ai), 'claude-sonnet-5-5', brand, facts, { project: 'P', headline: '', benefits: [], cta: '', caption: '' }, false).catch(() => []);
    await writerAsk(writerCtx(ai), { model: 'claude-opus-5-5', operation: 'write', system: 's', user: 'u', schema, maxTokens: 8000, effort: 'medium' });
    expect(roles.map((r) => [r.model, r.params?.effort])).toEqual([['claude-sonnet-5-5', 'low'], ['claude-opus-5-5', 'medium']]);
  });

  it('the writer\'s streamed calls send effort too', async () => {
    captureHolds();
    const sent: Record<string, unknown>[] = [];
    const message = { content: [{ type: 'text', text: '{}' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } };
    const ctx = { ...writerCtx({}), streamClient: { messages: { stream: (p: unknown) => { sent.push(p as Record<string, unknown>); return { finalMessage: async () => message as never }; } } } };
    await writerAsk(ctx, { model: 'claude-opus-5-5', operation: 'profile_group', system: 's', user: 'u', schema, maxTokens: 32000, effort: 'high' });
    expect((sent[0]!.output_config as { effort: string }).effort).toBe('high');
  });

  it('the designer: picture read, building check and design read at low', async () => {
    captureHolds();
    const { roles, ai } = fakeAi({});
    const c = { ai, spend: newSpend() };
    await readPicture(c, 'claude-sonnet-5-5', image);
    await locateBuilding(c, 'claude-sonnet-5-5', image);
    await readExample(c, 'claude-sonnet-5-5', 'Co', image);
    expect(roles.map((r) => r.params?.effort)).toEqual(['low', 'low', 'low']);
    expect(roles.every((r) => r.model === 'claude-sonnet-5-5')).toBe(true);
  });

  it('every lane ask carries an effort on every call', async () => {
    captureHolds();
    const { roles, ai } = fakeAi({});
    for (const op of Object.keys(STUDIO_EFFORT.designer)) {
      await designerAsk({ ai, spend: newSpend() }, { model: 'claude-sonnet-5-5', operation: op, system: 's', user: 'u', schema, maxTokens: 100, effort: STUDIO_EFFORT.designer[op]! });
    }
    for (const op of Object.keys(STUDIO_EFFORT.brochures)) {
      await brochureAsk({ ai, spend: newSpend() }, { model: 'claude-sonnet-5-5', operation: op, system: 's', user: 'u', schema, maxTokens: 100, effort: STUDIO_EFFORT.brochures[op]! });
    }
    expect(roles.length).toBe(Object.keys(STUDIO_EFFORT.designer).length + Object.keys(STUDIO_EFFORT.brochures).length);
    for (const r of roles) expect(['low', 'medium', 'high']).toContain(r.params?.effort);
  });

  it('every call site in the three lanes names its effort in the source', () => {
    const sites: [string, RegExp][] = [
      ['../studioWriter/profiles.ts', /ask<[^]*?\(ctx, \{[^]*?\}\);/g],
      ['../studioWriter/write.ts', /ask<[^]*?\(ctx, \{[^]*?\}\);/g],
      ['../studioDesigner/ai.ts', /return ask(?:<\w+>)?\(c, \{[^]*?\}\);/g],
      ['../brochures/learn.ts', /askCost<[^]*?\(ctx, \{[^]*?\}\);/g],
      ['../brochures/make.ts', /ask(?:Cost)?<[^]*?\(ctx, \{[^]*?\}\);/g],
      ['../brochures/profile.ts', /askCost<[^]*?\(ctx, \{[^]*?\}\);/g],
    ];
    let n = 0;
    for (const [path, re] of sites) {
      const text = readFileSync(new URL(path, import.meta.url), 'utf8');
      for (const m of text.matchAll(re)) { n += 1; expect(m[0], path).toMatch(/effort: '(low|medium|high)'/); }
    }
    expect(n).toBeGreaterThanOrEqual(18);
  });
});

describe('the hold is sized to the model used (RT-05)', () => {
  it('prices the prompt and max_tokens at the model\'s own rates', () => {
    const a = { system: 'x'.repeat(2000), user: 'y'.repeat(2000), images: 1, maxTokens: 800 };
    const promptTokens = 4000 / CHARS_PER_TOKEN + IMAGE_TOKENS;
    expect(holdEstimateUsd('claude-sonnet-5-5', a)).toBeCloseTo((promptTokens * 2.5 + 800 * 10) / 1e6, 9);
    expect(holdEstimateUsd('claude-haiku-5-5', a)).toBeCloseTo((promptTokens * 0.125 + 800 * 0.5) / 1e6, 9);
    expect(holdEstimateUsd('claude-opus-5-5', a)).toBeCloseTo((promptTokens * 5 + 800 * 20) / 1e6, 9);
    expect(holdEstimateUsd('claude-haiku-5-5', a)! * 20).toBeCloseTo(holdEstimateUsd('claude-sonnet-5-5', a)!, 9);
    expect(holdEstimateUsd('no-such-model', a)).toBeNull();
  });

  it('each lane passes its estimate to the budget hold, at the model actually used', async () => {
    const holds = captureHolds();
    const { ai } = fakeAi({});
    const base = { system: 's'.repeat(100), user: 'u'.repeat(100), schema, maxTokens: 1500 };
    await writerAsk(writerCtx(ai), { ...base, model: 'claude-sonnet-5-5', operation: 'fact_check', effort: 'low' });
    await designerAsk({ ai, spend: newSpend() }, { ...base, model: 'claude-sonnet-5-5', operation: 'picture_read', effort: 'low', images: [image] });
    await brochureAsk({ ai, spend: newSpend() }, { ...base, model: 'claude-opus-5-5', operation: 'write', effort: 'high' });
    expect(holds.map((h) => [h.p_call_site, h.p_feature])).toEqual([
      ['role:writer_fact_check', 'studio_writer'], ['role:designer_picture_read', 'image_design'], ['role:brochure_write', 'brochure_design'],
    ]);
    expect(holds[0]!.p_estimate_usd).toBe(holdEstimateUsd('claude-sonnet-5-5', base));
    expect(holds[1]!.p_estimate_usd).toBe(holdEstimateUsd('claude-sonnet-5-5', { ...base, images: 1 }));
    expect(holds[2]!.p_estimate_usd).toBe(holdEstimateUsd('claude-opus-5-5', base));

    holds.length = 0;
    setStudioModelSwitches('writer', { ...file('writer').modelSwitches, factCheckOnHaiku: { ...file('writer').modelSwitches.factCheckOnHaiku, enabled: true } });
    await writerAsk(writerCtx(ai), { ...base, model: 'claude-sonnet-5-5', operation: 'fact_check', effort: 'low' });
    expect(holds[0]!.p_estimate_usd).toBe(holdEstimateUsd('claude-haiku-5-5', base));
    expect(holds[0]!.p_estimate_usd).toBeLessThan(holdEstimateUsd('claude-sonnet-5-5', base)!);
  });

  it('the writer\'s streamed path holds at its model too', async () => {
    const holds = captureHolds();
    const message = { content: [{ type: 'text', text: '{}' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } };
    const ctx = { ...writerCtx({}), streamClient: { messages: { stream: () => ({ finalMessage: async () => message as never }) } } };
    const a = { model: 'claude-opus-5-5', operation: 'profile_group', system: 's', user: 'u', schema, maxTokens: 32000, effort: 'high' as const };
    await writerAsk(ctx, a);
    expect(holds[0]!.p_estimate_usd).toBe(holdEstimateUsd('claude-opus-5-5', a));
  });
});

describe('a switch turned on (in this test only) moves its operation to the mapped model', () => {
  const on = (lane: StudioLane, name: string) => {
    const sw = file(lane).modelSwitches;
    setStudioModelSwitches(lane, { ...sw, [name]: { ...sw[name]!, enabled: true } });
  };

  it('the writer\'s fact check goes to Haiku 5.5 low; writing stays on the profile\'s model', async () => {
    captureHolds();
    on('writer', 'factCheckOnHaiku');
    const { roles, ai } = fakeAi({});
    const base = { system: 's', user: 'u', schema, maxTokens: 100 };
    await writerAsk(writerCtx(ai), { ...base, model: 'claude-sonnet-5-5', operation: 'fact_check', effort: 'low' });
    await writerAsk(writerCtx(ai), { ...base, model: 'claude-opus-5-5', operation: 'write', effort: 'medium' });
    expect(roles.map((r) => [r.model, r.params?.effort])).toEqual([['claude-haiku-5-5', 'low'], ['claude-opus-5-5', 'medium']]);
  });

  it('the designer\'s picture reads and building checks go to Haiku 5.5, each by its own switch', async () => {
    captureHolds();
    const { roles, ai } = fakeAi({});
    const c = { ai, spend: newSpend() };
    on('designer', 'pictureReadOnHaiku');
    await readPicture(c, 'claude-sonnet-5-5', image);
    await locateBuilding(c, 'claude-sonnet-5-5', image);
    await readExample(c, 'claude-sonnet-5-5', 'Co', image);
    expect(roles.map((r) => r.model)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5-5']);
    roles.length = 0;
    on('designer', 'buildingCheckOnHaiku');
    await locateBuilding(c, 'claude-sonnet-5-5', image);
    expect(roles.map((r) => [r.model, r.params?.effort])).toEqual([['claude-haiku-5-5', 'low']]);
  });

  it('the brochures: page reads to Haiku 5.5, the write to Opus 5.5 at medium; picture reads follow the designer\'s shared switch', async () => {
    captureHolds();
    const { roles, ai } = fakeAi({});
    const c = { ai, spend: newSpend() };
    const base = { system: 's', user: 'u', schema, maxTokens: 100 };
    const sw = file('brochures').modelSwitches;
    setStudioModelSwitches('brochures', Object.fromEntries(Object.entries(sw).map(([k, v]) => [k, { ...v, enabled: true }])));
    await brochureAsk(c, { ...base, model: 'claude-sonnet-5-5', operation: 'picture_read', effort: 'low' });
    expect(roles.pop()!.model, 'the brochures\' own switches do not move picture reads').toBe('claude-sonnet-5-5');
    on('designer', 'pictureReadOnHaiku');
    const page = await brochureAsk(c, { ...base, model: 'claude-sonnet-5-5', operation: 'page_read', effort: 'low' });
    await brochureAsk(c, { ...base, model: 'claude-sonnet-5-5', operation: 'picture_read', effort: 'low' });
    const write = await brochureAsk(c, { ...base, model: 'claude-opus-5-5', operation: 'write', effort: 'high' });
    await brochureAsk(c, { ...base, model: 'claude-sonnet-5-5', operation: 'digest', effort: 'low' });
    expect(roles.map((r) => [r.model, r.params?.effort])).toEqual([
      ['claude-haiku-5-5', 'low'], ['claude-haiku-5-5', 'low'], ['claude-opus-5-5', 'medium'], ['claude-sonnet-5-5', 'low'],
    ]);
    expect([page.model, write.model]).toEqual(['claude-haiku-5-5', 'claude-opus-5-5']);
  });

  it('while off, the brochure write keeps high and the settings model', async () => {
    captureHolds();
    const { roles, ai } = fakeAi({});
    await brochureAsk({ ai, spend: newSpend() }, { system: 's', user: 'u', schema, maxTokens: 100, model: 'claude-opus-5-5', operation: 'write', effort: 'high' });
    expect(roles.map((r) => [r.model, r.params?.effort])).toEqual([['claude-opus-5-5', 'high']]);
  });
});
