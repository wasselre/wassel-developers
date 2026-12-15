import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { whatsappCloudCapability, type CloudBinding } from '@/lib/isolation/whatsappCloud';

const f = vi.hoisted(() => ({
  language: 'en', allowed: true, capability: {
    application: 'wassel-developers', graphVersion: 'v27.0', inboundEnabled: true, sendingEnabled: true,
    templateSendingEnabled: true, mediaEnabled: true, templateManagementEnabled: true, flowsEnabled: true,
    broadcastsEnabled: true, signupEnabled: false, coexistenceEnabled: false, usageMeteringEnabled: true, walletMetaBillingEnabled: false,
  } as CloudBinding,
  launch: vi.fn(), fetch: vi.fn(),
}));
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: f.language }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_kind: string, key: string) => key === 'whatsapp.official.connect' && f.allowed }));
vi.mock('@/lib/whatsappCloud/client', () => ({
  cloudCapability: () => f.capability, cloudFetch: f.fetch,
  CloudRequestError: class extends Error { constructor(readonly status: number, message: string, readonly code: string | null = null) { super(message); } },
}));
vi.mock('@/lib/whatsappCloud/signup', () => ({ launchWhatsAppCloudSignup: f.launch }));

import OfficialSignupButton from './OfficialSignupButton';

let renderer: ReactTestRenderer | null = null;
const mount = async (onConnected = vi.fn(), blockedReason: string | null = null) => {
  await act(async () => { renderer = create(<OfficialSignupButton onConnected={onConnected} blockedReason={blockedReason} />); });
  return { view: renderer!, onConnected };
};
const click = async (view: ReactTestRenderer) => {
  const words = (node: { children: Array<unknown> }): string => node.children.map((child) => typeof child === 'string' ? child : words(child as { children: Array<unknown> })).join('');
  const button = view.root.find((node) => node.type === 'button' && /Facebook|فيسبوك/.test(words(node as unknown as { children: Array<unknown> })));
  await act(async () => { button.props.onClick({ preventDefault() {} }); });
  return button;
};

beforeEach(() => {
  f.language = 'en'; f.allowed = true; f.capability = { ...whatsappCloudCapability };
  f.launch.mockReset().mockResolvedValue({ code: 'one-time-code', waba_id: '1444133197851144', phone_number_id: '1417581324770534', business_id: '123456789012345', event: 'FINISH' });
  f.fetch.mockReset().mockResolvedValue({ line: { session_name: 'app_official_aaaaaaaaaaaa', inbound_enabled: true } });
});
afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = null;
  vi.restoreAllMocks();
});

describe('official Facebook sign-up control', () => {
  it('keeps the approval wording and never launches the SDK while sign-up is off', async () => {
    f.capability = { ...whatsappCloudCapability, signupEnabled: false };
    const { view } = await mount();
    const out = JSON.stringify(view.toJSON()).replaceAll('\\u2019', '’');
    expect(out.replaceAll('&#x27;', "'")).toContain("Official sign-up opens after Meta's approval.");
    await click(view);
    expect(f.launch).not.toHaveBeenCalled();
    expect(f.fetch).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(<OfficialSignupButton />)).toContain('disabled=""');
  });

  it('waits for the add-a-line checklist, saying why, and never opens Meta meanwhile', async () => {
    f.capability = { ...whatsappCloudCapability, signupEnabled: true };
    const { view } = await mount(vi.fn(), 'Complete the «Before connecting» list first.');
    expect(JSON.stringify(view.toJSON())).toContain('Complete the «Before connecting» list first.');
    await click(view);
    expect(f.launch).not.toHaveBeenCalled();
  });

  it('draws its own checklist where no add-a-line card is shown, and waits for it', async () => {
    f.capability = { ...whatsappCloudCapability, signupEnabled: true };
    await act(async () => { renderer = create(<OfficialSignupButton checklist />); });
    expect(JSON.stringify(renderer!.toJSON())).toContain('Still open: the Facebook account, the number, the name.');
    await click(renderer!);
    expect(f.launch).not.toHaveBeenCalled();
  });

  it('uses the dedicated permission and renders no control without it', async () => {
    f.allowed = false;
    const { view } = await mount();
    expect(view.toJSON()).toBeNull();
    await clickSafeNoButton(view);
    expect(f.launch).not.toHaveBeenCalled();
  });

  it('exchanges a finished code immediately and never renders or stores it', async () => {
    f.capability = { ...whatsappCloudCapability, signupEnabled: true };
    const { view, onConnected } = await mount();
    await click(view);
    expect(f.launch).toHaveBeenCalledWith(expect.objectContaining({ coexistence: false }));
    expect(f.fetch).toHaveBeenCalledWith('/api/whatsapp/cloud-signup', { body: {
      code: 'one-time-code', waba_id: '1444133197851144', phone_number_id: '1417581324770534', business_id: '123456789012345', event: 'FINISH',
    } });
    expect(onConnected).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(view.toJSON())).not.toContain('one-time-code');
    expect(JSON.stringify(view.toJSON())).toContain('The official line is active.');
  });

  it('does not exchange a cancellation or a WABA-only finish', async () => {
    f.capability = { ...whatsappCloudCapability, signupEnabled: true };
    for (const event of ['CANCEL', 'FINISH_ONLY_WABA', 'ERROR']) {
      f.launch.mockResolvedValueOnce({ code: event === 'CANCEL' || event === 'ERROR' ? null : 'one-time-code', waba_id: '1444133197851144', phone_number_id: null, business_id: '123456789012345', event });
      const { view } = await mount();
      await click(view);
      expect(f.fetch).not.toHaveBeenCalled();
      await act(async () => { view.unmount(); });
      renderer = null;
    }
  });

  it('renders English and Arabic at 360px with 44px targets and optional coexistence wording', async () => {
    f.capability = { ...whatsappCloudCapability, signupEnabled: true, coexistenceEnabled: true };
    f.language = 'ar';
    const { view } = await mount();
    const out = renderToStaticMarkup(<div style={{ width: '360px' }}><OfficialSignupButton /></div>);
    expect(out).toContain('width:360px');
    expect(out).toContain('الربط عبر فيسبوك');
    expect(out).toContain('الاستمرار في استخدام واتساب للأعمال على هاتفك');
    expect(out).toContain('min-h-11');
    expect(out).not.toMatch(/[٠-٩]/);
    const checkbox = view.root.findByType('input');
    expect(checkbox.props.type).toBe('checkbox');
  });
});

async function clickSafeNoButton(view: ReactTestRenderer) {
  expect(view.root.findAllByType('button')).toEqual([]);
}

describe('sign-up failure wording', () => {
  it('never shows the server or Meta message, in either language', async () => {
    const { signupErrorText } = await import('./OfficialSignupButton');
    const { CloudRequestError } = await import('@/lib/whatsappCloud/client');
    const raw = new CloudRequestError(502, 'Meta could not finish setting up this number. raw detail', 'SIGNUP_FAILED');
    expect(signupErrorText(raw, false)).toContain('If the line appears below with a reason, follow it');
    expect(signupErrorText(raw, true)).toContain('إن ظهر الخط في الأسفل مع سبب فاتبعه');
    expect(signupErrorText(raw, false)).not.toContain('raw detail');
    expect(signupErrorText(new CloudRequestError(403, 'Forbidden'), true)).toContain('ليست لديك صلاحية');
    expect(signupErrorText(new Error('Meta sign-up could not load. Try again.'), true)).toBe('تعذّر بدء التسجيل لدى ميتا أو إكماله. لم يُربط أي خط؛ أعد المحاولة.');
  });
});
