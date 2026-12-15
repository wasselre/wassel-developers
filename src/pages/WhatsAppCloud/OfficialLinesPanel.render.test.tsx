import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudLineDraft } from '@/lib/whatsappCloud/client';

const f = vi.hoisted(() => ({
  language: 'en', manage: true, assign: false, profile: false, lines: [] as CloudLineDraft[], load: vi.fn(), save: vi.fn(), check: vi.fn(), pairing: vi.fn(),
}));
vi.mock('@/stores/appStore', () => ({ useAppStore: Object.assign((selector: (state: { language: string }) => unknown) => selector({ language: f.language }), { getState: () => ({ loadWhatsAppNumbers: vi.fn(async () => undefined) }) }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_kind: string, key: string) => key === 'whatsapp.lines.profile' ? f.profile : key === 'connections.manage' ? f.manage : key === 'lines.assign' ? f.assign : key === 'whatsapp.official.connect' }));
vi.mock('@/lib/whatsappCloud/client', () => ({
  cloudCapability: () => ({ inboundEnabled: true, sendingEnabled: true, signupEnabled: false, businessProfileEnabled: true }),
  loadCloudLines: f.load, saveCloudLine: f.save, checkCloudLine: f.check,
}));
vi.mock('@/lib/whatsappSetup/client', () => ({ setWhatsAppPairing: f.pairing }));
vi.mock('@/lib/whatsappSetup/config', () => ({ normalizeWhatsAppPhone: (value: string) => value, validOwnSession: () => true }));
vi.mock('./OfficialSignupButton', () => ({ default: () => <div data-testid="official-signup-slot">Official sign-up control</div> }));
vi.mock('./OfficialReadinessCard', () => ({ default: () => <div data-testid="official-readiness-slot">Readiness</div> }));
vi.mock('./BusinessProfileCard', () => ({ default: () => <div data-testid="business-profile-slot" /> }));
// The owner picker saves through its own RPC (tested with the gateway lines); here it is the card's side of its callbacks.
vi.mock('@/pages/Settings/components/WhatsAppLineOwner', () => ({ LineOwnerPicker: () => <div data-testid="owner-picker-slot" /> }));

import OfficialLinesPanel from './OfficialLinesPanel';
import { LineOwnerPicker } from '@/pages/Settings/components/WhatsAppLineOwner';
import { TextField } from '@/components/ui/standard/Field';

const line: CloudLineDraft = {
  session_name: 'app_official_aaaaaaaaaaaa', expected_phone: '+15551945085', purpose: 'sales', label_ar: 'الخط الرسمي', label_en: 'Official line',
  pairing_enabled: true, inbound_enabled: false, version: 1, provider: 'meta_cloud', phone_number_id: '1417581324770534', waba_id: '1444133197851144',
  cloud: { verified_name: 'Example business', name_status: 'APPROVED', quality_rating: 'GREEN', messaging_limit: 'TIER_1K', checked_at: null,
    signup_error: { en: 'Meta paused registration. The line is still paused.', ar: 'أوقفت ميتا التسجيل. الخط ما زال متوقفاً.' } },
};
let renderer: ReactTestRenderer | null = null;
const mount = async () => {
  await act(async () => { renderer = create(<OfficialLinesPanel />); await Promise.resolve(); });
  return renderer!;
};
const text = (node: import('react-test-renderer').ReactTestInstance): string => node.children.map((child) => typeof child === 'string' ? child : text(child)).join('');
const buttons = (view: ReactTestRenderer) => view.root.findAllByType('button').map((node) => node.props['aria-label'] ?? text(node));
const button = (view: ReactTestRenderer, label: string) => view.root.find((node) => node.type === 'button' && text(node).includes(label));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.stubGlobal('window', { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis), matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  f.language = 'en'; f.manage = true; f.assign = false; f.profile = false; f.lines = [{ ...line }];
  f.load.mockReset().mockImplementation(async () => f.lines);
  f.save.mockReset(); f.check.mockReset(); f.pairing.mockReset();
});
afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = null;
  vi.unstubAllGlobals();
});

