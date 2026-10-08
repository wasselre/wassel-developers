import { beforeEach, describe, expect, it, vi } from 'vitest';
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));
import { clientHistory } from './client';
const clientId = '00000000-0000-4000-8000-000000000001';
const item = (sort: number) => ({ contact_id: '123', channel: 'whatsapp', source_key: sort.toString(16).padStart(64, '0'), item_kind: 'message', direction: 'in', sort_id: sort, part_index: 0, occurred_at: '2026-10-08T10:00:00Z', text_content: 'hi', payload: {} });
beforeEach(() => vi.clearAllMocks());
describe('Client ManyChat history', () => {
  it('validates identifiers before calling the database', async () => {
    await expect(clientHistory.contacts('x),client_id.neq.all')).rejects.toThrow('Invalid client');
    await expect(clientHistory.items(clientId, '12;3')).rejects.toThrow('Invalid contact');
    await expect(clientHistory.items(clientId, '123', { sortId: 1, partIndex: 0, sourceKey: 'not-a-key' })).rejects.toThrow('Invalid history cursor');
    expect(rpc).not.toHaveBeenCalled();
  });
  it('lists the conversations linked to the client', async () => {
    rpc.mockResolvedValue({ data: [{ contact_id: '123' }], error: null });
    expect(await clientHistory.contacts(clientId)).toEqual([{ contact_id: '123' }]);
    expect(rpc).toHaveBeenCalledWith('alkhoyool_manychat_client_contacts', { p_client: clientId });
  });
  it('reports a denied or failed read as unavailable', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'not_authorized' } });
    await expect(clientHistory.contacts(clientId)).rejects.toThrow('unavailable');
  });
  it('pages 60 items and returns the next cursor only when more exist', async () => {
    rpc.mockResolvedValue({ data: Array.from({ length: 61 }, (_, i) => item(200 - i)), error: null });
    const page = await clientHistory.items(clientId, '123');
    expect(page.items).toHaveLength(60);
    expect(page.next).toEqual({ sortId: 141, partIndex: 0, sourceKey: item(141).source_key });
    expect(rpc).toHaveBeenCalledWith('alkhoyool_manychat_client_items', { p_client: clientId, p_contact: '123' });
    rpc.mockResolvedValue({ data: [item(5)], error: null });
    const older = await clientHistory.items(clientId, '123', page.next);
    expect(older.next).toBeUndefined();
    expect(rpc).toHaveBeenLastCalledWith('alkhoyool_manychat_client_items', { p_client: clientId, p_contact: '123', p_sort: 141, p_part: 0, p_key: item(141).source_key });
  });
});
