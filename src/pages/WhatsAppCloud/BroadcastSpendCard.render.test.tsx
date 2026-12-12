import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'en' }) }));
vi.mock('@/lib/whatsappCloud/client', () => ({ cloudDatabase: () => null }));

import BroadcastSpendCard, { metaWhatsAppBillingUrl, riyadhMonth, type SpendMonth } from './BroadcastSpendCard';

const month: SpendMonth = { month: '2026-11-01', paid: { marketing: 120, utility: 30, authentication: 0, other: 0 }, paid_total: 150, free_total: 400, unknown_total: 0 };
const lines = [{ session_name: 'app_official', waba_id: '1444133197851144', verified_name: 'Example business' }];
let renderer: ReactTestRenderer | null = null;
const text = (node: import('react-test-renderer').ReactTestInstance): string => node.children.map((child) => typeof child === 'string' ? child : text(child)).join('');
beforeEach(() => { vi.stubGlobal('window', { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis), matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }); });
afterEach(async () => { await act(async () => renderer?.unmount()); renderer = null; vi.unstubAllGlobals(); });

describe('broadcast spend card (route 3)', () => {
  it('leads with marketing, keeps free replies apart, and links to Meta in a new tab', async () => {
    const load = vi.fn(async () => month);
    await act(async () => { renderer = create(<BroadcastSpendCard ar={false} lines={lines} load={load} now={new Date('2026-11-16T09:00:00Z')} />); await Promise.resolve(); });
    const words = text(renderer!.root);
    expect(load).toHaveBeenCalledWith('2026-11-01');
    expect(words).toContain('Paid messages at Meta · November');
    // P13.S3 key-figure boxes, one per count, with the period in the title and where the cost is.
    const boxes = renderer!.root.findAll((node) => typeof node.type === 'string' && String(node.props.className ?? '').split(' ').includes('standard-key-figure'));
    expect(boxes.map((box) => text(box))).toEqual([
      'Marketing120Broadcasts, offers', 'Utility30Reminders', 'Authentication0Sign-in codes', 'All paid150Cost at Meta',
    ]);
    expect(words).toContain('Free, not charged (customer replies and service messages): 400');
    expect(words).not.toContain('Not yet priced');
    expect(words).not.toMatch(/SAR|ريال/);
    const link = renderer!.root.findByType('a');
    expect(link.props).toMatchObject({ href: 'https://business.facebook.com/billing_hub/payment_settings/?asset_id=1444133197851144', target: '_blank', rel: 'noopener noreferrer' });
  });

  it('shows a failure with a retry and still offers Meta', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('denied')).mockResolvedValueOnce({ ...month, unknown_total: 2 });
    await act(async () => { renderer = create(<BroadcastSpendCard ar lines={lines} load={load} />); await Promise.resolve(); });
    expect(text(renderer!.root)).toContain('تعذّر تحميل رسائل هذا الشهر');
    expect(renderer!.root.findAllByType('a')).toHaveLength(1);
    const retry = renderer!.root.findAllByType('button').find((node) => /إعادة المحاولة|Try again/.test(text(node)));
    await act(async () => { retry!.props.onClick(); await Promise.resolve(); await Promise.resolve(); });
    expect(text(renderer!.root)).toContain('لم تسعّرها ميتا بعد: 2');
  });

  it('builds Meta links only from numeric account ids, and the month in Riyadh', () => {
    expect(metaWhatsAppBillingUrl('12x')).toBeNull();
    expect(metaWhatsAppBillingUrl(undefined)).toBeNull();
    expect(riyadhMonth(new Date('2026-11-30T22:30:00Z'))).toBe('2026-12-01');
  });
});
