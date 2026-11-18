import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { expectedCopies } from '../../../scripts/sync-writer-core.mjs';
import { validateWriterEnvironment, writerFetch } from './capability.js';
import { loadBrand, loadCompanyFacts, spentUsd } from './context.js';
import { retryable } from './runner.js';
import { writerFrame } from './write.js';
import { resolveBrand } from './core/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');

const key = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;
const ref = 'faketestproject00000';
const env = () => ({ APP_PROJECT_REF: ref, SUPABASE_URL: `https://${ref}.supabase.co`, SUPABASE_SERVICE_ROLE_KEY: key({ ref, role: 'service_role' }), ANTHROPIC_API_KEY: 'synthetic' });
const profile = (enabled = true) => ({ application: 'wassel-developers', activation: { enabled, scope: 'writer-only' }, credentials: { providerKey: 'ANTHROPIC_API_KEY' }, egress: [] });
const isolation = { application: 'wassel-developers' };

describe('the writer capability', () => {
  it('runs only when switched on, against its own project', () => {
    expect(validateWriterEnvironment(env(), profile(), isolation).SUPABASE_URL).toBe(`https://${ref}.supabase.co`);
    expect(() => validateWriterEnvironment(env(), profile(false), isolation)).toThrow(/not approved/);
    expect(() => validateWriterEnvironment({ ...env(), SUPABASE_URL: 'https://otherproject000000000.supabase.co' }, profile(), isolation)).toThrow(/must match/);
    expect(() => validateWriterEnvironment({ ...env(), ANTHROPIC_API_KEY: ' ' }, profile(), isolation)).toThrow(/ANTHROPIC_API_KEY/);
    expect(() => validateWriterEnvironment({ ...env(), SUPABASE_SERVICE_ROLE_KEY: key({ ref: 'otherproject000000000', role: 'service_role' }) }, profile(), isolation)).toThrow(/Wrong/);
    expect(() => validateWriterEnvironment({ ...env(), SUPABASE_SERVICE_ROLE_KEY: key({ ref, role: 'anon' }) }, profile(), isolation)).toThrow(/Wrong/);
  });
  it('reaches its project and the AI provider, and nothing else', async () => {
    const base = vi.fn(async () => new Response('{}'));
    const guarded = writerFetch(base as unknown as typeof fetch, `https://${ref}.supabase.co`);
    await guarded(`https://${ref}.supabase.co/rest/v1/x`);
    await guarded('https://api.anthropic.com/v1/messages', { method: 'POST' });
    expect(base).toHaveBeenCalledTimes(2);
    expect(base.mock.calls[1]).toEqual(['https://api.anthropic.com/v1/messages', { method: 'POST', redirect: 'error' }]);
    expect(() => guarded('https://example.com/')).toThrow(/not approved/);
    expect(() => guarded('https://api.anthropic.com@example.com/')).toThrow(/not approved/);
  });
  it('never reaches the generic worker, which throws on import', () => {
    const seen = new Set<string>();
    const walk = (file: string) => {
      // A comment can quote an import; a real one always resolves, or the worker would not compile.
      if (seen.has(file) || !existsSync(file)) return;
      seen.add(file);
      for (const [, spec] of readFileSync(file, 'utf8').matchAll(/from '(\.[^']+)'/g)) walk(resolve(dirname(file), spec!.replace(/\.js$/, '.ts')));
    };
    walk(join(root, 'worker/src/studioWriter.ts'));
    expect(seen.size).toBeGreaterThan(10);
    for (const file of seen) expect(file.replaceAll('\\', '/')).not.toMatch(/worker\/src\/(index|isolation)\.ts$/);
  });
  it('keeps its copy of the shared core in step', () => {
    const copies = expectedCopies();
    expect(copies.length).toBeGreaterThan(5);
    for (const { file, text } of copies) expect(readFileSync(join(here, 'core', file), 'utf8').replaceAll('\r\n', '\n'), file).toBe(text);
  });
});

