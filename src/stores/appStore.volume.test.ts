import { describe, expect, it, vi } from 'vitest';
const fake = vi.hoisted(() => ({ handlers: new Map<string, (payload: unknown) => void>(), rows: [] as Record<string, unknown>[], removed: [] as string[] }));
vi.mock('@/lib/isolation/storage', () => ({ appLocalStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn(), length: 0, key: () => null } }));
vi.mock('@/lib/supabase', () => ({ supabase: {
  channel: (name: string) => {
    const channel = { name, on: (_event: string, _filter: unknown, handler: (p: unknown) => void) => { fake.handlers.set(name, handler); return channel; }, subscribe: () => channel };
    return channel;
  },
  removeChannel: (channel: { name: string }) => { fake.removed.push(channel.name); },
  from: () => {
    let wid = ''; let reaction = false; let before = ''; let beforeId = ''; let size = 0;
    const q = {
      select() { return q; }, eq(c: string, value: string) { if (c === 'chat_wid') wid = value; if (c === 'kind') reaction = true; return q; },
      neq() { return q; }, in() { return q; }, not() { return q; }, order() { return q; },
      limit(n: number) { size = n; return q; }, lt(_c: string, v: string) { before = v; return q; },
      or(filter: string) { const m = /date\.lt\.(.*),and\(date\.eq\..*,id\.lt\.(.*)\)/.exec(filter)!; before = m[1]!; beforeId = JSON.parse(m[2]!); return q; },
      then(resolve: (p: unknown) => unknown) {
        const rows = reaction ? [] : fake.rows.filter(r => r.chat_wid === wid && (!before || String(r.date) < before || (r.date === before && String(r.id) < beforeId))).sort((a, b) => String(b.id).localeCompare(String(a.id))).slice(0, size);
        return Promise.resolve(resolve({ data: rows, error: null }));
      },
    }; return q;
  },
} }));
import { useAppStore } from './appStore';
const row = (id: string, wid = 'customer') => ({ id, chat_wid: wid, date: '2026-10-07T09:00:00Z', flow: 'in', kind: 'text', body: id, ack: 'sent', device_id: 'sales' });
describe('actual chat-store integration', () => {
  it('receives an unopened inbox without materializing every conversation', () => {
    useAppStore.setState({ models: [], records: {}, chatMessages: {} });
    useAppStore.getState().subscribeToAllChats();
    const receive = fake.handlers.get('chat_messages:all')!;
    for (let i = 0; i < 11629; i++) receive({ eventType: 'INSERT', new: row(String(i), `unopened-${i}`) });
    expect(useAppStore.getState().chatMessages).toEqual({});
  });
  it('deduplicates overlapping subscriptions and never counts ack updates as unread messages', () => {
    useAppStore.setState({ models: [{ id: 'chats', name: 'chats' }] as never, records: { chats: [{ id: 'conversation', model_id: 'chats', data: { wid: 'customer', unread_count: 0 } }] as never }, chatMessages: {} });
    const state = useAppStore.getState(); state.subscribeToChat('customer'); state.subscribeToChat('customer');
    const global = fake.handlers.get('chat_messages:all')!; const local = fake.handlers.get('chat_messages:customer')!;
    const first = row('new-message');
    global({ eventType: 'INSERT', new: first }); local({ eventType: 'INSERT', new: first });
    expect(useAppStore.getState().records.chats?.[0]?.data.unread_count).toBe(1);
    local({ eventType: 'UPDATE', new: { ...first, ack: 'read' } });
    expect(useAppStore.getState().records.chats?.[0]?.data.unread_count).toBe(1);
    expect(useAppStore.getState().chatMessages.customer).toHaveLength(1);
    state.unsubscribeFromChat('customer'); expect(fake.removed).not.toContain('chat_messages:customer');
    state.unsubscribeFromChat('customer'); expect(fake.removed).toContain('chat_messages:customer');
  });
  it('loads all 121 messages sharing a timestamp without gaps and keeps active older history', async () => {
    useAppStore.setState({ models: [], records: {}, chatMessages: {} });
    fake.rows = Array.from({ length: 121 }, (_, i) => row(String(i).padStart(5, '0'), 'history'));
    const state = useAppStore.getState(); state.subscribeToChat('history');
    let result = await state.loadMessagesForChat('history');
    while (result.hasMore) {
      const oldest = useAppStore.getState().chatMessages.history![0]!;
      result = await state.loadMessagesForChat('history', { before: oldest.date, beforeId: oldest.id });
    }
    expect(useAppStore.getState().chatMessages.history?.map(m => m.id)).toEqual(fake.rows.map(r => r.id));
    state.unsubscribeFromChat('history');
    expect(useAppStore.getState().chatMessages.history).toHaveLength(50);
  });
});
