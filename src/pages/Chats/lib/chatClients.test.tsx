import { act, create } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: f.rpc } }));

import { chatClientLink, clientLinkState, useChatClientStates, type ChatClientStates } from './chatClients';

const A = '34264462-0ac6-49f4-882c-cd285e238f56';
const B = '9d9663a6-458c-5c6a-a691-1afb00660a82';

describe('chatClientLink', () => {
  it('reads a stored id or a one-item list, and nothing else', () => {
    expect(chatClientLink({ client_link: A })).toBe(A);
    expect(chatClientLink({ client_link: [A] })).toBe(A);
    expect(chatClientLink({ client_link: '' })).toBeNull();
    expect(chatClientLink({})).toBeNull();
  });
});

describe('clientLinkState', () => {
  const known: ChatClientStates = new Map([[A, { waiting: false }]]);
  it('a client in the browser is a client, whatever the server says', () => {
    expect(clientLinkState(B, true, new Map())).toBe('client');
  });
  it('a link the server knows is a client; one it does not know is a deleted client', () => {
    expect(clientLinkState(A, false, known)).toBe('client');
    expect(clientLinkState(B, false, known)).toBe('deleted');
  });
  it('waits for the answer rather than guessing', () => {
    expect(clientLinkState(A, false, null)).toBe('pending');
  });
  it('no link is no client', () => {
    expect(clientLinkState(null, false, known)).toBe('none');
  });
});

describe('useChatClientStates', () => {
  afterEach(() => { f.rpc.mockReset(); });
  const mount = (props: { missing: string[]; ready: boolean; every: boolean }) => {
    const seen: (ChatClientStates | null)[] = [];
    function Probe(p: typeof props) { seen.push(useChatClientStates(p.missing, p.ready, p.every)); return null; }
    let root!: ReturnType<typeof create>;
    act(() => { root = create(<Probe {...props} />); });
    return { seen, update: (next: typeof props) => act(() => { root.update(<Probe {...next} />); }) };
  };

  it('is pending while access loads, and asks nothing', () => {
    const { seen } = mount({ missing: [A], ready: false, every: false });
    expect(seen.at(-1)).toBeNull();
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('asks nothing for someone who reads every client: a missing record is deleted', () => {
    const { seen } = mount({ missing: [A], ready: true, every: true });
    expect(seen.at(-1)?.size).toBe(0);
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('asks once for the missing links and gives live clients with their waiting state', async () => {
    f.rpc.mockResolvedValue({ data: [{ client_id: A, waiting: true }], error: null });
    const { seen } = mount({ missing: [A, B, A], ready: true, every: false });
    expect(seen.at(-1)).toBeNull();
    await act(async () => { await Promise.resolve(); });
    expect(f.rpc).toHaveBeenCalledWith('app_whatsapp_chat_clients', { p_ids: [A, B].sort() });
    const states = seen.at(-1)!;
    expect(states.get(A)).toEqual({ waiting: true });
    expect(states.has(B)).toBe(false);
  });

  it('keeps the last answer while a new link is asked, counting the new one as live', async () => {
    f.rpc.mockResolvedValueOnce({ data: [{ client_id: A, waiting: false }], error: null });
    const view = mount({ missing: [A], ready: true, every: false });
    await act(async () => { await Promise.resolve(); });
    f.rpc.mockReturnValueOnce(new Promise(() => {}));
    view.update({ missing: [A, B], ready: true, every: false });
    const states = view.seen.at(-1)!;
    expect(states.get(A)).toEqual({ waiting: false });
    expect(states.get(B)).toEqual({ waiting: false });
  });

  it('a failed read never calls a client deleted', async () => {
    f.rpc.mockResolvedValue({ data: null, error: { code: '500', message: 'down' } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { seen } = mount({ missing: [A], ready: true, every: false });
    await act(async () => { await Promise.resolve(); });
    expect(seen.at(-1)?.get(A)).toEqual({ waiting: false });
  });
});