describe('the writer names no company', () => {
  const sources = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const file = join(dir, name);
    if (statSync(file).isDirectory()) return sources(file);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [file] : [];
  });
  it.each(['worker/src/studioWriter', 'src/lib/studioWriter', 'api/_lib/studio', 'src/pages/Marketing/studio', 'src/pages/Marketing/paidAds', 'src/pages/Marketing/social'])('in %s', (dir) => {
    // The product's own name is the application id. scripts/product/check-neutral.mjs covers every other company.
    const banned = /wassel(?!-developers)|وصل العقارية/i;
    // Reviewed exception, exact text per file. Product rule 4: app screens carry the Wassel identity; the
    // paid-ads page states Wassel's own service fees. There is no app-identity constant; other app screens
    // write «وصل» / "Wassel" by hand. Nothing else passes.
    const allowed: Record<string, readonly string[]> = {
      'src/pages/Marketing/paidAds/PaidAdsPage.tsx': ['"Spend and Wassel fees"', '"Wassel sets up Meta for your company; nothing to do yet."'],
      'src/pages/Marketing/social/LinkedInComments.tsx': [
        'تقيّد قواعد لينكدإن بيانات ملفات الأعضاء، لذا يعرض وصل نص التعليق ووقته ونوع كاتبه فقط ولا يحفظ شيئاً. لمعرفة الكاتب أو للرد، افتح المنشور على لينكدإن.',
        "LinkedIn's rules for apps limit member profile data, so Wassel shows only each comment's text, time and author type, and saves nothing. To see who commented or to reply, open the post on LinkedIn.",
      ],
      'src/pages/Marketing/social/LinkedInComments.test.tsx': [
        'تقيّد قواعد لينكدإن بيانات ملفات الأعضاء، لذا يعرض وصل نص التعليق ووقته ونوع كاتبه فقط ولا يحفظ شيئاً. لمعرفة الكاتب أو للرد، افتح المنشور على لينكدإن.',
        "LinkedIn's rules for apps limit member profile data, so Wassel shows only each comment's text, time and author type, and saves nothing. To see who commented or to reply, open the post on LinkedIn.",
      ],
      'src/pages/Marketing/paidAds/FeeNotice.tsx': [
        '"Reading Wassel\'s fee…"', '"Wassel\'s fee for ads Wassel pays for"',
        "`${platformEn} charges Wassel for your ads. Wassel charges your wallet the actual ${platformEn} cost plus Wassel's service fee of ${fee}%.`",
        "'Wassel becomes billing admin and the payer for the whole LinkedIn ad account. Campaigns outside Wassel are not allowed and are paused if found.'",
        "`${platformEn} charges Wassel for your ads. Wassel charges your wallet only the actual ${platformEn} cost.`",
        "'Before a campaign turns on, Wassel holds its full budget from your wallet.'",
        "`Wassel settles on ${platformEn}'s reported cost: each day it charges only actual spend.`",
        "`Wassel becomes the payer for the whole ${route === 'google_ads' ? 'Google Ads' : platformEn} account. Campaigns outside Wassel are not allowed and are paused if found.`",
        "`Before a campaign turns on, Wassel holds its full budget plus ${fee}% from your wallet.`",
        "`Wassel settles on ${platformEn}'s reported cost: each day it charges only actual spend plus ${fee}%.`",
        '"Amounts exclude VAT, which is added per Wassel\'s terms."',
        "`Your monthly statement shows ${platformEn}’s cost and Wassel's fee as separate lines.`", '"Accept Wassel\'s fee"',
      ],
      'src/pages/Marketing/paidAds/LinkedInCampaigns.tsx': [
        "\"Turning on needs Wassel's fee notice, which is not switched on yet.\"",
        "\"Wassel can't pay LinkedIn yet.\"",
        "\"Wassel isn't billing admin yet — finish the steps in Connections.\"",
        "'LinkedIn holds the account until Wassel enters its payment details; that is Wassel’s step. If it stays for more than a working day, contact Wassel.'",
        "'No Wassel campaign is free: each one already has or had a LinkedIn run, or none exists yet. '",
        "'New Wassel campaign'",
        "'The account is on billing hold until Wassel enters payment details.'",
        "'Spend was found on LinkedIn campaigns outside Wassel; past spend cannot be undone. '",
        "'Wassel checks the fee, billing admin and outside spend, then holds your wallet amount before turning on the campaign.'",
        "'Wassel fee: '",
        "'Wassel pauses the campaign first, and the hold stays unchanged if pause is not confirmed. After a confirmed pause, Wassel records the ending request and settles the spend LinkedIn reports now. Unused money returns after 24 hours, once late LinkedIn costs are settled. The campaign cannot be turned on after ending.'",
        "'Choose a Wassel campaign.'",
        "'Wassel campaign'",
        "'wassel'",
      ],
      'src/pages/Marketing/paidAds/GoogleCampaigns.tsx': [
        "\"Turning on needs Wassel's fee notice, which is not switched on yet.\"",
        "\"Wassel can't pay Google yet.\"",
        "\"Wassel isn't the payer yet — finish the link and billing setup in Connections.\"",
        "'Next step: end the active billing setup in Google Ads billing settings or through Google support. Wassel blocks every turn-on after a stop request.'",
        "'Wassel is the payer; campaigns can be turned on'",
        "'Next step: link the account to Wassel from billing setup.'",
        "'Wassel checks the fee, live payer and outside spend, then holds your wallet amount before turning on the campaign.'",
        "'Wassel fee: '",
        "'Wassel pauses the campaign first, and the hold stays unchanged if pause is not confirmed. After a confirmed pause, Wassel records the ending request and settles the spend Google reports now. Unused money returns after 24 hours, once late Google costs are settled. The campaign cannot be turned on after ending.'",
        "'Choose a Wassel campaign.'",
        "'Wassel campaign'",
        "wassel_payer",
      ],
      // Product branding and payer/permission identifiers in the new native ad controls.
      'src/pages/Marketing/paidAds/CampaignControls.tsx': [
        "'wassel'",
        "`This ad can start spending under its schedule and budget. If Wassel pays the platform, the full budget is held in your wallet. Campaign: ${row.name}`",
      ],
      'src/pages/Marketing/paidAds/PlatformBilling.tsx': [
        "'wassel'",
        "\"wassel\"",
        "'Wassel, from the wallet budget'",
        "'Wassel pays'",
        "'New activation is blocked and campaign pauses are requested. Wassel remains liable until billing is actually removed at the platform and costs are settled.'",
      ],
      'src/pages/Marketing/paidAds/SpendingProtection.tsx': [
        "'ads.wassel_billing_setup'",
        "'Includes accounts paid by Wassel, even after disconnection. Requesting a stop blocks new activation. Billing liability remains until the platform confirms Wassel has been removed.'",
        "'Request a stop to Wassel billing'",
        "'Blocks new activation and requests campaign pauses. The request does not establish that Wassel has been removed as payer. Follow up until the platform confirms removal and spending is settled.'",
      ],
      'src/pages/Marketing/paidAds/XCampaigns.tsx': [
        "'Each Wassel campaign already has an X campaign. Create a new Wassel campaign to add another X campaign.'",
        "'wassel'",
        "'Wassel campaign'",
      ],
      'src/pages/Marketing/paidAds/PausedCampaigns.tsx': [
        "\"Turning on is not available yet: it waits for TikTok's answer on how ads are paid through Wassel. The campaign stays paused and spends nothing.\"",
        "\"Turning on is not available yet: it waits for Snap's answer on payment and its approval of Wassel. The campaign stays paused and spends nothing.\"",
        "`${enName} refused part of this campaign. Wassel will not send it again; review it in ${enName}'s ads manager.`",
        "`${enName} did not confirm every part was created paused. Check it in ${enName}'s ads manager; Wassel will not send a duplicate.`",
        "'There is no campaign in Wassel yet. Create one first with \"New campaign\" on this page.'",
      ],
      'src/pages/Marketing/paidAds/TikTokCampaigns.tsx': [
        "'wassel'",
        "'Choose a Wassel campaign.'",
        "'TikTok did not confirm every part. Wassel will not send a duplicate; see its status in the table.'",
        "'Wassel campaign'",
      ],
      'src/pages/Marketing/paidAds/SnapchatCampaigns.tsx': [
        "'wassel'",
        "'Choose a Wassel campaign.'",
        "'Snapchat did not confirm every part. Wassel will not send a duplicate; see its status in the table.'",
        "'Wassel campaign'",
        "'The bid limit Wassel sends to Snapchat, from 0.01 to 500.'",
      ],
    };
    for (const file of sources(join(root, dir))) {
      let text = readFileSync(file, 'utf8');
      for (const phrase of allowed[relative(root, file).replaceAll('\\', '/')] ?? []) text = text.replaceAll(phrase, '');
      expect(text, file).not.toMatch(banned);
    }
  });
  it('and frames every prompt with this company', () => {
    const frame = writerFrame(resolveBrand({ name_ar: 'شركة تجريبية', name_en: 'Test Developer', house_rules: [{ ar: '', en: 'Say homes.' }] }, null));
    expect(frame).toContain('Test Developer');
    expect(frame).toContain('Say homes.');
    expect(frame).not.toContain('{{company}}');
    const other = writerFrame(resolveBrand({ name_en: 'Another Company' }, null));
    expect(other).toContain('Another Company');
    expect(other).not.toContain('Test Developer');
  });
  it('and refuses to write without a name', async () => {
    const sb = {
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { name_ar: '', name_en: '' }, error: null }) }) }) }),
      rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'no function' } }),
    };
    await expect(loadBrand(sb as never)).rejects.toThrow(/company name/);
  });
  it('and falls back only when the company profile does not exist', async () => {
    await expect(loadCompanyFacts({ rpc: async () => ({ data: null, error: { code: '42883', message: 'missing' } }) } as never)).resolves.toBeNull();
    await expect(loadCompanyFacts({ rpc: async () => ({ data: { display_name_en: 'X' }, error: null }) } as never)).resolves.toEqual({ display_name_en: 'X' });
    await expect(loadCompanyFacts({ rpc: async () => ({ data: null, error: { code: '57014', message: 'timeout' } }) } as never)).rejects.toThrow(/company profile/);
  });
});

