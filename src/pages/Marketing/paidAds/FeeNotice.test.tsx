import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleRequestError, type GoogleAdsApi, type GoogleFeeNotice } from '@/lib/googleAds/client';

const flags = vi.hoisted(() => ({ enabled: true, canAccept: true, ar: true }));
vi.mock('@/lib/services', () => ({ serviceOn: (path: string) => path === '/api/ads-fee-notice' && flags.enabled }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => flags.canAccept }));
vi.mock('../StudioWorkspace', () => ({
  useStudio: () => ({ ar: flags.ar, text: (arabic: string, english: string) => flags.ar ? arabic : english }),
  ErrorNotice: ({ error }: { error: string | null }) => error ? <div role="alert">{error}</div> : null,
}));

import FeeNotice from './FeeNotice';
import { formats } from '../StudioMetaNumbers';

const notice = (accepted = false): GoogleFeeNotice => ({
  route: 'google_ads', version: '2026-11-17', fee_pct: 30, terms_url: 'https://wassel.re/terms', accepted,
  accepted_at: accepted ? '2026-11-17T10:00:00Z' : null, accepted_by_name: accepted ? 'مسؤول التسويق' : null,
});
type Node = { children: Array<Node | string> | null };
const textOf = (node: Node | string | Array<Node | string> | null): string => node === null ? '' : typeof node === 'string' ? node : Array.isArray(node) ? node.map(textOf).join('') : (node.children ?? []).map(textOf).join('');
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

beforeEach(() => { flags.enabled = true; flags.canAccept = true; flags.ar = true; });

describe('reusable ads fee notice', () => {
  it.each([['tiktok','TikTok','تيك توك'],['snapchat','Snapchat','سناب شات'],['x','X','X']] as const)('names %s in its account-wide payer terms in both languages',async(route,en,ar)=>{
    for(const arabic of [false,true]){
      flags.ar=arabic;
      const client={feeNotice:vi.fn(async()=>({...notice(),route,fee_pct:0})),acceptFeeNotice:vi.fn(async()=>({...notice(true),route,fee_pct:0}))};
      let renderer!:ReactTestRenderer;
      await act(async()=>{renderer=create(<FeeNotice route={route} api={client}/>);});
      const text=all(renderer);
      expect(text).toContain(arabic?`الجهة الدافعة لحساب ${ar} كاملاً`:`payer for the whole ${en} account`);
      expect(text).not.toContain('Google');
      await act(async()=>renderer.unmount());
    }
  });
  it('at a 0% fee says only who pays, with no fee line', async () => {
    const zero = { ...notice(), route: 'linkedin' as const, fee_pct: 0 };
    const client = { feeNotice: vi.fn(async () => zero), acceptFeeNotice: vi.fn(async () => zero) };
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<FeeNotice route="linkedin" api={client} />); });
    const text = all(renderer);
    expect(text).toContain('تكلفة لينكدإن الفعلية فقط');
    expect(text).toContain('ميزانيتها كاملة.');
    expect(text).not.toContain('%');
    expect(text).not.toContain('سطرين منفصلين');
  });

  it('names LinkedIn and Wassel as billing admin on the LinkedIn route, without Google', async () => {
    const client = { feeNotice: vi.fn(async () => ({ ...notice(), route: 'linkedin' as const })), acceptFeeNotice: vi.fn(async () => ({ ...notice(true), route: 'linkedin' as const })) };
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<FeeNotice route="linkedin" api={client} />); });
    const text = all(renderer);
    expect(client.feeNotice).toHaveBeenCalledWith('linkedin');
    expect(text).toContain('يحاسب لينكدإن وصل على إعلاناتك');
    expect(text).toContain('تصبح وصل مسؤولة الفوترة والجهة الدافعة لحساب إعلانات لينكدإن كاملاً');
    expect(text).toContain('يبلغ عنها لينكدإن');
    expect(text).not.toContain('Google');
    expect(text).not.toMatch(/[٠-٩]/);
  });

  it('renders nothing and makes no request while its service is off', async () => {
    flags.enabled = false;
    const client = api();
    const { renderer } = await render(client);
    expect(renderer.toJSON()).toBeNull();
    expect(client.feeNotice).not.toHaveBeenCalled();
  });

  it('uses the reviewed Arabic terms, Western digits, spaced bullets and configured terms link before accepting', async () => {
    const client = api();
    const { renderer, onAccepted } = await render(client);
    const text = all(renderer);
    expect(text).toContain('رسوم وصل على الإعلانات التي تدفعها وصل');
    expect(text).toContain('بنسبة 30%');
    expect(text).toContain('تصبح وصل الجهة الدافعة لحساب Google Ads كاملاً');
    expect(text).toContain('تبقى ميزانية الحملة المتوقفة محجوزة حتى التسوية أو تاريخ انتهائها');
    expect(text).toContain('تسوّي وصل الرسوم على التكلفة التي تبلغ عنها Google');
    expect(text).toContain('يعيد إنهاء الحملة مبكراً المبلغ غير المستخدم');
    expect(text).toContain('لا تشمل المبالغ ضريبة القيمة المضافة؛ تُضاف حسب شروط وصل');
    expect(text).not.toMatch(/[٠-٩]/);
    const list = renderer.root.find(node => node.type === 'ul');
    expect(list.props.className).toBe('google-fee-terms');
    expect(list.findAll(node => node.type === 'li')).toHaveLength(8);
    const terms = renderer.root.find(node => node.type === 'a');
    expect(terms.props).toMatchObject({ href: 'https://wassel.re/terms', target: '_blank', rel: 'noopener noreferrer' });
    expect(textOf(terms as unknown as Node)).toContain('wassel.re/terms');
    expect(button(renderer, 'أوافق على رسوم وصل').props.className).toContain('primary');
    await act(async () => { button(renderer, 'أوافق على رسوم وصل').props.onClick(); });
    expect(client.acceptFeeNotice).toHaveBeenCalledWith('google_ads', '2026-11-17', 30);
    expect(onAccepted).toHaveBeenCalledWith(expect.objectContaining({ accepted: true }));
    expect(all(renderer)).toContain('وافق عليه مسؤول التسويق بتاريخ 2026-11-17');
  });

  it('shows the exact English VAT and account-payer wording and accept label', async () => {
    flags.ar = false;
    const client = api();
    const { renderer } = await render(client);
    expect(all(renderer)).toContain('Wassel becomes the payer for the whole Google Ads account');
    expect(all(renderer)).toContain("Amounts exclude VAT, which is added per Wassel's terms.");
    expect(button(renderer, "Accept Wassel's fee")).toBeTruthy();
  });

  it('retries a failed notice load', async () => {
    const client = api();
    client.feeNotice.mockRejectedValueOnce(new GoogleRequestError(0, 'network'));
    const { renderer } = await render(client);
    expect(all(renderer)).toContain('تعذر الوصول إلى الخادم');
    await act(async () => { button(renderer, 'إعادة المحاولة').props.onClick(); });
    expect(client.feeNotice).toHaveBeenCalledTimes(2);
    expect(all(renderer)).toContain('رسوم وصل على الإعلانات التي تدفعها وصل');
  });

  it('formats Arabic numbers and money with Western digits everywhere', () => {
    const f = formats(true, 'SAR');
    for (const value of [f.n(123456), f.d(30.25), f.pct(30), f.money(130.26)]) expect(value).not.toMatch(/[٠-٩]/);
    expect(f.n(123456)).toContain('123,456');
  });
});
