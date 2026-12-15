import { act, create } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: f.rpc } }));

import { askChatClients, useInboxChatClient, type InboxChatClient, chatClientLink, clientLinkState, useChatClientStates, type ChatClientStates } from './chatClients';

const A = '34264462-0ac6-49f4-882c-cd285e238f56';
const B = '9d9663a6-458c-5c6a-a691-1afb00660a82';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('chatClientLink', () => {
  it('reads a stored id or a one-item list, and nothing else', () => {
    expect(chatClientLink({ client_link: A })).toBe(A);
    expect(chatClientLink({ client_link: [A] })).toBe(A);
    expect(chatClientLink({ client_link: '' })).toBeNull();
    expect(chatClientLink({})).toBeNull();
  });
});

describe('clientLinkState', () => {
  const known: ChatClientStates = new Map([[A, { live: true, waiting: false }], [B, { live: false, waiting: false }]]);
  it('a client in the browser is a client, whatever the answer says', () => {
    expect(clientLinkState(B, true, known)).toBe('client');
  });
  it('a live link is a client; a link the server considered and did not find is a deleted client', () => {
    expect(clientLinkState(A, false, known)).toBe('client');
    expect(clientLinkState(B, false, known)).toBe('deleted');
  });
  it('a link nobody asked about is never called deleted', () => {
    expect(clientLinkState('not-an-id', false, known)).toBe('client');
  });
  it('waits for the first answer rather than guessing', () => {
    expect(clientLinkState(A, false, null)).toBe('pending');
  });
  it('no link is no client', () => {
    expect(clientLinkState(null, false, known)).toBe('none');
  });
});

describe('askChatClients', () => {
  afterEach(() => { f.rpc.mockReset(); });
  it('asks in batches of 1000 and gives every asked id an answer (review M1)', async () => {
    const ids = Array.from({ length: 2300 }, (_, n) => id(n));
    f.rpc.mockImplementation(async (_name: string, args: { p_ids: string[] }) => ({ data: args.p_ids.filter((_, n) => n % 2 === 0).map((x) => ({ client_id: x, waiting: false })), error: null }));
    const out = await askChatClients(ids);
    expect(f.rpc.mock.calls.map(([, args]) => (args as { p_ids: string[] }).p_ids.length)).toEqual([1000, 1000, 300]);
    expect(out.size).toBe(2300);
    expect(out.get(id(0))).toEqual({ live: true, waiting: false });
    expect(out.get(id(1))).toEqual({ live: false, waiting: false });
  });
});