describe('a failed job', () => {
  it('retries provider hiccups, never quota or a refusal', () => {
    for (const m of ['provider: overloaded', 'request timed out', 'anthropic 529', '429 rate limited', 'fetch failed']) expect(retryable(m), m).toBe(true);
    for (const m of ['credit balance too low', 'provider: refusal', '401 invalid api key', 'insufficient_quota', 'set the company name']) expect(retryable(m), m).toBe(false);
  });
  it('reports an unknown cost as unknown, never as free', () => {
    expect(spentUsd({ usd: 0, unknown: 1 })).toBeNull();
    expect(spentUsd({ usd: 0.12344, unknown: 0 })).toBe(0.1234);
    expect(spentUsd({ usd: 0, unknown: 0 })).toBe(0);
  });
});

describe('the AI budget', () => {
  async function refusedJob(reason: 'budget_reached' | 'feature_not_offered') {
    const { AiBudgetRefusal } = await import('../lib/aiUsage.js');
    const { runOne } = await import('./runner.js');
    const calls: [string, Record<string, unknown>][] = [];
    const job = { id: 'job-1', kind: 'profile_read', card_id: null, input: { run_id: 'run-1' }, attempts: 1, max_attempts: 3, requested_by_user_id: null };
    const sb = {
      rpc: async (name: string, args: Record<string, unknown>) => {
        calls.push([name, args]);
        return name === 'mos_writing_job_claim' ? { data: [job], error: null } : { data: true, error: null };
      },
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => { throw new AiBudgetRefusal(reason, 'studio_writer', null); } }) }) }),
    };
    expect(await runOne({ sb: sb as never, workerId: 'w1' })).toBe(true);
    return calls;
  }

  it('puts a budget-refused job back to wait', async () => {
    const calls = await refusedJob('budget_reached');
    expect(calls.map(([name]) => name)).toEqual(['mos_writing_job_claim', 'mos_writing_job_wait']);
    expect(calls[1]![1]).toMatchObject({ p_reason: 'budget_reached' });
  });

  it('permanently skips a job whose feature is not offered', async () => {
    const calls = await refusedJob('feature_not_offered');
    expect(calls.map(([name]) => name)).toEqual(['mos_writing_job_claim', 'mos_writing_job_fail']);
    expect(calls[1]![1]).toMatchObject({ p_error_kind: 'feature_not_offered', p_retry: false });
    expect(calls[1]![1].p_error).toBe('The content writer is not in your plan. Ask Wassel. / كاتب المحتوى ليس ضمن باقتك. تواصل مع وصل.');
    expect(String(calls[1]![1].p_error)).not.toContain('feature_not_offered');
  });
});


