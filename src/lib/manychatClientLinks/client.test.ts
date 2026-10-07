import { beforeEach, describe, expect, it, vi } from 'vitest';
const { from, items, sync } = vi.hoisted(() => ({ from: vi.fn(), items: vi.fn(), sync: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { from } }));
vi.mock('@/lib/manychatMirror/client', async importOriginal => ({ ...await importOriginal<object>(), readMirrorItems: items, readMirrorSync: sync }));
import { clientHistoryApi, clientRecordId } from './client';
const clientId = '00000000-0000-4000-8000-000000000001';
function query(result: object) {
  const q: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const method of ['select','eq','order','range','or','maybeSingle']) q[method] = vi.fn(()=>q);
  q.then = vi.fn(resolve => Promise.resolve(resolve(result)));
  from.mockReturnValue(q); return q;
}
beforeEach(()=>vi.clearAllMocks());
describe('Client-linked unified history', () => {
  it('validates client identifiers before making queries', () => {
    expect(clientRecordId(clientId)).toBe(clientId);
    expect(()=>clientHistoryApi('x),client_id.neq.all')).toThrow('Invalid client');
    expect(from).not.toHaveBeenCalled();
  });
  it('pages only contacts linked to the requested client in the bound account', async () => {
    const contact = { contact_id:'123' }; const q=query({data:[{contact}],error:null});
    expect(await clientHistoryApi(clientId).listMirrorContacts(60,'نورة')).toEqual([contact]);
    expect(from).toHaveBeenCalledWith('alkhoyool_manychat_client_links');
    expect(q.eq).toHaveBeenCalledWith('client_id',clientId);
    expect(q.eq).toHaveBeenCalledWith('account_id','1569714');
    expect(q.range).toHaveBeenCalledWith(60,119);
    expect(q.or).toHaveBeenCalledWith(expect.stringContaining('display_name.ilike.%نورة%'),{referencedTable:'contact'});
  });
  it('does not load an unlinked conversation after switching clients or removing a link', async () => {
    query({data:null,error:null});
    await expect(clientHistoryApi(clientId).readMirrorItems('123')).rejects.toThrow('not linked');
    expect(items).not.toHaveBeenCalled();
  });
  it('retains source cursors for a linked conversation', async () => {
    const q=query({data:{contact_id:'123'},error:null}); const cursor={sortId:100,partIndex:0,sourceKey:'a'.repeat(64)};
    items.mockResolvedValue({items:[]}); await clientHistoryApi(clientId).readMirrorItems('123',cursor);
    expect(q.eq).toHaveBeenCalledWith('client_id',clientId); expect(items).toHaveBeenCalledWith('123',cursor);
  });
  it('header count is scoped to the client rather than the entire import', async () => {
    query({count:2,error:null}); sync.mockResolvedValue({state:'ready',conversations_discovered:11629,conversations_completed:11629});
    expect(await clientHistoryApi(clientId).readMirrorSync()).toMatchObject({conversations_discovered:2,conversations_completed:2});
  });
});
