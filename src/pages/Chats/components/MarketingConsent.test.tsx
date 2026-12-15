import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  language: 'en', canManage: true,
  consent: vi.fn(), record: vi.fn(), withdraw: vi.fn(), stop: vi.fn(), off: vi.fn(),
}));
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (s: object) => unknown) => selector({ language: f.language }) }));
// A real hook, as useHas is, so a hook called only on some renders fails here as it would in the app.
vi.mock('@/lib/access/useAccess', async () => {
  const { useState } = await import('react');
  return { useHas: (_kind: string, key: string) => { useState(0); return key === 'whatsapp.consent.manage' && f.canManage; } };
});
vi.mock('@/lib/whatsappCloud/stopList', () => ({ loadStopEntry: f.stop, loadMarketingOff: f.off }));
vi.mock('@/lib/whatsappCloud/consent', async (original) => ({
  ...(await original<typeof import('@/lib/whatsappCloud/consent')>()),
  loadConsent: f.consent, recordConsent: f.record, withdrawConsent: f.withdraw,
}));
vi.mock('@/components/ui/standard/Overlay', async () => {
  const { Button } = await import('@/components/ui/standard/Button');
  const Overlay = ({ open, title, children, primary, secondary }: OverlayProps) => (open ? (
    <div role="dialog">
      <h2>{title}</h2>{children}
      {primary && <Button tone="main" busy={primary.busy} disabledReason={primary.disabledReason} onClick={() => primary.onClick()}>{primary.label}</Button>}
      {secondary && <Button tone="quiet" disabledReason={secondary.disabledReason} onClick={() => secondary.onClick()}>{secondary.label}</Button>}
    </div>
  ) : null);
  return { Overlay };
});

import type { OverlayProps } from '@/components/ui/standard/Overlay';
import MarketingConsent from './MarketingConsent';
import { failureWords } from './failureWords';

const WID = '12025550101@c.us';
const optIn = { chat_wid: WID, chat_record_id: 'r1', how: 'call', wording: 'Offers by WhatsApp', recorded_by: 'u1', opted_in_at: '2026-12-14T10:00:00.000Z', withdrawn_at: null, withdrawn_how: null, withdrawn_by: null };
let view: ReactTestRenderer | null = null;
const words = (node: ReactTestInstance | string): string => (typeof node === 'string' ? node : node.children.map(words).join(''));
const all = () => words(view!.root);
const button = (label: string) => view!.root.findAll((n) => n.type === 'button' && words(n).includes(label))[0];
const press = async (label: string) => { await act(async () => { button(label)!.props.onClick({ preventDefault() {}, stopPropagation() {} }); await Promise.resolve(); }); };
const mount = async () => { await act(async () => { view = create(<MarketingConsent open chatWid={WID} onClose={() => undefined} />); }); };

beforeEach(() => {
  f.language = 'en'; f.canManage = true;
  f.consent.mockReset().mockResolvedValue({ agreed: false, opt_in: null });
  f.record.mockReset().mockResolvedValue(optIn);
  f.withdraw.mockReset().mockResolvedValue({ ...optIn, withdrawn_at: '2026-12-15T09:00:00.000Z' });
  f.stop.mockReset().mockResolvedValue(null);
  f.off.mockReset().mockResolvedValue(null);
});
afterEach(() => { act(() => view?.unmount()); view = null; });

describe('MarketingConsent', () => {
  it('records an agreement with how and the words said, then shows it', async () => {
    await mount();
    expect(all()).toContain('No agreement is recorded');
    await act(async () => { view!.root.findAll((n) => n.type === 'button' && words(n) === 'On a call')[0]!.props.onClick(); });
    f.consent.mockResolvedValue({ agreed: true, opt_in: optIn });
    await press('Record the agreement');
    expect(f.record).toHaveBeenCalledWith(WID, 'call', 'Offers and new projects by WhatsApp');
    expect(all()).toContain('The customer agreed to marketing messages');
    expect(all()).toContain('Offers by WhatsApp');
    expect(button('Withdraw the agreement')).toBeTruthy();
  });

  it('withdraws an agreement', async () => {
    f.consent.mockResolvedValue({ agreed: true, opt_in: optIn });
    await mount();
    f.consent.mockResolvedValue({ agreed: false, opt_in: { ...optIn, withdrawn_at: '2026-12-15T09:00:00.000Z' } });
    await press('Withdraw the agreement');
    expect(f.withdraw).toHaveBeenCalledWith(WID);
    expect(all()).toContain('agreement to marketing messages was withdrawn');
  });

  it('offers no recording over a stop or a WhatsApp marketing-off', async () => {
    f.stop.mockResolvedValue({ chat_wid: WID });
    await mount();
    expect(all()).toContain('asked to stop messages');
    expect(button('Record the agreement')).toBeUndefined();
    act(() => view!.unmount()); view = null;
    f.stop.mockResolvedValue(null); f.off.mockResolvedValue({ chat_wid: WID });
    await mount();
    expect(all()).toContain('turned marketing messages off in WhatsApp');
    expect(button('Record the agreement')).toBeUndefined();
  });

  it('keeps working when the access answer arrives after it opened', async () => {
    f.canManage = false;
    await mount();
    f.canManage = true;
    await act(async () => { view!.update(<MarketingConsent open chatWid={WID} onClose={() => undefined} />); });
    expect(button('Record the agreement')).toBeTruthy();
  });

  it('says marketing still reaches them while the company does not require an agreement', async () => {
    f.consent.mockResolvedValue({ agreed: true, opt_in: null, required: false });
    await mount();
    expect(all()).toContain('Marketing messages reach them now because the company does not require one');
    expect(button('Record the agreement')).toBeTruthy();
    expect(button('Withdraw the agreement')).toBeUndefined();
    expect(button('Does not want marketing')).toBeTruthy();
  });

  it('shows the state but no action without the manage key, in Arabic', async () => {
    f.canManage = false; f.language = 'ar';
    await mount();
    expect(all()).toContain('لا توجد موافقة مسجّلة');
    expect(all()).toContain('يحتاج صلاحية خاصة');
    expect(button('تسجيل الموافقة')).toBeUndefined();
  });

  it('keeps the window open with the reason when recording fails', async () => {
    f.record.mockRejectedValue(new Error('boom'));
    await mount();
    await press('Record the agreement');
    expect(all()).toContain(failureWords(new Error('boom'), false));
    expect(button('Record the agreement')).toBeTruthy();
  });

  it('shows "working" only on the button pressed: declining does not spin the main button', async () => {
    f.consent.mockResolvedValue({ agreed: true, opt_in: null, required: false });
    let finish: (value: unknown) => void = () => undefined;
    f.withdraw.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await mount();
    await press('Does not want marketing');
    expect(button('Does not want marketing')!.props['aria-busy']).toBe(true);
    expect(button('Record the agreement')!.props['aria-busy']).toBeUndefined();
    expect(button('Record the agreement')!.props['aria-disabled']).toBe(true);
    await act(async () => { finish({ ...optIn, how: 'declined', withdrawn_at: '2026-12-15T09:00:00.000Z' }); await Promise.resolve(); });
  });
});
