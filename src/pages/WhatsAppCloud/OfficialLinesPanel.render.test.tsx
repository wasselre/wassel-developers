import type React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudLineDraft } from '@/lib/whatsappCloud/client';

const f = vi.hoisted(() => ({
  language: 'en', manage: true, assign: false, lines: [] as CloudLineDraft[], load: vi.fn(), save: vi.fn(), check: vi.fn(), pairing: vi.fn(),
}));
vi.mock('@/stores/appStore', () => ({ useAppStore: Object.assign((selector: (state: { language: string }) => unknown) => selector({ language: f.language }), { getState: () => ({ loadWhatsAppNumbers: vi.fn(async () => undefined) }) }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_kind: string, key: string) => key === 'connections.manage' ? f.manage : key === 'lines.assign' ? f.assign : key === 'whatsapp.official.connect' }));
vi.mock('@/lib/whatsappCloud/client', () => ({
  cloudCapability: () => ({ inboundEnabled: true, sendingEnabled: true, signupEnabled: false }),
  loadCloudLines: f.load, saveCloudLine: f.save, checkCloudLine: f.check,
}));
vi.mock('@/lib/whatsappSetup/client', () => ({ setWhatsAppPairing: f.pairing }));
vi.mock('@/lib/whatsappSetup/config', () => ({ normalizeWhatsAppPhone: (value: string) => value, validOwnSession: () => true }));
vi.mock('./OfficialSignupButton', () => ({ default: () => <div data-testid="official-signup-slot">Official sign-up control</div> }));
vi.mock('./OfficialConnect', () => ({ default: () => <div data-testid="official-signup-slot">Official sign-up control</div> }));
// The editor is the shared pop-up, which needs a browser; here it is its content and main button while open.
vi.mock('@/components/ui/standard/Overlay', () => ({ Overlay: ({ open, title, children, primary }: { open: boolean; title: string; children: React.ReactNode;
  primary?: { label: string; onClick: () => void; busy?: boolean; disabledReason?: string } }) => open ? <section aria-label={title}>{children}
  {primary && <button type="button" disabled={primary.busy || Boolean(primary.disabledReason)} onClick={primary.onClick}>{primary.label}</button>}</section> : null }));
// The owner picker saves through its own RPC (tested with the gateway lines); here it is the card's side of its callbacks.
vi.mock('@/pages/Settings/components/WhatsAppLineOwner', () => ({ LineOwnerPicker: () => <div data-testid="owner-picker-slot" /> }));

import OfficialLinesPanel from './OfficialLinesPanel';
import { LineOwnerPicker } from '@/pages/Settings/components/WhatsAppLineOwner';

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
/** The text box whose label reads this. */
const field = (view: ReactTestRenderer, label: string) => {
  const caption = view.root.find((node) => node.type === 'label' && text(node) === label);
  return view.root.find((node) => node.type === 'input' && node.props.id === caption.props.htmlFor);
};
const click = (view: ReactTestRenderer, label: string) => act(() => { button(view, label).props.onClick({ preventDefault() {} }); });
// The loading shapes and buttons time themselves with the browser's clock; a small stand-in browser here.
const screen = { matches: false, addEventListener() {}, removeEventListener() {} };

beforeEach(() => {
  f.language = 'en'; f.manage = true; f.assign = false; f.lines = [{ ...line }];
  f.load.mockReset().mockImplementation(async () => f.lines);
  f.save.mockReset(); f.check.mockReset(); f.pairing.mockReset();
  vi.stubGlobal('window', { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis), matchMedia: () => screen });
});
afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = null;
  vi.unstubAllGlobals();
});