describe('writer feature ownership', () => {
  it('sends studio_writer to the real reserve wrapper before an injected provider call', async () => {
    const { ask } = await import('./context.js');
    const reserves: Record<string, unknown>[] = [];
    vi.stubEnv('SUPABASE_URL', 'https://fakeproject0.supabase.co');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-service-key');
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith('/rpc/app_ai_reserve')) {
        reserves.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return Response.json({ ok: true, hold_id: '11111111-1111-4111-8111-111111111111', feature: 'studio_writer' });
      }
      if (url.endsWith('/ai_usage')) return new Response(null, { status: 201 });
      throw new Error(`Unexpected fake URL: ${url}`);
    }));
    try {
      const call = vi.fn().mockResolvedValue({ output: { ok: true }, cost_usd: 0, provider: 'anthropic', model: 'claude-sonnet-5-5', version: null, latency_ms: 1 });
      const output = await ask({
        sb: {} as never,
        job: { id: 'job', kind: 'write', card_id: null, input: {}, attempts: 0, max_attempts: 1, requested_by_user_id: null },
        ai: { providers: { llm: { anthropic: { kind: 'anthropic', call } } } },
        spend: { usd: 0, unknown: 0 }, step: async () => undefined, log: () => undefined,
      }, { model: 'claude-sonnet-5-5', operation: 'test', system: 'system', user: 'user', schema: { type: 'object' }, maxTokens: 20, effort: 'low' });
      expect(output).toEqual({ ok: true });
      expect(call).toHaveBeenCalledOnce();
      expect(reserves).toHaveLength(1);
      expect(reserves[0]).toMatchObject({ p_call_site: 'role:writer_test', p_feature: 'studio_writer' });
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});

