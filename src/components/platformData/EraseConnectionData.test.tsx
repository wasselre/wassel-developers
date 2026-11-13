import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ allowed: true, served: true, modal: null as null | { open: boolean; onConfirm: () => void } }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_kind: string, key: string) => key === 'marketing.connections_erase' && state.allowed }));
vi.mock('@/lib/services', () => ({ serviceOn: (path: string) => path === '/api/connect/erase' && state.served }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'fixture-jwt' } } }) } } }));
vi.mock('@/components/ui/ConfirmModal', () => ({ default: (props: { open: boolean; onConfirm: () => void }) => { state.modal = props; return null; } }));
import EraseConnectionData from './EraseConnectionData';

const connection = { id: '00000000-0000-4000-8000-000000000011', display_name: 'Fixture Page' };

async function render(onErased = vi.fn()) {
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<EraseConnectionData connection={connection} ar={false} onErased={onErased} />); });
  return renderer;
}

describe('EraseConnectionData', () => {
  it('is hidden without the permission or while the service is off', async () => {
    state.allowed = false; state.served = true;
    expect((await render()).toJSON()).toBeNull();
    state.allowed = true; state.served = false;
    expect((await render()).toJSON()).toBeNull();
  });

  it('asks first, then erases and hands back the confirmation code', async () => {
    state.allowed = true; state.served = true;
    const fetcher = vi.fn(async () => Response.json({ erased: true, confirmation_code: '0123456789abcdef0123' }));
    vi.stubGlobal('fetch', fetcher);
    const onErased = vi.fn();
    const renderer = await render(onErased);
    const button = renderer.root.find(node => node.type === 'button');
    expect(fetcher).not.toHaveBeenCalled();
    await act(async () => { button.props.onClick(); });
    expect(state.modal?.open).toBe(true);
    await act(async () => { state.modal!.onConfirm(); });
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/connect/erase');
    expect(JSON.parse(String(init.body))).toEqual({ id: connection.id });
    expect(onErased).toHaveBeenCalledWith('0123456789abcdef0123');
    vi.unstubAllGlobals();
  });
});
