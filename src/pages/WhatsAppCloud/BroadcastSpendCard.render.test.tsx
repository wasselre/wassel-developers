import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'en' }) }));
vi.mock('@/lib/whatsappCloud/client', () => ({ cloudDatabase: () => null }));

import BroadcastSpendCard, { metaWhatsAppBillingUrl, riyadhMonth, type SpendMonth } from './BroadcastSpendCard';

const month: SpendMonth = { month: '2026-11-01', lines: [
  { line: 'app_official', kind: 'official', meta_marketing: 120, meta_utility: 30, meta_authentication: 0, meta_service: 400, billable_count: 150 },
  { line: 'app_sales', kind: 'wassel', meta_marketing: 999, meta_utility: 0, meta_authentication: 0, meta_service: 0, billable_count: 999 },
] };
const lines = [{ session_name: 'app_official', waba_id: '1444133197851144', verified_name: 'Example business' }];
let renderer: ReactTestRenderer | null = null;
const text = (node: import('react-test-renderer').ReactTestInstance): string => node.children.map((child) => typeof child === 'string' ? child : text(child)).join('');
beforeEach(() => { vi.stubGlobal('window', { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis) }); });
afterEach(async () => { await act(async () => renderer?.unmount()); renderer = null; vi.unstubAllGlobals(); });

describe('broadcast spend card (route 3)', () => {
  it('counts official messages only and links to Meta in a new tab', async () => {
    const load = vi.fn(async () => month);
    await act(async () => { renderer = create(<BroadcastSpendCard ar={false} lines={lines} canSeeUse load={load} now={new Date('2026-11-16T09:00:00Z')} />); await Promise.resolve(); });
    const words = text(renderer!.root);
    expect(load).toHaveBeenCalledWith('2026-11-01');
    expect(words).toContain('Paid messages: 150');
    expect(words).toContain('Marketing 120 · Utility 30 · Authentication 0 · Replies 400');
    expect(words).toContain('Wassel holds no amount and charges nothing for broadcasts.');
    const link = renderer!.root.findByType('a');
    expect(link.props).toMatchObject({ href: 'https://business.facebook.com/billing_hub/payment_settings/?asset_id=1444133197851144', target: '_blank', rel: 'noopener noreferrer' });
  });

  it('without the usage permission, reads nothing and still offers Meta', async () => {
    const load = vi.fn(async () => month);
    await act(async () => { renderer = create(<BroadcastSpendCard ar={false} lines={lines} canSeeUse={false} load={load} />); await Promise.resolve(); });
    expect(load).not.toHaveBeenCalled();
    expect(text(renderer!.root)).toContain('The message counts need the WhatsApp usage permission.');
    expect(renderer!.root.findAllByType('a')).toHaveLength(1);
  });

  it('builds Meta links only from numeric account ids, and the month in Riyadh', () => {
    expect(metaWhatsAppBillingUrl('12x')).toBeNull();
    expect(metaWhatsAppBillingUrl(undefined)).toBeNull();
    expect(riyadhMonth(new Date('2026-11-30T22:30:00Z'))).toBe('2026-12-01');
  });
});
