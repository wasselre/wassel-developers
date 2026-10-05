import { describe, it, expect, vi } from 'vitest';
import { apiPathEnabled, assertProjectUrl, requireAppUrl } from './policy';
import { scopedStorage } from './storage';
import { guardedFetch } from './network';
import { isolatedHandler } from '../../../api/_lib/isolation';

describe('independent foundation', () => {
  it('rejects all database connections before a target has been bound', () => {
    expect(() => assertProjectUrl('https://some-other-company.supabase.co')).toThrow();
    expect(() => requireAppUrl(undefined)).toThrow('APP_URL');
  });
  it.each(['/api/whatsapp/ai-send','/api/marketing','/api/workflows/run','/api/internal/run-workflow-job','/api/cron/release-sweep','/api/webhook/waha','/api/anything-new'])(
    'blocks manual, scheduled, webhook and future API capabilities: %s', (path) => expect(apiPathEnabled(path)).toBe(false),
  );
  it('keeps project caches separate, including iteration and clear', () => {
    const values = new Map<string, string>();
    const storage: Storage = { get length() { return values.size; }, key: i => [...values.keys()][i] ?? null,
      getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key,value); },
      removeItem: key => { values.delete(key); }, clear: () => values.clear() };
    const first = scopedStorage(() => storage, 'first:');
    const second = scopedStorage(() => storage, 'second:');
    storage.setItem('wassell_pending_sync', 'source writes');
    first.setItem('pending_sync','new writes');
    expect(second.getItem('pending_sync')).toBeNull();
    expect(first.length).toBe(1);
    expect(first.key(0)).toBe('pending_sync');
    first.clear();
    expect(storage.getItem('wassell_pending_sync')).toBe('source writes');
  });
  it('rejects generic outbound HTTP and prevents redirects on allowed requests', async () => {
    const transport = vi.fn(async () => new Response('ok'));
    const fetch = guardedFetch(transport, 'https://alkhoyool.example');
    await expect(fetch('https://external.example/send')).rejects.toThrow('disabled');
    expect(transport).not.toHaveBeenCalled();
    await fetch('https://alkhoyool.example/api/version');
    expect(transport).toHaveBeenCalledWith('https://alkhoyool.example/api/version', { redirect: 'error' });
  });
  it('blocks a Web handler before its body can send or enqueue anything', async () => {
    const action = vi.fn(async () => new Response('sent'));
    const res = await isolatedHandler(action)(new Request('https://alkhoyool.example/api/whatsapp/ai-send'));
    expect(res.status).toBe(503);
    expect(action).not.toHaveBeenCalled();
  });
  it('blocks a Node handler before its body runs', async () => {
    const action = vi.fn();
    const res = { statusCode: 200, setHeader: vi.fn(), end: vi.fn() };
    await isolatedHandler(action)({ url: '/api/marketing' },res);
    expect(res.statusCode).toBe(503);
    expect(action).not.toHaveBeenCalled();
  });
});
