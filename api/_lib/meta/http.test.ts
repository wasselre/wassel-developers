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
