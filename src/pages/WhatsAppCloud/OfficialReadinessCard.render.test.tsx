import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Readiness } from '@/lib/whatsappCloud/readiness';

const f = vi.hoisted(() => ({ language: 'en' }));
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: f.language }) }));
vi.mock('@/lib/whatsappCloud/client', () => ({ loadOfficialReadiness: vi.fn() }));

import OfficialReadinessCard from './OfficialReadinessCard';

const waiting: Readiness = {
  checked_at: '2026-11-16T09:00:00.000Z', ready_to_switch_on: false, signup_on: false,
  items: [
    { key: 'secrets', state: 'missing', missing: ['APP_WHATSAPP_LINE_SERVICE_KEY'] },
    { key: 'settings', state: 'ready', missing: [] },
    { key: 'exchange', state: 'waiting', detail: { needs_settings: true } },
    { key: 'webhook', state: 'ready', detail: { verify_answers: true, inbound_on: true, callback_fits: true } },
    { key: 'migrations', state: 'ready', detail: { files: [{ file: 'a', applied: true }, { file: 'b', applied: true }] } },
    { key: 'switches', state: 'waiting', detail: { signup: false } },
  ],
};

let renderer: ReactTestRenderer | null = null;
const text = (node: import('react-test-renderer').ReactTestInstance): string => node.children.map((child) => typeof child === 'string' ? child : text(child)).join('');
async function mount(load: () => Promise<Readiness>, ar = false) {
  await act(async () => { renderer = create(<OfficialReadinessCard ar={ar} load={load} />); await Promise.resolve(); });
  return renderer!;
}
beforeEach(() => { vi.stubGlobal('window', { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis), matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }); });
afterEach(async () => { await act(async () => renderer?.unmount()); renderer = null; vi.unstubAllGlobals(); });

describe('official sign-up readiness card', () => {
  it('counts what remains and names the missing setting, never a value', async () => {
    const view = await mount(async () => waiting);
    // What remains stays visible; the list of checks opens on demand (one compact row, P13.S7.3).
    expect(text(view.root)).toContain('1 item remains before sign-up can be switched on.');
    expect(text(view.root)).not.toContain('APP_WHATSAPP_LINE_SERVICE_KEY');
    const toggle = view.root.findAllByType('button').find((node) => text(node).includes('The checks'))!;
    expect(toggle.props['aria-expanded']).toBe(false);
    await act(async () => { toggle.props.onClick(); });
    const words = text(view.root);
    expect(words).toContain('Check again');
    expect(words).toContain('APP_WHATSAPP_LINE_SERVICE_KEY');
    expect(words).toContain('Waiting: it can be checked once the settings above are entered.');
    expect(words).toContain('in the site hosting settings (Vercel)');
    expect(words).not.toMatch(/this deployment/i);
    expect(view.root.findAllByProps({ 'aria-label': 'Copy the setting name APP_WHATSAPP_LINE_SERVICE_KEY' }).filter((node) => node.type === 'button')).toHaveLength(1);
    expect(words).toContain('Off. It is switched on last');
    expect(view.root.findAllByType('select')).toHaveLength(0);
  });

  it('says it is ready in Arabic when only the switch is left', async () => {
    const ready: Readiness = { ...waiting, ready_to_switch_on: true, items: waiting.items.map((item) => item.key === 'switches' ? item : { ...item, state: 'ready', missing: [] }) };
    const view = await mount(async () => ready, true);
    expect(text(view.root)).toContain('كل شيء جاهز. يمكن تفعيل التسجيل بعد موافقة ميتا.');
  });

  it('shows the failure in place with a retry, then the result', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('HTTP 503')).mockResolvedValueOnce(waiting);
    const view = await mount(load);
    expect(text(view.root)).toContain('The check could not run. Nothing was changed. Try again.');
    const retry = view.root.findAllByType('button').find((node) => text(node).includes('Try again'));
    await act(async () => { retry!.props.onClick(); await Promise.resolve(); await Promise.resolve(); });
    expect(text(view.root)).toContain('1 item remains');
  });
});
