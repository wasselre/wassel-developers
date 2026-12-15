import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudFlow } from '@/lib/whatsappCloud/data';

const f = vi.hoisted(() => ({
  language: 'en', manage: true,
  loadFlows: vi.fn(), loadFlowStats: vi.fn(), loadOfficialLines: vi.fn(), publishFlow: vi.fn(), setFlowStatus: vi.fn(), deleteFlow: vi.fn(),
}));
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: f.language }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_kind: string, key: string) => key === 'automations.manage' && f.manage }));
vi.mock('@/lib/whatsappCloud/client', () => ({ cloudCapability: () => ({ flowsEnabled: true }) }));
vi.mock('@/lib/whatsappCloud/data', () => ({
  loadFlows: f.loadFlows, loadFlowStats: f.loadFlowStats, loadOfficialLines: f.loadOfficialLines, publishFlow: f.publishFlow,
  setFlowStatus: f.setFlowStatus, deleteFlow: f.deleteFlow, loadTags: vi.fn().mockResolvedValue([]), loadTemplates: vi.fn().mockResolvedValue([]), saveFlow: vi.fn(),
}));

import FlowsPage, { flowProblemCount, isEmptyDraft } from './FlowsPage';
import { triggerSentence } from './labels';

const base = { sessions: [], published_version: null, published_at: null, position: 0, version: 2, updated_at: '2026-12-10T09:00:00Z' };
const menu: CloudFlow = {
  ...base, id: 'f1', name_ar: 'قائمة الترحيب', name_en: 'Welcome menu', status: 'active', sessions: ['line_a'],
  published_version: 2, published_at: '2026-12-01T09:00:00Z',
  triggers: [{ type: 'keyword', keywords: ['menu', 'price'], match: 'contains' }],
  graph: { version: 1, start: 'a', nodes: [{ id: 'a', type: 'text', text: 'Hello', next: null }] },
};
const paused: CloudFlow = { ...menu, id: 'f2', name_en: 'Old offer', name_ar: 'عرض قديم', status: 'paused', sessions: [] };
const half: CloudFlow = { ...base, id: 'f3', name_ar: 'نصف مسار', name_en: 'Half done', status: 'draft', triggers: [], graph: { version: 1, start: 'a', nodes: [{ id: 'a', type: 'text', text: '', next: null }] } };
const empty = (id: string): CloudFlow => ({ ...base, id, name_ar: 'مسار جديد', name_en: 'New flow', status: 'draft', triggers: [], graph: { version: 1, start: null, nodes: [] } } as unknown as CloudFlow);

let renderer: ReactTestRenderer | null = null;
const text = (node: ReactTestInstance): string => node.children.map((child) => typeof child === 'string' ? child : text(child)).join('');
const mount = async () => {
  await act(async () => { renderer = create(<FlowsPage />); await Promise.resolve(); await Promise.resolve(); });
  return renderer!;
};
const switches = (view: ReactTestRenderer) => view.root.findAll((n) => n.type === 'button' && n.props.role === 'switch');

