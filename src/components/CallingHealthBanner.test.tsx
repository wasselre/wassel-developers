import { act, create } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallingHealthRow } from './CallingHealthBanner';

const state = vi.hoisted(() => ({ allowed: true, service: true, read: vi.fn(), rows: [] as CallingHealthRow[] }));
vi.mock('@/stores/appStore', () => ({ useAppStore: <T,>(selector: (state: { language: string }) => T) => selector({ language: 'en' }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => state.allowed }));
vi.mock('@/lib/services', () => ({ serviceOn: () => state.service }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: (...args: unknown[]) => state.read(...args) } }));
vi.mock('@/lib/whatsappLine/usePolled', () => ({ usePolled: (read: () => Promise<CallingHealthRow[]>, _empty: CallingHealthRow[], enabled: boolean) => {
  if (enabled) void read();
  return [enabled ? state.rows : [], vi.fn()];
} }));
import CallingHealthBanner from './CallingHealthBanner';

const problem: CallingHealthRow = { connection_id: 'calling:one', provider: 'hatif', status: 'failed', health_status: 'error', silent: false, needs_credentials: true, last_error: 'wrong_credentials', provider_auth_failures: 3, silent_hours_alert: 8, call_processing_failures: 0 };
async function render() {
  let renderer: ReturnType<typeof create> | null = null;
  await act(async () => { renderer = create(<MemoryRouter><CallingHealthBanner /></MemoryRouter>); });
  return renderer!;
}

beforeEach(() => { state.allowed = true; state.service = true; state.rows = [problem]; state.read = vi.fn(async () => ({ data: state.rows, error: null })); });

describe('Calling health banner', () => {
  it('reads and explains provider authentication health to connection managers', async () => {
    const renderer = await render();
    expect(state.read).toHaveBeenCalledWith('app_telephony_health');
    expect(JSON.stringify(renderer.toJSON())).toContain('rejected the connection keys 3 times');
    expect(JSON.stringify(renderer.toJSON())).toContain('/settings/calling');
  });
  it('does not read for a role without calls.connection_manage', async () => {
    state.allowed = false;
    const renderer = await render();
    expect(state.read).not.toHaveBeenCalled(); expect(renderer.toJSON()).toBeNull();
  });
  it('does not read while the telephony service is off', async () => {
    state.service = false;
    const renderer = await render();
    expect(state.read).not.toHaveBeenCalled(); expect(renderer.toJSON()).toBeNull();
  });
  it('distinguishes a failed provider check from working-hours silence', async () => {
    state.rows = [{ ...problem, needs_credentials: false, last_error: 'provider_unavailable', provider_auth_failures: 0 }];
    expect(JSON.stringify((await render()).toJSON())).toContain('The provider check failed');
  });
  it('explains repeated call-processing failures with the same shared wording', async () => {
    const { callingHealthText } = await import('@/pages/Settings/Calling/health');
    state.rows = [{ ...problem, needs_credentials: false, last_error: null, call_processing_failures: 2 }];
    const text = callingHealthText(state.rows[0]!, false);
    expect(text).toContain('Automatic retries continue');
    expect(JSON.stringify((await render()).toJSON())).toContain(text);
  });
  it('says when call processing has parked after ten failed attempts', async () => {
    const { callingHealthText } = await import('@/pages/Settings/Calling/health');
    state.rows = [{ ...problem, needs_credentials: false, last_error: 'Call processing retries stopped after 10 attempts', call_processing_failures: 1, call_processing_parked: 1 }];
    const text = callingHealthText(state.rows[0]!, false);
    expect(text).toContain('Automatic retries stopped after 10 attempts');
    expect(text).not.toContain('Automatic retries continue');
    expect(callingHealthText(state.rows[0]!, true)).toContain('توقفت إعادة المحاولة تلقائياً بعد 10 محاولات');
    expect(JSON.stringify((await render()).toJSON())).toContain(text);
  });
  it('stays hidden for healthy connections and explains working-hours silence', async () => {
    state.rows = [{ ...problem, health_status: 'ok', needs_credentials: false }];
    expect((await render()).toJSON()).toBeNull();
    state.rows = [{ ...problem, health_status: 'stale', needs_credentials: false, silent: true }];
    expect(JSON.stringify((await render()).toJSON())).toContain('8 working hours');
  });
});