describe('the writer lanes (AI-12)', () => {
  async function failingJob(lane: 'vercel' | 'worker' | undefined, message: string) {
    const { runOne } = await import('./runner.js');
    const calls: [string, Record<string, unknown>][] = [];
    const job = { id: 'job-1', kind: 'profile_read', card_id: null, input: { run_id: 'run-1' }, attempts: 1, max_attempts: 3, requested_by_user_id: null };
    const sb = {
      rpc: async (name: string, args: Record<string, unknown>) => {
        calls.push([name, args]);
        return name.startsWith('mos_writing_job_claim') ? { data: [job], error: null } : { data: true, error: null };
      },
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => { throw new Error(message); } }) }) }),
    };
    expect(await runOne({ sb: sb as never, workerId: 'w1', ...(lane ? { lane } : {}) })).toBe(true);
    return calls;
  }
  it('the Vercel tick claims through the vercel claim, the Fly worker through its own', async () => {
    expect((await failingJob('vercel', 'synthetic'))[0]![0]).toBe('mos_writing_job_claim_vercel');
    expect((await failingJob(undefined, 'synthetic'))[0]![0]).toBe('mos_writing_job_claim');
    expect((await failingJob('worker', 'synthetic'))[0]![0]).toBe('mos_writing_job_claim');
  });
  it('a timeout on Vercel is reported as one, so the database can move the job on the second', async () => {
    const calls = await failingJob('vercel', 'provider:anthropic Request timed out.');
    expect(calls[1]).toEqual(['mos_writing_job_fail', expect.objectContaining({ p_error_kind: 'timeout', p_retry: true })]);
  });
  it('on the worker a timeout stays an ordinary transient retry', async () => {
    const calls = await failingJob('worker', 'provider:anthropic Request timed out.');
    expect(calls[1]).toEqual(['mos_writing_job_fail', expect.objectContaining({ p_error_kind: 'transient', p_retry: true })]);
  });
});

