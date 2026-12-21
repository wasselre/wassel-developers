import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ allowed: true, served: true }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_kind: string, key: string) => key === 'marketing.connections_erase' && state.allowed }));
vi.mock('@/lib/services', () => ({ serviceOn: (path: string) => path === '/api/connect/erase' && state.served }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'fixture-jwt' } } }) } } }));
vi.mock('@/stores/appStore', () => ({ useAppStore: (select: (value: { language: string }) => unknown) => select({ language: 'en' }) }));
// The confirmation's red button is the pop-up's own main action (Saad, 21 Dec 2026): the stand-in draws it, with its
// reason, as the real Overlay does.
vi.mock('@/components/ui/standard/Overlay', () => ({
  Overlay: ({ open, children, primary }: {
    open: boolean;
    children: React.ReactNode;
    primary?: { label: string; disabledReason?: string; onClick: () => unknown };
  }) => open ? (
    <div>
      {children}
      {primary && <button onClick={() => primary.onClick()}>{primary.label}</button>}
      {primary?.disabledReason && <p>{primary.disabledReason}</p>}
    </div>
  ) : null,
}));
import EraseConnectionData, { EraseConnectionNotice, eraseGoneText } from './EraseConnectionData';

const connection = { id: '00000000-0000-4000-8000-000000000011', display_name: 'Fixture Page' };
type Node = { children: Array<Node | string> | null };
const textOf = (node: Node | Node[] | string | null): string => node === null ? '' : typeof node === 'string' ? node
  : Array.isArray(node) ? node.map(textOf).join('') : (node.children ?? []).map(textOf).join('');

async function render(overrides: Partial<Parameters<typeof EraseConnectionData>[0]> = {}) {
  const onErased = vi.fn();
  const onGone = vi.fn();
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<EraseConnectionData connection={connection} accountsUnder={[{ display_name: 'Fixture Instagram' }]} ar={false} onErased={onErased} onGone={onGone} {...overrides} />);
  });
  return { renderer, onErased, onGone };
}

const buttonNamed = (renderer: ReactTestRenderer, label: string) => renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes(label))[0]!;

async function openAndType(renderer: ReactTestRenderer, typed: string) {
  await act(async () => { buttonNamed(renderer, 'Delete stored data').props.onClick({ preventDefault() {} }); });
  const input = renderer.root.find(node => node.type === 'input');
  await act(async () => { input.props.onChange({ target: { value: typed } }); });
}

beforeEach(() => { vi.stubGlobal('window', globalThis); });
afterEach(() => { vi.unstubAllGlobals(); state.allowed = true; state.served = true; });

describe('EraseConnectionData', () => {
  it('is hidden without the permission or while the service is off', async () => {
    state.allowed = false;
    expect((await render()).renderer.toJSON()).toBeNull();
    state.allowed = true; state.served = false;
    expect((await render()).renderer.toJSON()).toBeNull();
  });

  it('shows why it cannot be used while disabled', async () => {
    const { renderer } = await render({ disabled: true, disabledReason: 'Wait for the disconnect to finish.' });
    expect(textOf(renderer.toJSON() as unknown as Node)).toContain('Wait for the disconnect to finish.');
  });

  it('names what goes, and keeps the red button closed until the account name is typed', async () => {
    const fetcher = vi.fn(async () => Response.json({ erased: true, confirmation_code: '0123456789abcdef0123' }));
    vi.stubGlobal('fetch', fetcher);
    const { renderer, onErased } = await render();
    await openAndType(renderer, 'Fixture');
    const all = textOf(renderer.toJSON() as unknown as Node);
    expect(all).toContain('Deleted with it: Fixture Instagram.');
    expect(all).toContain('Publishing and ads from this account stop.');
    expect(all).toContain('Type “Fixture Page” exactly to continue.');
    await act(async () => { await buttonNamed(renderer, 'Delete data').props.onClick({ preventDefault() {} }); });
    expect(fetcher).not.toHaveBeenCalled();

    const input = renderer.root.find(node => node.type === 'input');
    await act(async () => { input.props.onChange({ target: { value: 'Fixture Page' } }); });
    await act(async () => { await buttonNamed(renderer, 'Delete data').props.onClick({ preventDefault() {} }); });
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/connect/erase');
    expect(JSON.parse(String(init.body))).toEqual({ id: connection.id });
    expect(onErased).toHaveBeenCalledWith('0123456789abcdef0123');
  });

  it('treats an account already gone as done, and keeps refusals in the dialog in plain words', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'gone' }, { status: 404 })));
    const gone = await render();
    await openAndType(gone.renderer, 'Fixture Page');
    await act(async () => { await buttonNamed(gone.renderer, 'Delete data').props.onClick({ preventDefault() {} }); });
    expect(gone.onGone).toHaveBeenCalled();

    for (const [response, words] of [
      [Response.json({ error: 'no' }, { status: 403 }), 'Roles settings'],
      [Response.json({ reason: 'running_campaigns', campaigns: ['camp-a'] }, { status: 409 }), 'still running or not yet settled: camp-a'],
      [Response.json({ error: 'boom' }, { status: 503 }), 'Nothing is confirmed deleted yet'],
    ] as const) {
      vi.stubGlobal('fetch', vi.fn(async () => response));
      const refused = await render();
      await openAndType(refused.renderer, 'Fixture Page');
      await act(async () => { await buttonNamed(refused.renderer, 'Delete data').props.onClick({ preventDefault() {} }); });
      expect(textOf(refused.renderer.toJSON() as unknown as Node)).toContain(words);
      expect(refused.onErased).not.toHaveBeenCalled();
    }
    expect(eraseGoneText(false)).toContain('may already have been deleted');
  });

  it('keeps the code on screen in a status message, grouped, with a copy button', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    vi.stubGlobal('window', globalThis);
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<EraseConnectionNotice code="0123456789abcdef0123" ar={false} onClose={vi.fn()} />); });
    expect((renderer.toJSON() as unknown as { props: { role?: string } }).props.role).toBe('status');
    expect(textOf(renderer.toJSON() as unknown as Node)).toContain('0123 4567 89ab cdef 0123');
    await act(async () => { buttonNamed(renderer, 'Copy code').props.onClick({ preventDefault() {} }); });
    expect(writeText).toHaveBeenCalledWith('0123456789abcdef0123');
    expect(textOf(renderer.toJSON() as unknown as Node)).toContain('Code copied');
  });

  it('takes focus after the closing dialog has returned focus to its opener (UI-1)', async () => {
    vi.useFakeTimers();
    const focus = vi.fn();
    const scrollIntoView = vi.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<EraseConnectionNotice code="0123456789abcdef0123" name="Shop page" ar={false} onClose={vi.fn()} />,
        { createNodeMock: element => element.type === 'div' ? { focus, scrollIntoView } : null });
    });
    expect(focus).not.toHaveBeenCalled();
    await act(async () => { vi.runAllTimers(); });
    expect(focus).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    expect(JSON.stringify(renderer.toJSON())).toContain('Shop page');
    await act(async () => { renderer.unmount(); });
    vi.useRealTimers();
  });
});
