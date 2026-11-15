import { describe, expect, it, vi } from 'vitest';
import { metaHttp } from './http';

const request = (body: Record<string, unknown>) => new Request('https://app.invalid/api/meta', {
  method: 'POST',
  headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

describe('Meta management HTTP budgets', () => {
  it('refuses the legacy daily-budget path without sending a change', async () => {
    const change = vi.fn();
    const response = await metaHttp(request({ action: 'object_budget', meta_id: '123456', daily_budget: 100 }), {
      authorize: vi.fn(async () => {}), change,
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'Daily budgets are not supported. Use a lifetime budget for this campaign.' });
    expect(change).not.toHaveBeenCalled();
  });
});

describe('Meta billing overview HTTP (B23)', () => {
  const get = (query: string) => new Request(`https://app.invalid/api/meta${query}`, { headers: { Authorization: 'Bearer test' } });

  it('asks for the spend-statement permission and answers the overview', async () => {
    const authorize = vi.fn(async () => {});
    const billing = vi.fn(async () => ({ state: 'off' as const }));
    const response = await metaHttp(get('?view=billing'), { authorize, billing });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ state: 'off' });
    expect(authorize).toHaveBeenCalledWith(expect.any(Request), [['marketing', 'ads.spend_view']]);
    expect(billing).toHaveBeenCalledTimes(1);
  });

  it('refuses a billing view with a campaign or a search', async () => {
    const billing = vi.fn();
    for (const query of ['?view=billing&campaign_id=00000000-0000-4000-8000-000000000000', '?view=billing&q=x']) {
      const response = await metaHttp(get(query), { authorize: vi.fn(async () => {}), billing });
      expect(response.status).toBe(400);
    }
    expect(billing).not.toHaveBeenCalled();
  });
});