describe('long writer calls stream (AI-12)', () => {
  it('sends a call above 16,000 tokens through trackedAnthropicStream with the studio_writer hold', async () => {
    const { ask, STREAM_ABOVE_TOKENS } = await import('./context.js');
    expect(STREAM_ABOVE_TOKENS).toBe(16_000);
    const reserves: Record<string, unknown>[] = [];
    const rows: Record<string, unknown>[] = [];
    vi.stubEnv('SUPABASE_URL', 'https://fakeproject0.supabase.co');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-service-key');
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith('/rpc/app_ai_reserve')) {
        reserves.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return Response.json({ ok: true, hold_id: '11111111-1111-4111-8111-111111111111', feature: 'studio_writer' });
      }
      if (url.endsWith('/ai_usage')) { rows.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>); return new Response(null, { status: 201 }); }
      throw new Error(`Unexpected fake URL: ${url}`);
    }));
    try {
      const stream = vi.fn(() => ({ finalMessage: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"types":[],"other":[]}' }], usage: { input_tokens: 1000, output_tokens: 2000 } }) }));
      const callRole = vi.fn();
      const spend = { usd: 0, unknown: 0 };
      const output = await ask({
        sb: {} as never,
        job: { id: 'job', kind: 'profile_build', card_id: null, input: {}, attempts: 0, max_attempts: 1, requested_by_user_id: null },
        ai: { providers: { llm: { anthropic: { kind: 'anthropic', call: callRole } } } },
        streamClient: { messages: { stream } } as never,
        spend, step: async () => undefined, log: () => undefined,
      }, { model: 'claude-opus-5-5', operation: 'profile_group', system: 'system', user: 'user', schema: { type: 'object' }, maxTokens: 32000, effort: 'high' });
      expect(output).toEqual({ types: [], other: [] });
      expect(callRole).not.toHaveBeenCalled();
      expect(stream).toHaveBeenCalledOnce();
      expect((stream.mock.calls[0] as unknown[])[0]).toMatchObject({ model: 'claude-opus-5-5', max_tokens: 32000, output_config: { effort: 'high', format: { type: 'json_schema' } } });
      expect(reserves[0]).toMatchObject({ p_call_site: 'role:writer_profile_group', p_feature: 'studio_writer' });
      expect(rows[0]).toMatchObject({ status: 'ok', model: 'claude-opus-5-5', input_tokens: 1000, output_tokens: 2000 });
      expect(spend.usd).toBeGreaterThan(0);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
  it('keeps a call of 16,000 tokens or fewer on the role adapter', async () => {
    const { ask } = await import('./context.js');
    vi.stubEnv('SUPABASE_URL', 'https://fakeproject0.supabase.co');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-service-key');
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => (String(input).endsWith('/rpc/app_ai_reserve')
      ? Response.json({ ok: true, hold_id: '11111111-1111-4111-8111-111111111111', feature: 'studio_writer' }) : new Response(null, { status: 201 }))));
    try {
      const call = vi.fn().mockResolvedValue({ output: { ok: true }, cost_usd: 0, provider: 'anthropic', model: 'claude-opus-5-5', version: null, latency_ms: 1 });
      const stream = vi.fn();
      await ask({
        sb: {} as never,
        job: { id: 'job', kind: 'profile_build', card_id: null, input: {}, attempts: 0, max_attempts: 1, requested_by_user_id: null },
        ai: { providers: { llm: { anthropic: { kind: 'anthropic', call } } } },
        streamClient: { messages: { stream } } as never,
        spend: { usd: 0, unknown: 0 }, step: async () => undefined, log: () => undefined,
      }, { model: 'claude-opus-5-5', operation: 'profile_build', system: 's', user: 'u', schema: { type: 'object' }, maxTokens: 16_000 });
      expect(call).toHaveBeenCalledOnce();
      expect(stream).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});
