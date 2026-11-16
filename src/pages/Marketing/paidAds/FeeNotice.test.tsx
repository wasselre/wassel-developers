import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoogleAdsApi, GoogleFeeNotice } from '@/lib/googleAds/client';

const flags = vi.hoisted(() => ({ enabled: true, canAccept: true }));
vi.mock('@/lib/services', () => ({ serviceOn: (path: string) => path === '/api/ads-fee-notice' && flags.enabled }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => flags.canAccept }));
vi.mock('../StudioWorkspace', () => ({
  useStudio: () => ({ ar: true, text: (arabic: string) => arabic }),
  ErrorNotice: ({ error }: { error: string | null }) => error ? <div role="alert">{error}</div> : null,
}));

import FeeNotice from './FeeNotice';
import { formats } from '../StudioMetaNumbers';

const notice = (accepted = false): GoogleFeeNotice => ({
  route: 'google_ads', version: '2026-11-16', fee_pct: 30, terms_url: 'https://wassel.re/terms', accepted,
  accepted_at: accepted ? '2026-11-16T10:00:00Z' : null, accepted_by_name: accepted ? 'مسؤول التسويق' : null,
});
type Node = { children: Array<Node | string> | null };
const textOf = (node: Node | string | null): string => node === null ? '' : typeof node === 'string' ? node : (node.children ?? []).map(textOf).join('');
const all = (renderer: ReactTestRenderer) => textOf(renderer.toJSON() as unknown as Node);
const button = (renderer: ReactTestRenderer, label: string) => renderer.root.find(node => node.type === 'button' && textOf(node as unknown as Node).includes(label));

function api() {
  return {
    feeNotice: vi.fn(async () => notice()), acceptFeeNotice: vi.fn(async () => notice(true)),
  } satisfies Pick<GoogleAdsApi, 'feeNotice' | 'acceptFeeNotice'>;
}
async function render(client: ReturnType<typeof api>, onAccepted = vi.fn()) {
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<FeeNotice route="google_ads" api={client} onAccepted={onAccepted} />); });
  return { renderer, onAccepted };
}

beforeEach(() => { flags.enabled = true; flags.canAccept = true; });

describe('reusable ads fee notice', () => {
  it('renders nothing and makes no request while its service is off', async () => {
    flags.enabled = false;
    const client = api();
    const { renderer } = await render(client);
    expect(renderer.toJSON()).toBeNull();
    expect(client.feeNotice).not.toHaveBeenCalled();
  });

  it('uses the exact Arabic wording, Western digits and a safe terms link, then accepts the live fee', async () => {
    const client = api();
    const { renderer, onAccepted } = await render(client);
    const text = all(renderer);
    expect(text).toContain('رسوم وصل على الإعلانات التي تدفعها وصل');
    expect(text).toContain('بنسبة 30%');
    expect(text).not.toMatch(/[٠-٩]/);
    const terms = renderer.root.find(node => node.type === 'a');
    expect(terms.props).toMatchObject({ href: 'https://wassel.re/terms', target: '_blank', rel: 'noopener noreferrer' });
    await act(async () => { button(renderer, 'أوافق').props.onClick(); });
    expect(client.acceptFeeNotice).toHaveBeenCalledWith('google_ads', '2026-11-16', 30);
    expect(onAccepted).toHaveBeenCalledWith(expect.objectContaining({ accepted: true }));
    expect(all(renderer)).toContain('وافق عليه مسؤول التسويق بتاريخ 2026-11-16');
  });

  it('formats Arabic numbers and money with Western digits everywhere', () => {
    const f = formats(true, 'SAR');
    for (const value of [f.n(123456), f.d(30.25), f.pct(30), f.money(130.26)]) expect(value).not.toMatch(/[٠-٩]/);
    expect(f.n(123456)).toContain('123,456');
  });
});