describe('official line settings', () => {
  it.each([{ language: 'en', width: 360, text: 'Official lines (Meta)' }, { language: 'ar', width: 390, text: 'الخطوط الرسمية (ميتا)' }])('renders $language at $width px without forbidden controls', ({ language, width, text }) => {
    f.language = language;
    vi.unstubAllGlobals();
    const out = renderToStaticMarkup(<div style={{ width: `${width}px` }}><OfficialLinesPanel /></div>);
    expect(out).toContain(text.replace("'", '&#x27;'));
    expect(out).toContain(`width:${width}px`);
    expect(out).toContain('official-signup-slot');
    expect(out).toContain('max-w-5xl min-w-0');
    expect(out).not.toMatch(/<select|datetime-local|fixed inset-0|window\.(?:confirm|alert|prompt)|[٠-٩]/);
  });

  it('shows a signup error in words and limits manual controls to connections.manage', async () => {
    const view = await mount();
    expect(JSON.stringify(view.toJSON())).toContain('Meta paused registration. The line is still paused.');
    expect(JSON.stringify(view.toJSON())).toContain('wa-grid-2');
    expect(buttons(view).join(' ')).toContain('Check with Meta and activate');
    f.manage = false;
    await act(async () => { view.update(<OfficialLinesPanel />); });
    expect(JSON.stringify(view.toJSON())).toContain('official-signup-slot');
    // Only Meta's read-only values are left: nothing can be typed without connections.manage.
    expect(view.root.findAllByType('input').filter((input) => !input.props.readOnly)).toEqual([]);
    expect(buttons(view).join(' ')).not.toMatch(/Edit details|Open the line|Pause the line/);
    expect(buttons(view).join(' ')).not.toContain('Check with Meta and activate');
    expect(f.load).toHaveBeenCalledTimes(1);
  });

  it('shows Meta\'s ids read-only on a saved line, keeps them numeric when typed by hand, and uses 44px radio targets', async () => {
    f.lines = [{ ...line, pairing_enabled: false }];
    const view = await mount();
    const saved = field(view, 'Meta phone number ID');
    expect(saved.props.readOnly).toBe(true);
    expect(saved.props.value).toBe('1417581324770534');
    click(view, 'Edit details');
    expect(view.root.findAll((node) => node.type === 'input' && !node.props.readOnly && node.props.value === '1417581324770534')).toEqual([]);
    click(view, 'Add an official line by hand');
    const idInput = view.root.findAll((node) => node.type === 'input' && !node.props.readOnly && node.props.inputMode === 'numeric')[0]!;
    act(() => { idInput.props.onChange({ target: { value: '14a17581324770534' } }); });
    expect(idInput.props.value).toBe('1417581324770534');
    const radio = view.root.findAll((node) => node.type === 'button' && node.props.role === 'radio')[0]!;
    // The shared choice buttons are 44px tall on a phone (ChoiceButtons.css, --standard-tap-phone).
    expect(radio.props.className).toContain('standard-choice-buttons__choice');
    expect(JSON.stringify(view.toJSON())).not.toMatch(/[٠-٩]/);
  });

  it('offers an owner only on a line saved as Sales, never on an unsaved choice (RV-R1-02)', async () => {
    f.assign = true;
    f.lines = [{ ...line, pairing_enabled: false, purpose: 'operations', cloud: null }];
    f.save.mockImplementation(async (draft: CloudLineDraft) => ({ ...draft, version: 2 }));
    const view = await mount();
    expect(view.root.findAllByType(LineOwnerPicker)).toHaveLength(0);
    click(view, 'Edit details');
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
    expect(button(view, 'Edit details').props.disabled).toBe(true);
    expect(button(view, 'Open the line').props.disabled).toBe(true);
    // A pop-up opened before the owner save started waits for it too.
    act(() => { picker().props.onBusyChange(false); });
    click(view, 'Edit details');
    act(() => { picker().props.onBusyChange(true); });
    expect(button(view, 'Save the line').props.disabled).toBe(true);
    const label = field(view, 'Name in English');
    act(() => { label.props.onChange({ target: { value: 'Official east' } }); });
    act(() => { picker().props.onSaved({ owner_user_id: 'user_b', version: 2 }); picker().props.onBusyChange(false); });
    expect(button(view, 'Save the line').props.disabled).toBe(false);
    await act(async () => { button(view, 'Save the line').props.onClick(); await settle(); });
    expect(f.save).toHaveBeenCalledWith(expect.objectContaining({ version: 2, owner_user_id: 'user_b', label_en: 'Official east' }));
    await act(async () => { button(view, 'Open the line').props.onClick(); await settle(); });
    expect(f.pairing).toHaveBeenCalledWith(expect.objectContaining({ version: 2, owner_user_id: 'user_b' }), true);
  });
});
