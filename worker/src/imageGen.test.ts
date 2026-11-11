import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { imageGenCleanup, pollImageGen } from './imageGen.js';

const HOLD_ID = '11111111-1111-4111-8111-111111111111';
const DB = 'https://fakeproject0.supabase.co';

describe('image generation budget holds', () => {
  beforeEach(() => {
    vi.stubEnv('SUPABASE_URL', DB);
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key-for-tests');
    vi.stubEnv('FAL_KEY', 'synthetic');
    vi.stubEnv('FAL_BASE_URL', 'https://queue.fal.run');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('reserves before submission and settles that hold with the terminal image count', async () => {
    const events: string[] = [];
    const rows: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: { body?: string }) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url === `${DB}/rest/v1/rpc/app_ai_reserve`) {
        events.push('reserve');
        return Response.json({ ok: true, hold_id: HOLD_ID, feature: 'image_design' });
      }
      if (url === `${DB}/rest/v1/ai_usage`) {
        events.push('usage');
        rows.push(JSON.parse(init?.body ?? '{}'));
        return new Response(null, { status: 201 });
      }
      events.push('provider');
      if (url === 'https://queue.fal.run/fal-ai/nano-banana-pro/edit') {
        return Response.json({ request_id: 'request-1', status_url: 'https://queue.fal.run/status/request-1', response_url: 'https://queue.fal.run/response/request-1' });
      }
      if (url.endsWith('/status/request-1')) return Response.json({ status: 'COMPLETED' });
      if (url.endsWith('/response/request-1')) return Response.json({ images: [{ url: 'https://example.test/image.png' }] });
      throw new Error(`Unexpected fake URL: ${url}`);
    }));

    const start = await imageGenCleanup({ rawPhotoUrl: 'https://example.test/raw.png', cleanupPrompt: 'Clean the photo' });
    expect(events).toEqual(['reserve', 'provider']);
    expect(start.hold).toEqual({ holdId: HOLD_ID, feature: 'image_design' });
    expect(rows).toEqual([]);

    await expect(pollImageGen(start, {
      intervalMs: 0,
      track: { area: 'marketing', callSite: 'worker/imageGen', feature: 'image_design' },
    })).resolves.toEqual({ status: 'completed', imageUrls: ['https://example.test/image.png'] });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'ok', units: 1 });
    expect(rows[0]?.meta).toMatchObject({ request_id: 'request-1', ai_hold_id: HOLD_ID, feature: 'image_design' });
  });

  it('refuses before fal submission when the budget is closed', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      urls.push(url);
      return Response.json({ ok: false, reason: 'budget_reached', feature: 'image_design' });
    }));
    await expect(imageGenCleanup({ rawPhotoUrl: 'https://example.test/raw.png', cleanupPrompt: 'Clean the photo' }))
      .rejects.toThrow('ai_budget_refused:budget_reached');
    expect(urls).toEqual([`${DB}/rest/v1/rpc/app_ai_reserve`]);
  });

  it('records a polling timeout once with the submission hold', async () => {
    const rows: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: { body?: string }) => {
      const url = String(input instanceof Request ? input.url : input);
      expect(url).toBe(`${DB}/rest/v1/ai_usage`);
      rows.push(JSON.parse(init?.body ?? '{}'));
      return new Response(null, { status: 201 });
    }));
    const start = {
      requestId: 'request-1',
      statusUrl: 'https://queue.fal.run/status/request-1',
      responseUrl: 'https://queue.fal.run/response/request-1',
      modelId: 'fal-ai/nano-banana-pro/edit',
      hold: { holdId: HOLD_ID, feature: 'image_design' },
    };
    await expect(pollImageGen(start, {
      timeoutMs: 0,
      track: { area: 'marketing', callSite: 'worker/imageGen', feature: 'image_design' },
    })).rejects.toThrow('Image-gen poll timed out');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'error', error: 'Image-gen poll timed out', units: 0 });
    expect(rows[0]?.meta).toMatchObject({ request_id: 'request-1', ai_hold_id: HOLD_ID, feature: 'image_design' });
  });
});
