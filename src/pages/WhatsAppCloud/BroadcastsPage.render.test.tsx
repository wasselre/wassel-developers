import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudBinding } from '@/lib/isolation/whatsappCloud';
import type { CloudBroadcast } from '@/lib/whatsappCloud/data';

const capability: CloudBinding = {
  application: 'wassel-developers', graphVersion: 'v27.0', inboundEnabled: true, sendingEnabled: true,
  templateSendingEnabled: true, mediaEnabled: true, templateManagementEnabled: true, flowsEnabled: true,
  broadcastsEnabled: true, signupEnabled: false, coexistenceEnabled: false, usageMeteringEnabled: true, walletMetaBillingEnabled: false,
};
const f = vi.hoisted(() => ({
  language: 'en', allowed: true, binding: null as unknown as CloudBinding,
  loadBroadcasts: vi.fn(), loadTags: vi.fn(), loadTemplates: vi.fn(), loadOfficialLines: vi.fn(),
  audienceCount: vi.fn(), saveBroadcast: vi.fn(), estimateBroadcast: vi.fn(), scheduleBroadcast: vi.fn(), cancelBroadcast: vi.fn(), results: vi.fn(),
}));
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: f.language }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_kind: string, key: string) => key === 'broadcasts.send' && f.allowed }));
vi.mock('@/lib/whatsappCloud/client', () => ({ cloudCapability: () => f.binding }));
vi.mock('@/lib/whatsappCloud/data', () => ({
  loadBroadcasts: f.loadBroadcasts, loadTags: f.loadTags, loadTemplates: f.loadTemplates, loadOfficialLines: f.loadOfficialLines,
  audienceCount: f.audienceCount, saveBroadcast: f.saveBroadcast, estimateBroadcast: f.estimateBroadcast, scheduleBroadcast: f.scheduleBroadcast,
  cancelBroadcast: f.cancelBroadcast, broadcastResults: f.results,
  templateBody: () => ({ text: 'Your visit is tomorrow.', params: 0 }),
}));
vi.mock('@/pages/Records/components/DateTimePicker', () => ({ default: ({ onChange }: { onChange: (value: string) => void }) => <button type="button" aria-label="Choose test time" onClick={() => onChange('2026-11-12T10:30')}>Choose time</button> }));

import BroadcastsPage from './BroadcastsPage';

