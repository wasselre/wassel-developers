import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudLineDraft } from '@/lib/whatsappCloud/client';

const f = vi.hoisted(() => ({
  language: 'en', manage: true, lines: [] as CloudLineDraft[], load: vi.fn(), save: vi.fn(), check: vi.fn(), pairing: vi.fn(),
}));
vi.mock('@/stores/appStore', () => ({ useAppStore: Object.assign((selector: (state: { language: string }) => unknown) => selector({ language: f.language }), { getState: () => ({ loadWhatsAppNumbers: vi.fn() }) }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_kind: string, key: string) => key === 'connections.manage' ? f.manage : key === 'whatsapp.official.connect' }));
vi.mock('@/lib/whatsappCloud/client', () => ({
  cloudCapability: () => ({ inboundEnabled: true, sendingEnabled: true, signupEnabled: false }),
  loadCloudLines: f.load, saveCloudLine: f.save, checkCloudLine: f.check,
}));
vi.mock('@/lib/whatsappSetup/client', () => ({ setWhatsAppPairing: f.pairing }));
vi.mock('@/lib/whatsappSetup/config', () => ({ normalizeWhatsAppPhone: (value: string) => value, validOwnSession: () => true }));
vi.mock('./OfficialSignupButton', () => ({ default: () => <div data-testid="official-signup-slot">Official sign-up control</div> }));
vi.mock('./OfficialReadinessCard', () => ({ default: () => <div data-testid="official-readiness-slot">Readiness</div> }));

import OfficialLinesPanel from './OfficialLinesPanel';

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

beforeEach(() => {
  f.language = 'en'; f.manage = true; f.lines = [{ ...line }];
  f.load.mockReset().mockImplementation(async () => f.lines);
  f.save.mockReset(); f.check.mockReset(); f.pairing.mockReset();
});
afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = null;
});

describe('official line settings', () => {
  it.each([{ language: 'en', width: 360, text: "Official lines on Meta's platform" }, { language: 'ar', width: 390, text: 'الخطوط الرسمية على منصة ميتا' }])('renders $language at $width px without forbidden controls', ({ language, width, text }) => {
    f.language = language;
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
    expect(JSON.stringify(view.toJSON())).toContain('grid grid-cols-1 gap-3 md:grid-cols-2');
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
    const idInput = view.root.find((node) => node.type === 'input' && node.props['aria-label'] === 'Meta phone number id');
    act(() => { idInput.props.onChange({ target: { value: '14a17581324770534' } }); });
    expect(idInput.props.value).toBe('1417581324770534');
    const radio = view.root.findAll((node) => node.type === 'button' && node.props.role === 'radio')[0]!;
    expect(radio.props.className).toContain('min-h-11');
    expect(JSON.stringify(view.toJSON())).not.toMatch(/[٠-٩]/);
  });
});