describe('official line settings', () => {
  it('shows the business profile only on an active line, to holders of whatsapp.lines.profile', async () => {
    const slot = (view: ReactTestRenderer) => view.root.findAll((node) => node.props['data-testid'] === 'business-profile-slot').length;
    f.profile = true;
    expect(slot(await mount())).toBe(0); // the line is open but not yet checked with Meta
    await act(async () => { renderer?.unmount(); }); renderer = null;
    f.lines = [{ ...line, inbound_enabled: true }];
    expect(slot(await mount())).toBe(1);
    await act(async () => { renderer?.unmount(); }); renderer = null;
    f.profile = false;
    expect(slot(await mount())).toBe(0);
  });

  it('picks one official line at a time at the top of the card, and a new line opens picked (Saad, 12 Dec 2026)', async () => {
    f.lines = [{ ...line, cloud: null }, { ...line, session_name: 'app_official_2', label_en: 'Customer care', expected_phone: '+15551945086', pairing_enabled: false, cloud: null }];
    const view = await mount();
    const tabs = () => view.root.findAll((node) => node.type === 'button' && node.props.role === 'tab');
    expect(tabs().map(text)).toEqual(['Official line 1', 'Official line 2']);
    const english = () => view.root.findAllByType(TextField).find((node) => node.props.label === 'English label')!.props.value;
    expect(english()).toBe('Official line');
    act(() => { tabs()[1]!.props.onClick(); });
    expect(english()).toBe('Customer care');
    expect(tabs()[1]!.props['aria-selected']).toBe(true);
    // Only the chosen line's stages are on the card.
    expect(view.root.findAll((node) => node.type === 'ol').length).toBe(1);
    act(() => { button(view, 'Add by hand').props.onClick(); });
    expect(tabs().map(text)).toEqual(['Official line 1', 'Official line 2', 'Official line 3']);
    expect(tabs()[2]!.props['aria-selected']).toBe(true);
    // A new line shows Meta's ids at once: they are needed to add it by hand.
    expect(view.root.findAllByType(TextField).some((node) => node.props.label === 'Meta phone number id')).toBe(true);
  });

  it('draws no picker for a single line, and names a custom line once', async () => {
    const view = await mount();
    expect(view.root.findAll((node) => node.type === 'button' && node.props.role === 'tab')).toHaveLength(0);
    expect(JSON.stringify(view.toJSON())).toContain('Official line');
  });

  it.each([{ language: 'en', width: 360, text: 'Official line' }, { language: 'ar', width: 390, text: 'الخطوط الرسمية' }])('renders $language at $width px without forbidden controls', ({ language, width, text }) => {
    f.language = language;
    const out = renderToStaticMarkup(<div style={{ width: `${width}px` }}><OfficialLinesPanel /></div>);
    expect(out).toContain(text.replace("'", '&#x27;'));
    expect(out).toContain(`width:${width}px`);
    expect(out).toContain('official-signup-slot');
    expect(out).toContain('wa-lines');
    expect(out).not.toMatch(/<select|datetime-local|fixed inset-0|window\.(?:confirm|alert|prompt)|[٠-٩]/);
  });

  it('shows a signup error in words and limits manual controls to connections.manage', async () => {
    const view = await mount();
    expect(JSON.stringify(view.toJSON())).toContain('Meta paused registration. The line is still paused.');
    expect(JSON.stringify(view.toJSON())).toContain('wa-fields');
    expect(buttons(view).join(' ')).toContain('Check with Meta and activate');
    f.manage = false;
    await act(async () => { view.update(<OfficialLinesPanel />); });
    expect(JSON.stringify(view.toJSON())).toContain('official-signup-slot');
    expect(view.root.findAllByType('input')).toEqual([]);
    expect(buttons(view).join(' ')).not.toContain('Check with Meta and activate');
    expect(f.load).toHaveBeenCalledTimes(1);
  });

  it('keeps the two Meta ids numeric and provides 44px radio targets', async () => {
    f.lines = [{ ...line, pairing_enabled: false }];
    const view = await mount();
    // Meta's ids sit behind «Technical details» on a saved line.
    expect(view.root.findAllByType(TextField).some((node) => node.props.label === 'Meta phone number id')).toBe(false);
    act(() => { button(view, 'Technical details').props.onClick(); });
    const idField = () => view.root.findAllByType(TextField).find((node) => node.props.label === 'Meta phone number id')!;
    act(() => { idField().props.onChange('14a17581324770534'); });
    expect(idField().props.value).toBe('1417581324770534');
    // Line purpose is the standard two-choice control (44px targets are that control's own test).
    expect(view.root.findAll((node) => node.type === 'button' && node.props.role === 'radio')).toHaveLength(2);
    expect(JSON.stringify(view.toJSON())).not.toMatch(/[٠-٩]/);
  });

  it('offers an owner only on a line saved as Sales, never on an unsaved choice (RV-R1-02)', async () => {
    f.assign = true;
    f.lines = [{ ...line, pairing_enabled: false, purpose: 'operations', cloud: null }];
    f.save.mockImplementation(async (draft: CloudLineDraft) => ({ ...draft, version: 2 }));
    const view = await mount();
    expect(view.root.findAllByType(LineOwnerPicker)).toHaveLength(0);
    const sales = view.root.find((node) => node.type === 'button' && node.props.role === 'radio' && text(node) === 'Sales and customers');
    act(() => { sales.props.onClick(); });
    expect(view.root.findAllByType(LineOwnerPicker)).toHaveLength(0);
    await act(async () => { button(view, 'Save the line').props.onClick(); await settle(); });
    expect(f.save).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'sales', version: 1 }));
    expect(view.root.findAllByType(LineOwnerPicker)).toHaveLength(1);
  });

  it('carries the owner save\'s new version into the next save and opening, and holds line steps while it runs (RV-R1-01)', async () => {
    f.assign = true;
    f.lines = [{ ...line, pairing_enabled: false, owner_user_id: null, cloud: null }];
    f.save.mockImplementation(async (draft: CloudLineDraft) => draft);
    f.pairing.mockImplementation(async (draft: CloudLineDraft) => ({ ...draft, pairing_enabled: true }));
    const view = await mount();
    const picker = () => view.root.findByType(LineOwnerPicker);
    act(() => { picker().props.onBusyChange(true); });
    expect(button(view, 'Save the line').props.disabled).toBe(true);
    expect(button(view, 'Open the line').props.disabled).toBe(true);
    const label = view.root.findAllByType(TextField).find((node) => node.props.label === 'English label')!;
    act(() => { label.props.onChange('Official east'); });
    act(() => { picker().props.onSaved({ owner_user_id: 'user_b', version: 2 }); picker().props.onBusyChange(false); });
    expect(button(view, 'Save the line').props.disabled).toBe(false);
    await act(async () => { button(view, 'Save the line').props.onClick(); await settle(); });
    expect(f.save).toHaveBeenCalledWith(expect.objectContaining({ version: 2, owner_user_id: 'user_b', label_en: 'Official east' }));
    await act(async () => { button(view, 'Open the line').props.onClick(); await settle(); });
    expect(f.pairing).toHaveBeenCalledWith(expect.objectContaining({ version: 2, owner_user_id: 'user_b' }), true);
  });

  it('keeps all four line steps on the card, each greyed with its reason (owner rule 3)', async () => {
    f.lines = [{ ...line, pairing_enabled: false, version: 0, cloud: null }];
    const view = await mount();
    const out = JSON.stringify(view.toJSON());
    for (const label of ['Save the line', 'Open the line', 'Check with Meta and activate', 'Pause the line']) expect(button(view, label)).toBeTruthy();
    expect(button(view, 'Save the line').props.disabled).toBe(false);
    expect(button(view, 'Open the line').props.disabled).toBe(true);
    for (const reason of ['Save the line first', 'Open the line first', 'The line is not open', 'Save the current line before adding another.']) expect(out).toContain(reason);
  });
});