beforeEach(() => {
  vi.stubGlobal('window', { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis), matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  f.language = 'en'; f.manage = true;
  f.loadFlows.mockReset().mockResolvedValue([menu, paused, half, empty('e1'), empty('e2')]);
  f.loadFlowStats.mockReset().mockResolvedValue({ f1: { started: 5, live: 0, done: 2, handed_off: 0, failed: 3, last_error: null } });
  f.loadOfficialLines.mockReset().mockResolvedValue([{ session_name: 'line_a', verified_name: 'Sales line' }]);
  f.publishFlow.mockReset().mockResolvedValue({ status: 'active' });
  f.setFlowStatus.mockReset().mockResolvedValue({ status: 'paused' });
  f.deleteFlow.mockReset().mockResolvedValue(undefined);
});
afterEach(() => { act(() => renderer?.unmount()); renderer = null; vi.unstubAllGlobals(); });

describe('flow helpers', () => {
  it('tells an empty draft from a flow with work in it', () => {
    expect(isEmptyDraft(empty('e1'))).toBe(true);
    expect(isEmptyDraft(half)).toBe(false);
    expect(isEmptyDraft(menu)).toBe(false);
  });
  it('counts what blocks switching on', () => {
    expect(flowProblemCount(menu)).toBe(0);
    expect(flowProblemCount(half)).toBeGreaterThan(0);
  });
  it('says each trigger in plain words, in both languages', () => {
    expect(triggerSentence({ type: 'keyword', keywords: ['menu', 'price'], match: 'contains' }, false)).toBe('A message with "menu" or "price"');
    expect(triggerSentence({ type: 'keyword', keywords: ['a', 'b', 'c', 'd'], match: 'exact' }, true)).toBe('رسالة هي «a» أو «b» أو «c» و1 غيرها تماماً');
    expect(triggerSentence({ type: 'first_message' }, true)).toBe('أول رسالة من العميل');
    expect(triggerSentence({ type: 'ad', adIds: [] }, false)).toBe('A customer coming from any ad');
    expect(triggerSentence({ type: 'any_message', cooldownHours: 24 }, false)).toBe('Any message no other flow takes (once every 24 h)');
  });
});

describe('FlowsPage cards', () => {
  it('shows each flow as a card and groups the empty drafts', async () => {
    const view = await mount();
    const all = text(view.root);
    expect(all).toContain('Welcome menu');
    expect(all).toContain('A message with "menu" or "price"');
    expect(all).toContain('Sales line');
    expect(all).toContain('5 started');
    expect(all).toContain('Empty drafts');
    expect(all).toContain('(2)');
    const cards = view.root.findAll((n) => n.type === 'li' && typeof n.props.className === 'string' && n.props.className.includes('rounded-2xl'));
    expect(cards).toHaveLength(3);
  });

  it('says on the card how many marketing messages a flow did not send, and why; nothing when none', async () => {
    let view = await mount();
    expect(text(view.root)).not.toContain('marketing');
    act(() => renderer?.unmount());
    f.loadFlowStats.mockResolvedValue({ f1: { started: 5, live: 0, done: 2, handed_off: 0, failed: 3, last_error: null, marketing_skipped: 5, consent_skipped: 1, off_skipped: 2, stop_skipped: 1 } });
    view = await mount();
    expect(text(view.root)).toContain('Marketing not sent: no recorded consent 1 · marketing off in WhatsApp 2 · asked to stop 1 · other reasons 1');
    act(() => renderer?.unmount());
    f.language = 'ar';
    view = await mount();
    expect(text(view.root)).toContain('رسائل تسويقية لم تُرسل: بلا موافقة مسجّلة 1 · التسويق موقوف في واتساب 2 · طلبوا الإيقاف 1 · أسباب أخرى 1');
    act(() => renderer?.unmount());
    // A skip counted before the reason was kept is not guessed at; one reason alone shows alone.
    f.loadFlowStats.mockResolvedValue({ f1: { started: 5, live: 0, done: 2, handed_off: 0, failed: 3, last_error: null, marketing_skipped: 2 } });
    view = await mount();
    expect(text(view.root)).toContain('رسائل تسويقية لم تُرسل: أسباب أخرى 2');
    expect(text(view.root)).not.toContain('موافقة');
  });

  it('switches a flow off and on from its card, and blocks a flow with problems', async () => {
    const view = await mount();
    const [on, off, blocked] = switches(view);
    expect(on!.props['aria-checked']).toBe(true);
    expect(blocked!.props.disabled).toBe(true);
    expect(text(view.root)).toContain('Can\'t switch on yet');
    await act(async () => { on!.props.onClick(); await Promise.resolve(); });
    expect(f.setFlowStatus).toHaveBeenCalledWith('f1', 'paused');
    await act(async () => { off!.props.onClick(); await Promise.resolve(); });
    expect(f.publishFlow).toHaveBeenCalledWith('f2', 2);
  });

  it('shows a read-only list to someone who cannot manage flows', async () => {
    f.manage = false;
    const view = await mount();
    expect(switches(view).every((s) => s.props.disabled)).toBe(true);
    expect(view.root.findAll((n) => n.type === 'button' && text(n) === 'Edit')).toHaveLength(0);
  });

  it('reads in Arabic', async () => {
    f.language = 'ar';
    const view = await mount();
    const all = text(view.root);
    expect(all).toContain('قائمة الترحيب');
    expect(all).toContain('مسودات فارغة');
    expect(all).toContain('يرد على العملاء');
  });
});
