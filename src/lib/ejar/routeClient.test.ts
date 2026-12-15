import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: null }));

describe('/api/ejar refusals in words', () => {
  it('names the owner a missing brokerage agreement is about, and says nothing was sent (A11)', async () => {
    const { ejarRouteMessage } = await import('./routeClient');
    const en = ejarRouteMessage({ error: 'ejar_brokerage_missing', owners: ['Test Owner'] }, false);
    expect(en).toContain('Nothing was sent');
    expect(en).toContain('Owner: Test Owner.');
    expect(ejarRouteMessage({ error: 'ejar_brokerage_missing', owners: ['Test Owner'] }, true)).toContain('المالك: Test Owner.');
  });

  it('words every send refusal the route and the database can answer', async () => {
    const { EJAR_ROUTE_WORDS, EJAR_SEND_STATUS } = await import('./routeClient');
    const { readFileSync } = await import('node:fs');
    const route = readFileSync('src/lib/ejar/routeActions.ts', 'utf8') + readFileSync('src/lib/ejar/journey.ts', 'utf8');
    const codes = new Set([...route.matchAll(/(?:fail\(\d+, |code: )'([a-z_]+)'/g)].map((m) => m[1]!));
    for (const code of codes) expect(EJAR_ROUTE_WORDS[code], code).toBeDefined();
    for (const status of ['running', 'unknown', 'refused', 'failed', 'awaiting_parties', 'registered', 'archived'] as const) {
      expect(EJAR_SEND_STATUS[status][0]).toMatch(/[؀-ۿ]/);
    }
    expect(EJAR_SEND_STATUS.unknown[1]).toContain('never repeats');
  });
});