const draft: CloudBroadcast = {
  id: '123e4567-e89b-42d3-a456-426614174000', name: 'Visit reminders', session_name: 'app_official', template_name: 'visit_reminder', template_language: 'en', params: [],
  audience: { include_tags: ['tag-1'], exclude_tags: [], wrote_within_days: null }, status: 'draft', scheduled_at: null, total: 0, version: 1,
  created_at: '2026-11-11T00:00:00Z', finished_at: null, last_error: null,
};
const template = {
  template_id: 'template-1', waba_id: '1444133197851144', name: 'visit_reminder', language: 'en', category: 'MARKETING', status: 'APPROVED', components: [], quality_score: null, rejected_reason: null, synced_at: '2026-11-11T00:00:00Z',
};
let renderer: ReactTestRenderer | null = null;
const text = (node: ReactTestInstance): string => node.children.map((child) => typeof child === 'string' ? child : text(child)).join('');
const button = (view: ReactTestRenderer, label: string) => view.root.find((node) => node.type === 'button' && text(node).includes(label));
const click = async (view: ReactTestRenderer, label: string) => { await act(async () => { button(view, label).props.onClick(); }); };
const mount = async () => {
  await act(async () => { renderer = create(<BroadcastsPage />); await Promise.resolve(); });
  return renderer!;
};
const open = async (view: ReactTestRenderer) => {
  await click(view, 'Open');
  await act(async () => { await vi.advanceTimersByTimeAsync(400); });
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis) });
  f.language = 'en'; f.allowed = true; f.binding = { ...capability };
  f.loadBroadcasts.mockReset().mockResolvedValue([draft]);
  f.loadTags.mockReset().mockResolvedValue([]);
  f.loadTemplates.mockReset().mockResolvedValue([template]);
  f.loadOfficialLines.mockReset().mockResolvedValue([{ session_name: 'app_official', waba_id: '1444133197851144', verified_name: 'Example business' }]);
  f.audienceCount.mockReset().mockResolvedValue({ count: 2, opted_out: 0 });
  f.saveBroadcast.mockReset().mockImplementation(async (value) => ({ ...draft, ...value, version: 2 }));
  f.estimateBroadcast.mockReset().mockResolvedValue({ count: 2, price_sar: 0.25, total_sar: 0.5, currency: 'SAR' });
  f.scheduleBroadcast.mockReset().mockResolvedValue({ ...draft, status: 'scheduled', version: 3 });
  f.cancelBroadcast.mockReset().mockResolvedValue({ ...draft, status: 'cancelled' });
  f.results.mockReset().mockResolvedValue({});
});
afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('broadcast cost review and scheduling', () => {
  it('saves and estimates before an explicit confirmation; route 3 never implies a wallet hold', async () => {
    const view = await mount();
    await open(view);
    await click(view, 'Review cost');
    expect(f.saveBroadcast).toHaveBeenCalledTimes(1);
    expect(f.estimateBroadcast).toHaveBeenCalledWith(draft.id);
    expect(f.scheduleBroadcast).not.toHaveBeenCalled();
    const out = JSON.stringify(view.toJSON());
    expect(text(view.root)).toContain('2 × SAR');
    expect(out).toContain('SAR');
    expect(out).toContain('Route 3: your own card pays Meta directly');
    expect(out).not.toContain('Scheduling opens a wallet hold');
    await click(view, 'Confirm schedule');
    expect(f.scheduleBroadcast).toHaveBeenCalledWith(draft.id, null, 2);
  });

  it('allows card-paid scheduling when the estimate is unavailable', async () => {
    f.estimateBroadcast.mockResolvedValue({ count: 2, price_sar: null, total_sar: null, currency: 'SAR' });
    const view = await mount();
    await open(view);
    await click(view, 'Review cost');
    expect(JSON.stringify(view.toJSON())).toContain('Estimate unavailable');
    expect(button(view, 'Confirm schedule').props.disabled).toBe(false);
    await click(view, 'Confirm schedule');
    expect(f.scheduleBroadcast).toHaveBeenCalledTimes(1);
  });

  it('disables wallet-paid scheduling without a readable price', async () => {
    f.binding = { ...capability, walletMetaBillingEnabled: true };
    f.estimateBroadcast.mockResolvedValue({ count: 2, price_sar: null, total_sar: null, currency: 'SAR' });
    const view = await mount();
    await open(view);
    await click(view, 'Review cost');
    expect(JSON.stringify(view.toJSON())).toContain('Scheduling opens a wallet hold');
    expect(button(view, 'Confirm schedule').props.disabled).toBe(true);
    await click(view, 'Confirm schedule');
    expect(f.scheduleBroadcast).not.toHaveBeenCalled();
  });

  it('uses inline confirmation for stopping a scheduled broadcast', async () => {
    f.loadBroadcasts.mockResolvedValue([{ ...draft, status: 'scheduled' }]);
    const view = await mount();
    await click(view, 'Stop');
    expect(JSON.stringify(view.toJSON())).toContain('Messages already sent stay sent.');
    expect(f.cancelBroadcast).not.toHaveBeenCalled();
    await click(view, 'Confirm');
    expect(f.cancelBroadcast).toHaveBeenCalledWith(draft.id);
  });

  it.each([{ language: 'en', width: 360, text: 'Broadcasts' }, { language: 'ar', width: 390, text: 'الرسائل الجماعية' }])('renders $language at $width px with design-standard controls', ({ language, width, text: expected }) => {
    f.language = language;
    const out = renderToStaticMarkup(<div style={{ width: `${width}px` }}><BroadcastsPage /></div>);
    expect(out).toContain(expected);
    expect(out).toContain(`width:${width}px`);
    expect(out).toContain('min-h-11');
    expect(out).not.toMatch(/<select|datetime-local|fixed inset-0|window\.(?:confirm|alert|prompt)|[٠-٩]/);
  });
});