describe('useChatClientStates', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { f.rpc.mockReset(); vi.useRealTimers(); vi.restoreAllMocks(); });
  type Props = { missing: string[]; ready: boolean; every: boolean; fresh?: string };
  const mount = (props: Props) => {
    const seen: (ChatClientStates | null)[] = [];
    function Probe(p: Props) { seen.push(useChatClientStates(p.missing, p.ready, p.every, p.fresh)); return null; }
    let root!: ReturnType<typeof create>;
    act(() => { root = create(<Probe {...props} />); });
    return { seen, update: (next: Props) => act(() => { root.update(<Probe {...next} />); }) };
  };
  const settle = async (ms = 500) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

  it('is pending while access loads, and asks nothing', () => {
    const { seen } = mount({ missing: [A], ready: false, every: false });
    expect(seen.at(-1)).toBeNull();
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('asks nothing for someone who reads every client: a missing record is a deleted client', () => {
    const { seen } = mount({ missing: [A], ready: true, every: true });
    expect(seen.at(-1)?.get(A)).toEqual({ live: false, waiting: false });
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('asks once for the missing links and gives live clients with their waiting state', async () => {
    f.rpc.mockResolvedValue({ data: [{ client_id: A, waiting: true }], error: null });
    const { seen } = mount({ missing: [A, B, A], ready: true, every: false });
    expect(seen.at(-1)).toBeNull();
    await settle();
    expect(f.rpc).toHaveBeenCalledTimes(1);
    expect(f.rpc).toHaveBeenCalledWith('app_whatsapp_chat_clients', { p_ids: [A, B].sort() });
    expect(seen.at(-1)!.get(A)).toEqual({ live: true, waiting: true });
    expect(seen.at(-1)!.get(B)).toEqual({ live: false, waiting: false });
  });

  it('asks again when one of those chats changes, so a reply moves the chat out of Waiting (review BW-2)', async () => {
    f.rpc.mockResolvedValueOnce({ data: [{ client_id: A, waiting: true }], error: null });
    const view = mount({ missing: [A], ready: true, every: false, fresh: 't1' });
    await settle();
    f.rpc.mockResolvedValueOnce({ data: [{ client_id: A, waiting: false }], error: null });
    view.update({ missing: [A], ready: true, every: false, fresh: 't2' });
    expect(view.seen.at(-1)!.get(A)).toEqual({ live: true, waiting: true });
    await settle();
    expect(f.rpc).toHaveBeenCalledTimes(2);
    expect(view.seen.at(-1)!.get(A)).toEqual({ live: true, waiting: false });
  });

  it('asks once more a few seconds after a change, since the follow-up moves after the chat is saved', async () => {
    f.rpc.mockResolvedValueOnce({ data: [{ client_id: A, waiting: false }], error: null });
    const view = mount({ missing: [A], ready: true, every: false, fresh: 't1' });
    await settle();
    f.rpc.mockResolvedValueOnce({ data: [{ client_id: A, waiting: false }], error: null });
    f.rpc.mockResolvedValueOnce({ data: [{ client_id: A, waiting: true }], error: null });
    view.update({ missing: [A], ready: true, every: false, fresh: 't2' });
    await settle();
    expect(view.seen.at(-1)!.get(A)).toEqual({ live: true, waiting: false });
    await settle(4000);
    expect(f.rpc).toHaveBeenCalledTimes(3);
    expect(view.seen.at(-1)!.get(A)).toEqual({ live: true, waiting: true });
  });

  it('a link that appears after the list settled counts as live while it is asked, never as loading (review BW-4)', async () => {
    const view = mount({ missing: [], ready: true, every: false });
    await settle();
    f.rpc.mockReturnValueOnce(new Promise(() => {}));
    view.update({ missing: [B], ready: true, every: false });
    expect(view.seen.at(-1)!.get(B)).toEqual({ live: true, waiting: false });
  });

  it('gives up waiting after a while: the list shows its chats with every client live', async () => {
    f.rpc.mockReturnValue(new Promise(() => {}));
    const { seen } = mount({ missing: [A], ready: true, every: false });
    await settle(9000);
    expect(seen.at(-1)!.get(A)).toEqual({ live: true, waiting: false });
  });

  it('a failed read never calls a client deleted, and is tried once more', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    f.rpc.mockResolvedValueOnce({ data: null, error: { code: '500', message: 'down' } });
    const { seen } = mount({ missing: [A], ready: true, every: false });
    await settle();
    expect(seen.at(-1)!.get(A)).toEqual({ live: true, waiting: false });
    f.rpc.mockResolvedValueOnce({ data: [{ client_id: A, waiting: true }], error: null });
    await settle(5000);
    await settle();
    expect(f.rpc).toHaveBeenCalledTimes(2);
    expect(seen.at(-1)!.get(A)).toEqual({ live: true, waiting: true });
  });
});

describe('useInboxChatClient', () => {
  afterEach(() => { f.rpc.mockReset(); vi.restoreAllMocks(); });
  const mount = (id: string | null) => {
    const seen: InboxChatClient[] = [];
    function Probe() { seen.push(useInboxChatClient(id)); return null; }
    act(() => { create(<Probe />); });
    return seen;
  };
  it('asks nothing without a linked id', () => {
    expect(mount(null).at(-1)).toEqual({ status: 'none' });
    expect(f.rpc).not.toHaveBeenCalled();
  });
  it('gives the linked client\'s name, and nothing else', async () => {
    f.rpc.mockResolvedValue({ data: [{ client_id: A, client_name: 'Noura' }], error: null });
    const seen = mount(A);
    expect(seen.at(-1)).toEqual({ status: 'loading' });
    await act(async () => { await Promise.resolve(); });
    expect(f.rpc).toHaveBeenCalledWith('app_whatsapp_chat_client', { p_client: A });
    expect(seen.at(-1)).toEqual({ status: 'found', name: 'Noura' });
  });
  it('no row is no client the person may see', async () => {
    f.rpc.mockResolvedValue({ data: [], error: null });
    const seen = mount(A);
    await act(async () => { await Promise.resolve(); });
    expect(seen.at(-1)).toEqual({ status: 'none' });
  });
  it('a failed read is tried once more, then keeps the chat linked, never offering to add the customer again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    f.rpc.mockResolvedValue({ data: null, error: { code: '500', message: 'down' } });
    vi.useFakeTimers();
    try {
      const seen = mount(A);
      await act(async () => { await vi.advanceTimersByTimeAsync(3500); });
      expect(f.rpc).toHaveBeenCalledTimes(2);
      expect(seen.at(-1)).toEqual({ status: 'failed' });
    } finally { vi.useRealTimers(); }
  });
});
